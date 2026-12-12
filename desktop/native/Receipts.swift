import AppKit
import Foundation
import WebKit

/// Die Belegerfassung in der Mac-Huelle.
///
/// - Bildquellen: Continuity Camera (Zwischenablage), Datei, Drag & Drop.
/// - Das Bild wird lokal aufbereitet (JPEG, 1600 px) und nie in den Bestand geschrieben.
/// - Die Auswertung laeuft in Swift (CashCountKit); der WebView bekommt nur das Ergebnis.
final class ReceiptService {
    static let shared = ReceiptService()

    private let keychain = ReceiptKeychain()
    private let processor = ReceiptImageProcessor()
    private var queue = ReceiptQueue()
    private let queueLock = NSLock()
    /// Laufende Auswertungen je Bildname: eine zweite Anfrage fuer dasselbe Bild
    /// wartet auf dieselbe Task, statt eine zweite API-Anfrage zu senden.
    private var inFlight: [String: Task<[String: Any], Error>] = [:]

    /// Die Warteschlange wird nur in diesen beiden synchronen Zugriffen angefasst:
    /// ein Sperrvermerk in einer asynchronen Funktion waere in Swift 6 ein Fehler.
    private func updateQueue(_ change: (inout ReceiptQueue) -> Void) {
        queueLock.lock()
        change(&queue)
        queueLock.unlock()
    }

    private func currentQueue() -> ReceiptQueue {
        queueLock.lock()
        defer { queueLock.unlock() }
        return queue
    }

