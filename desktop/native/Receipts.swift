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

    /// Legt das aufbereitete Bild lokal ab und gibt den Dateinamen zurueck.
    @discardableResult
    func store(_ data: Data, suggestedName: String = "beleg") throws -> String {
        let prepared = try processor.prepare(data: data)
        let directory = imageDirectory
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let name = "\(suggestedName)-\(UUID().uuidString.prefix(8)).jpg"
        let url = directory.appendingPathComponent(name)
        try prepared.data.write(to: url, options: [.atomic])
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        return name
    }

    /// Liest ein abgelegtes Bild. Der Name darf kein Pfad sein.
    func imageData(named name: String) throws -> Data {
        guard !name.isEmpty, !name.contains("/"), !name.contains(".."), name.hasSuffix(".jpg") else {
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
        let data = try imageData(named: name)
        let image = ReceiptImage(data: data, mediaType: "image/jpeg", fileName: name)
        let extractor = ClaudeReceiptExtractor(keyProvider: { [keychain] in
            guard let key = try keychain.readAPIKey(), !key.isEmpty else { throw ReceiptKeychainError.empty }
            return key
        }, configuration: ClaudeReceiptExtractor.Configuration(model: modelName))
        do {
            let extraction = try await extractor.extract(image)
            updateQueue { queue in
                queue.remove(id: queue.entry(imageFileName: name)?.id ?? "")
            }
            return ReceiptService.dictionary(extraction)
        } catch let error as ReceiptExtractionError {
            if error.staysQueued {
                updateQueue { queue in
                    if !queue.contains(imageFileName: name) { queue.enqueue(imageFileName: name) }
                    if let id = queue.entry(imageFileName: name)?.id { queue.markFailure(id: id, reason: error.queueReason) }
                }
            }
            throw error
        }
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
        out["positions"] = extraction.positions.map { position -> [String: Any] in
            var row: [String: Any] = ["product": position.product, "amountCents": position.amountCents,
                                      "confidence": position.confidence]
            if let original = position.originalName { row["originalName"] = original }
            if let quantity = position.quantity { row["quantity"] = quantity }
            if let unit = position.unitPriceCents { row["unitPriceCents"] = unit }
            if let language = position.language { row["language"] = language }
            if let hint = position.categoryHint { row["categoryHint"] = hint }
            return row
        }
        return out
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