    /// Der Ordner der Belegbilder: lokal, nicht im Sync, nicht im Backup.
    var imageDirectory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("de.sws.cashcount.budget", isDirectory: true)
        return base.appendingPathComponent("receipts", isDirectory: true)
    }

    /// Der Modellname steht in den Benutzereinstellungen des Systems (kein
    /// Geheimnis). Standard ist das aktuelle Modell; ein abgeschalteter Name
    /// liefert einen API-Fehler, deshalb ist er einstellbar.
    static let defaultModel = ClaudeReceiptExtractor.defaultModel
    private static let modelDefaultsKey = "receipt.model"

    var modelName: String {
        let stored = UserDefaults.standard.string(forKey: ReceiptService.modelDefaultsKey) ?? ""
        let trimmed = stored.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? ReceiptService.defaultModel : trimmed
    }

    func setModelName(_ name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        UserDefaults.standard.set(trimmed.isEmpty ? ReceiptService.defaultModel : trimmed,
                                  forKey: ReceiptService.modelDefaultsKey)
    }

    func hasAPIKey() -> Bool {
        (try? keychain.readAPIKey()) != nil
    }

    func setAPIKey(_ key: String) throws {
        try keychain.writeAPIKey(key)
    }

    func deleteAPIKey() throws {
        try keychain.deleteAPIKey()
    }

    /// Legt den Belegordner an (Modus 0700).
    private func ensureDirectory() throws -> URL {
        let directory = imageDirectory
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: directory.path)
        return directory
    }

    /// Schreibt Daten atomar mit Modus 0600.
    private func writePrivate(_ data: Data, to url: URL) throws {
        try data.write(to: url, options: [.atomic])
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }

    private static func isoNow() -> String { ISO8601DateFormatter().string(from: Date()) }

    /// Der Dateiname ohne ".jpg" - die Basis fuer <basis>.json und <basis>.done.
    private static func base(of name: String) -> String { String(name.dropLast(4)) }

    /// Der Bildname darf kein Pfad sein und muss auf .jpg enden.
    private static func validImageName(_ name: String) -> Bool {
        !name.isEmpty && !name.contains("/") && !name.contains("..") && name.hasSuffix(".jpg")
    }

    /// Legt das aufbereitete Bild lokal ab und gibt den Dateinamen zurueck.
    @discardableResult
    func store(_ data: Data, suggestedName: String = "beleg") throws -> String {
        let prepared = try processor.prepare(data: data)
        let directory = try ensureDirectory()
        let name = "\(suggestedName)-\(UUID().uuidString.prefix(8)).jpg"
        try writePrivate(prepared.data, to: directory.appendingPathComponent(name))
        ReceiptLog.append("abgelegt: \(name)")
        return name
    }

    /// Nimmt einen Beleg vom iPhone an. Der Name des iPhones bestimmt den Zielnamen;
    /// ein zweites Eintreffen desselben Belegs wird nicht erneut abgelegt.
    func storeFromPhone(_ data: Data, phoneName: String) throws -> (name: String, isNew: Bool) {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-")
        guard !phoneName.isEmpty, phoneName.count <= 80, phoneName.hasSuffix(".jpg"),
              phoneName.unicodeScalars.allSatisfy({ allowed.contains($0) }) else {
            throw ReceiptServiceError.invalid("Ungueltiger Belegname vom iPhone")
        }
        let name = "iphone-" + phoneName
        let directory = try ensureDirectory()
        let url = directory.appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: url.path) {
            ReceiptLog.append("vom iPhone empfangen (Duplikat): \(name)")
            return (name, false)
        }
        let prepared = try processor.prepare(data: data)
        try writePrivate(prepared.data, to: url)
        ReceiptLog.append("vom iPhone empfangen (neu): \(name)")
        ReceiptLog.append("abgelegt: \(name)")
        return (name, true)
    }

    /// Liest ein abgelegtes Bild. Der Name darf kein Pfad sein.
    func imageData(named name: String) throws -> Data {
        guard ReceiptService.validImageName(name) else {
            throw ReceiptServiceError.invalid("Ungueltiger Bildname")
        }
        let url = imageDirectory.appendingPathComponent(name)
        guard let data = try? Data(contentsOf: url) else {
            throw ReceiptServiceError.invalid("Das Belegbild fehlt")
        }
        return data
    }

    /// Wertet einen Beleg aus. Ohne Key, offline oder im Limit bleibt er in der Warteschlange.
    func extract(named name: String) async throws -> [String: Any] {
        let (task, joined) = startOrJoin(name)
        if joined { ReceiptLog.append("Auswertung laeuft bereits: \(name)") }
        do {
            let result = try await task.value
            if !joined { finishInFlight(name) }
            return result
        } catch {
            // Nur der Starter raeumt auf, damit ein Wartender keine neuere Task entfernt.
            if !joined { finishInFlight(name) }
            throw error
        }
    }

    /// Synchron (Sperre nie in einer asynchronen Funktion): gibt die laufende Task
    /// zurueck oder startet eine neue.
    private func startOrJoin(_ name: String) -> (Task<[String: Any], Error>, Bool) {
        queueLock.lock()
        defer { queueLock.unlock() }
        if let running = inFlight[name] { return (running, true) }
        let task = Task { try await self.performExtract(named: name) }
        inFlight[name] = task
        return (task, false)
    }

    private func finishInFlight(_ name: String) {
        queueLock.lock()
        inFlight[name] = nil
        queueLock.unlock()
    }

    private func performExtract(named name: String) async throws -> [String: Any] {
        let data = try imageData(named: name)
        let image = ReceiptImage(data: data, mediaType: "image/jpeg", fileName: name)
        let extractor = ClaudeReceiptExtractor(keyProvider: { [keychain] in
            guard let key = try keychain.readAPIKey(), !key.isEmpty else { throw ReceiptKeychainError.empty }
            return key
        }, configuration: ClaudeReceiptExtractor.Configuration(model: modelName, onDiagnostic: { zeile in
            // Nur Art des Weges und Anzahl der Originaltexte - keine Betraege.
            ReceiptLog.append("Auswertung Diagnose: \(name) - \(zeile)")
        }))
        do {
            ReceiptLog.append("Auswertung gestartet: \(name)")
            let extraction = try await extractor.extract(image)
            updateQueue { queue in
                queue.remove(id: queue.entry(imageFileName: name)?.id ?? "")
            }
            var result = ReceiptService.dictionary(extraction)
            result["imageRef"] = name
            persistExtraction(result, imageRef: name)
            ReceiptLog.append("Auswertung OK: \(name)")
            return result
        } catch let error as ReceiptExtractionError {
            ReceiptLog.append("Auswertung Fehler: \(name) - \(error.localizedDescription) (\(error.queueReason))")
            if error.staysQueued {
                updateQueue { queue in
                    if !queue.contains(imageFileName: name) { queue.enqueue(imageFileName: name) }
                    if let id = queue.entry(imageFileName: name)?.id { queue.markFailure(id: id, reason: error.queueReason) }
                }
            }
            throw error
        } catch {
            ReceiptLog.append("Auswertung Fehler: \(name) - \(error.localizedDescription)")
            throw error
        }
    }

    /// Legt die Auswertung dauerhaft neben dem Bild ab (<basis>.json, 0600).
    private func persistExtraction(_ result: [String: Any], imageRef: String) {
        let record: [String: Any] = ["imageRef": imageRef, "extractedAt": ReceiptService.isoNow(),
                                     "extraction": result]
        do {
            let json = try JSONSerialization.data(withJSONObject: record, options: [.sortedKeys])
            let url = imageDirectory.appendingPathComponent(ReceiptService.base(of: imageRef) + ".json")
            try writePrivate(json, to: url)
        } catch {
            ReceiptLog.append("Auswertung nicht abgelegt: \(imageRef) - \(error.localizedDescription)")
        }
    }

    /// Alle Belege ohne Erledigt-Marker, aelteste zuerst. "entries" haben eine lesbare
    /// Auswertung, "unextracted" nur das Bild.
    func inbox() -> [String: Any] {
        let fm = FileManager.default
        let directory = imageDirectory
        let files = (try? fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        let images = files.filter { $0.pathExtension == "jpg" }
            .map { url -> (URL, Date) in
                let date = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
                return (url, date)
            }
            .sorted { $0.1 < $1.1 }
        let iso = ISO8601DateFormatter()
        var entries: [[String: Any]] = []
        var unextracted: [[String: Any]] = []
        for (url, date) in images {
            let name = url.lastPathComponent
            let base = ReceiptService.base(of: name)
            if fm.fileExists(atPath: directory.appendingPathComponent(base + ".done").path) { continue }
            if let data = try? Data(contentsOf: directory.appendingPathComponent(base + ".json")),
               let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let extraction = object["extraction"] as? [String: Any] {
                entries.append(["imageRef": name,
                                "extractedAt": object["extractedAt"] as? String ?? iso.string(from: date),
                                "extraction": extraction])
            } else {
                unextracted.append(["imageRef": name, "storedAt": iso.string(from: date)])
            }
        }
        return ["entries": entries, "unextracted": unextracted]
    }

    /// Markiert einen Beleg als erledigt (<basis>.done). Bild und Auswertung bleiben.
    func dismiss(imageRef: String) throws {
        guard ReceiptService.validImageName(imageRef) else {
            throw ReceiptServiceError.invalid("Ungueltiger Bildname")
        }
        let directory = try ensureDirectory()
        let marker = try JSONSerialization.data(withJSONObject: ["doneAt": ReceiptService.isoNow()])
        try writePrivate(marker, to: directory.appendingPathComponent(ReceiptService.base(of: imageRef) + ".done"))
        ReceiptLog.append("erledigt: \(imageRef)")
    }

    /// Die Warteschlange als Brueckennutzlast.
    func queueState() -> [String: Any] {
        let snapshot = currentQueue()
        return ["entries": snapshot.pending.map { entry in
            ["id": entry.id, "imageFileName": entry.imageFileName, "attempts": entry.attempts, "reason": entry.lastReason ?? ""]
        }]
    }

    /// Das Ergebnis als Brueckennutzlast fuer den Pruefbildschirm.
    static func dictionary(_ extraction: ReceiptExtraction) -> [String: Any] {
        var out: [String: Any] = ["store": extraction.store, "currency": extraction.currency]
        if let date = extraction.date { out["date"] = date }
        if let total = extraction.totalCents { out["totalCents"] = total }
        if let direction = extraction.direction { out["direction"] = direction }
        if let storeType = extraction.storeType { out["storeType"] = storeType }
        if let time = extraction.time { out["time"] = time }
        if let address = extraction.address { out["address"] = address }
        if let method = extraction.paymentMethod { out["paymentMethod"] = method }
        if let number = extraction.receiptNumber { out["receiptNumber"] = number }
        if let vat = extraction.vatCents { out["vatCents"] = vat }
        if let discount = extraction.discountCents { out["discountCents"] = discount }
        if let deposit = extraction.depositCents { out["depositCents"] = deposit }
        out["positions"] = extraction.positions.map { position -> [String: Any] in
            var row: [String: Any] = ["product": position.product, "amountCents": position.amountCents,
                                      "confidence": position.confidence]
            if let original = position.originalName { row["originalName"] = original }
            if let quantity = position.quantity { row["quantity"] = quantity }
            if let unit = position.unitPriceCents { row["unitPriceCents"] = unit }
            if let language = position.language { row["language"] = language }
            if let hint = position.categoryHint { row["categoryHint"] = hint }
            if let coicop = position.coicop { row["coicop"] = coicop }
            if let unit = position.unit { row["unit"] = unit }
            if let rate = position.vatRatePercent { row["vatRatePercent"] = rate }
            if let discount = position.discountCents { row["discountCents"] = discount }
            if position.isDeposit == true { row["isDeposit"] = true }
            return row
        }
        return out
    }
}

/// Das Belegprotokoll: eine Textdatei ohne Bilddaten, Keys oder Betraege.
enum ReceiptLog {
    private static let lock = NSLock()

    static var url: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("de.sws.cashcount.budget", isDirectory: true)
            .appendingPathComponent("beleg.log")
    }

    static func append(_ zeile: String) {
        lock.lock()
        defer { lock.unlock() }
        let fm = FileManager.default
        let url = ReceiptLog.url
        try? fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true,
                                attributes: [.posixPermissions: 0o700])
        var existing = (try? Data(contentsOf: url)) ?? Data()
        if existing.count > 1_000_000 { existing = Data(existing.suffix(500_000)) }
        existing.append(Data((ISO8601DateFormatter().string(from: Date()) + "  " + zeile + "\n").utf8))
        try? existing.write(to: url, options: [.atomic])
        try? fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }
}

enum ReceiptServiceError: Error, LocalizedError {
    case invalid(String)

    var errorDescription: String? {
        switch self {
        case .invalid(let text): return text
        }
    }
}

/// Die WebView nimmt Bilddateien per Drag & Drop an und unterstuetzt die
/// Continuity Camera (das iPhone-Foto kommt ueber die Zwischenablage).
final class ReceiptWebView: WKWebView {
    /// Ein Bild wurde auf das Fenster gezogen.
    var onImageDrop: ((URL) -> Void)?
    /// Ein Bild kam ueber die Zwischenablage (Continuity Camera).
    var onPasteboardImage: ((Data) -> Void)?

    override init(frame: NSRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
    }

    required init?(coder: NSCoder) { fatalError("Der WebView wird nicht aus einem Nib erzeugt") }

    // MARK: - Continuity Camera

    /// AppKit fragt hier, ob die App Bilddaten der Continuity Camera annehmen kann.
    override func validRequestor(forSendType sendType: NSPasteboard.PasteboardType?,
                                 returnType: NSPasteboard.PasteboardType?) -> Any? {
        if let returnType = returnType, returnType == .tiff || returnType == .png {
            return self
        }
        return super.validRequestor(forSendType: sendType, returnType: returnType)
    }

    // MARK: - Drag & Drop

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard sender.draggingPasteboard.canReadObject(forClasses: [NSURL.self],
                                                      options: [:]) else { return [] }
        return .copy
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let urls = sender.draggingPasteboard.readObjects(forClasses: [NSURL.self],
                                                         options: [:]) as? [URL] ?? []
        guard let url = urls.first else { return false }
        onImageDrop?(url)
        return true
    }
}
