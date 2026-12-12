import AppKit
import Foundation
import UniformTypeIdentifiers
import WebKit

final class BudgetHost: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let store = NativeStore()
    private let github = GitHubTransport()
    private var configuredRepo: String?
    private let nonce = UUID().uuidString
    private var server: LocalHTTPServer?
    private var window: NSWindow?
    private var webView: WKWebView?
    private var transfer: MacReceiptTransfer?
    private var entryURL: URL?
    /// Zeitpunkte der letzten Abstürze des Webprozesses (für die Neustart-Grenze).
    private var webProcessCrashes: [Date] = []
    /// Größtes Belegbild, das angenommen wird (vorab geprüft, nie erst nach dem Lesen).
    static let maximumReceiptBytes = 30 * 1024 * 1024

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            guard let resources = Bundle.main.resourceURL else { throw NativeError.io("App-Ressourcen fehlen") }
            let server = try LocalHTTPServer(resourceDirectory: resources.appendingPathComponent("Desktop"))
            let entry = try server.start()
            self.entryURL = entry
            self.server = server
            let controller = WKUserContentController()
            controller.add(self, name: "cashCountBridge")
            let boot = BridgeBootstrap.script(nonce: nonce)
            controller.addUserScript(WKUserScript(source: boot, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            let configuration = WKWebViewConfiguration()
            configuration.userContentController = controller
            configuration.websiteDataStore = .nonPersistent()
            configuration.defaultWebpagePreferences.allowsContentJavaScript = true
            let webView = ReceiptWebView(frame: .zero, configuration: configuration)
            webView.navigationDelegate = self
            webView.uiDelegate = self
            webView.onImageDrop = { [weak self] url in self?.handleDroppedImage(url) }
            webView.onPasteboardImage = { [weak self] data in self?.handlePasteboardImage(data) }
            self.webView = webView
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 800),
                                  styleMask: [.titled, .closable, .miniaturizable, .resizable],
                                  backing: .buffered, defer: false)
            window.title = "CashCount Budget"
            window.center()
            window.contentView = webView
            window.delegate = self
            self.window = window
            buildMenu()
            window.makeKeyAndOrderFront(nil)
            webView.load(URLRequest(url: entry, cachePolicy: .reloadIgnoringLocalCacheData))
            NSApp.activate(ignoringOtherApps: true)
            startReceiptTransfer()
        } catch {
            // Kein stilles Beenden: der Nutzer erfährt, warum die App nicht startet.
            NSApp.activate(ignoringOtherApps: true)
            let alert = NSAlert()
            alert.alertStyle = .critical
            alert.messageText = "CashCount Budget konnte nicht starten"
            alert.informativeText = ((error as? NativeError)?.message ?? error.localizedDescription)
                + "\n\nDie gespeicherten Daten wurden nicht verändert."
            alert.addButton(withTitle: "Beenden")
            alert.runModal()
            NSApp.terminate(nil)
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        server?.stop()
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "cashCountBridge")
    }

    func windowWillClose(_ notification: Notification) { NSApp.terminate(nil) }

    /// Stürzt der Webprozess ab, wird die Seite neu geladen (die Daten liegen in der Datei,
    /// nicht in der Seite). Höchstens 3 Mal in 60 Sekunden; danach Meldung und Beenden,
    /// damit keine Absturzschleife entsteht.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        let now = Date()
        webProcessCrashes = webProcessCrashes.filter { now.timeIntervalSince($0) < 60 } + [now]
        guard webProcessCrashes.count <= 3, let entryURL else {
            NSApp.activate(ignoringOtherApps: true)
            let alert = NSAlert()
            alert.alertStyle = .critical
            alert.messageText = "Die Ansicht stürzt wiederholt ab"
            alert.informativeText = "CashCount Budget wird beendet. Gespeicherte Daten sind nicht betroffen; beim nächsten Start wird neu geladen."
            alert.addButton(withTitle: "Beenden")
            alert.runModal()
            NSApp.terminate(nil)
            return
        }
        webView.load(URLRequest(url: entryURL, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    private func local(_ url: URL?) -> Bool {
        guard let url, let server else { return false }
        return BridgeValidation.validFrame(isMainFrame: true, scheme: url.scheme, host: url.host,
                                           port: url.port, expectedPort: server.port)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(local(navigationAction.request.url) && navigationAction.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(local(navigationResponse.response.url) ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }

    func webView(_ webView: WKWebView,
                 runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, local(frame.request.url) else {
            completionHandler(nil)
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self else {
                completionHandler(nil)
                return
            }
            let panel = NSOpenPanel()
            // Der Dateiinput der WebView bedient den Backup-Import (JSON) und den
            // Kontoauszug-Import (CSV). Ohne den CSV-Typ waere die CSV-Datei im
            // macOS-Panel unsichtbar und der Import unbedienbar.
            panel.allowedContentTypes = [.json, .commaSeparatedText]
            panel.allowsMultipleSelection = parameters.allowsMultipleSelection
            panel.canChooseDirectories = parameters.allowsDirectories
            panel.canChooseFiles = true
            NSApp.activate(ignoringOtherApps: true)
            self.window?.makeKeyAndOrderFront(nil)
            if let window = self.window {
                panel.beginSheetModal(for: window) { response in
                    let urls = panel.urls.isEmpty ? (panel.url.map { [$0] } ?? []) : panel.urls
                    completionHandler(response == .OK && !urls.isEmpty ? urls : nil)
                }
            } else {
                panel.begin { response in
                    let urls = panel.urls.isEmpty ? (panel.url.map { [$0] } ?? []) : panel.urls
                    completionHandler(response == .OK && !urls.isEmpty ? urls : nil)
                }
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard webView != nil, let server else { return }
        let frame = message.frameInfo
        let url = frame.request.url
        let id = (message.body as? [String: Any])?["id"] as? String
        guard BridgeValidation.validFrame(isMainFrame: frame.isMainFrame, scheme: url?.scheme,
                                          host: url?.host, port: url?.port, expectedPort: server.port) else {
            // Abgelehnter Frame: mit lesbarer Call-ID eine Fehlerantwort, sonst ignorieren.
            if let id { settle(id, result: nil, error: .invalid("Aufruf abgelehnt")) }
            return
        }
        do {
            let call = try BridgeValidation.parse(message.body, expectedNonce: nonce)
            if call.operation == "importBackup" {
                presentOpenBackupPanel(callId: call.id)
                return
            }
            if call.operation == "exportBackup" {
                let data = (call.payload as! [String: Any])["data"] as! [String: Any]
                presentExportBackupPanel(callId: call.id, data: data)
                return
            }
            if call.operation == "receipt.setKey" {
                presentReceiptKeyPrompt(callId: call.id)
                return
            }
            if call.operation == "receipt.pickImage" {
                presentReceiptImagePanel(callId: call.id)
                return
            }
            if call.operation == "receipt.extract" {
                let payload = call.payload as! [String: Any]
                let imageRef = payload["imageRef"] as! String
                Task { [weak self] in
                    do {
                        let extraction = try await ReceiptService.shared.extract(named: imageRef)
                        DispatchQueue.main.async { self?.settle(call.id, result: extraction, error: nil) }
                    } catch let error as ReceiptExtractionError {
                        let failure = NativeError.receipt(error.localizedDescription + " (" + error.queueReason + ")")
                        DispatchQueue.main.async { self?.settle(call.id, result: nil, error: failure) }
                    } catch {
                        let failure = NativeError.receipt("Die Belegauswertung ist fehlgeschlagen.")
                        DispatchQueue.main.async { self?.settle(call.id, result: nil, error: failure) }
                    }
                }
                return
            }
            if call.operation == "github" {
                let payload = call.payload as! [String: Any]
                github.perform(action: payload["action"] as! String, payload: payload) { [weak self] outcome in
                    DispatchQueue.main.async {
                        guard let self else { return }
                        // Das konfigurierte Repository folgt dem Zustand des Transports: schlägt
                        // configure/verify fehl, setzt der Transport es zurück - der Host zieht nach.
                        self.syncConfiguredRepo()
                        switch outcome {
                        case .success(let value):
                            self.settle(call.id, result: value, error: nil)
                        case .failure(let failure as GitHubTransportError):
                            self.settle(call.id, result: nil, error: .transport(failure.code, failure.message))
                        case .failure:
                            self.settle(call.id, result: nil, error: .transport("GITHUB_ERROR", "GitHub-Vorgang fehlgeschlagen"))
                        }
                    }
                }
                return
            }
            let result = try perform(call)
            settle(call.id, result: result, error: nil)
        } catch let error as NativeError {
            if let id { settle(id, result: nil, error: error) }
        } catch {
            if let id { settle(id, result: nil, error: .io("Vorgang fehlgeschlagen")) }
        }
    }

    /// Übernimmt das Repository aus dem Transport (`getConfig` antwortet synchron).
    /// Nicht konfiguriert, unvollständig oder zurückgesetzt ergibt `nil`.
    private func syncConfiguredRepo() {
        var repo: String?
        github.perform(action: "getConfig", payload: [:]) { outcome in
            if case .success(let value) = outcome, value["configured"] as? Bool == true {
                repo = value["repo"] as? String
            }
        }
        configuredRepo = repo
    }

    private func perform(_ call: BridgeCall) throws -> Any {
        switch call.operation {
        case "loadState":
            do { return try store.load() ?? NSNull() }
            catch let error as NativeError {
                // Beschädigter Bestand: zusätzlich zur Fehlerkarte der Oberfläche eine Meldung,
                // damit der Hinweis auf backups/ nicht mit dem Neustart verschwindet.
                if error.message.hasPrefix(NativeStore.corruptPrefix) {
                    presentMessage(title: "Datenbestand beschädigt", text: error.message)
                }
                throw error
            }
        case "saveState":
            let data = (call.payload as! [String: Any])["data"] as! [String: Any]
            try store.save(data)
            return ["saved": true]
        case "replaceState":
            let data = (call.payload as! [String: Any])["data"] as! [String: Any]
            try store.replaceState(data)
            return ["saved": true]
        case "importBackup": throw NativeError.unavailable
        case "loadAccountConfig": return try store.loadAccountConfig()
        case "saveAccountConfig":
            let config = (call.payload as! [String: Any])["config"] as! [String: Any]
            try store.saveAccountConfig(config)
            return ["saved": true]
        case "loadSyncState":
            guard let configuredRepo else { return NSNull() }
            return try store.loadSyncState(repo: configuredRepo) ?? NSNull()
        case "saveSyncState":
            guard let configuredRepo else { throw NativeError.transport("GITHUB_CONFIG", "Repository zuerst konfigurieren") }
            let state = (call.payload as! [String: Any])["state"] as! [String: Any]
            try store.saveSyncState(state, repo: configuredRepo)
            return ["saved": true]
        case "loadSyncJournal":
            guard let configuredRepo else { throw NativeError.transport("GITHUB_CONFIG", "Repository zuerst konfigurieren") }
            return try store.loadSyncJournal(repo: configuredRepo) ?? NSNull()
        case "beginSyncJournal":
            guard let configuredRepo else { throw NativeError.transport("GITHUB_CONFIG", "Repository zuerst konfigurieren") }
            let journal = (call.payload as! [String: Any])["journal"] as! [String: Any]
            try store.beginSyncJournal(journal, repo: configuredRepo)
            return ["saved": true]
        case "confirmSyncJournal":
            guard let configuredRepo else { throw NativeError.transport("GITHUB_CONFIG", "Repository zuerst konfigurieren") }
            let payload = call.payload as! [String: Any]
            try store.confirmSyncJournal(file: payload["file"] as! String, sha: payload["sha"] as! String, repo: configuredRepo)
            return ["saved": true]
        case "clearSyncJournal":
            guard let configuredRepo else { throw NativeError.transport("GITHUB_CONFIG", "Repository zuerst konfigurieren") }
            try store.clearSyncJournal(repo: configuredRepo)
            return ["saved": true]
        case "discardSyncJournal":
            guard let configuredRepo else { throw NativeError.transport("GITHUB_CONFIG", "Repository zuerst konfigurieren") }
            try store.discardSyncJournal(repo: configuredRepo)
            return ["saved": true]
        case "receipt.keyStatus": return ["hasKey": ReceiptService.shared.hasAPIKey(),
                                           "model": ReceiptService.shared.modelName]
        case "receipt.queue": return ReceiptService.shared.queueState()
        case "receipt.inbox": return ReceiptService.shared.inbox()
        case "receipt.dismiss":
            let payload = call.payload as! [String: Any]
            try ReceiptService.shared.dismiss(imageRef: payload["imageRef"] as! String)
            return ["dismissed": true]
        case "receipt.pairing":
            // Der PIN, mit dem sich das iPhone direkt verbindet.
            guard let transfer else { throw NativeError.unavailable }
            return transfer.pairingInfo
        case "exportBackup": throw NativeError.unavailable
        case "github": throw NativeError.unavailable
        default: throw NativeError.invalid("Unbekannte Operation")
        }
    }

    private func presentOpenBackupPanel(callId: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [.json]
            panel.allowsMultipleSelection = false
            panel.canChooseDirectories = false
            panel.canChooseFiles = true
            NSApp.activate(ignoringOtherApps: true)
            self.window?.makeKeyAndOrderFront(nil)
            let handleResponse: (NSApplication.ModalResponse) -> Void = { [weak self] response in
                guard let self else { return }
                guard response == .OK, let url = panel.url else {
                    self.settle(callId, result: nil, error: .cancelled)
                    return
                }
                do {
                    let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
                    guard (attrs[.size] as? NSNumber)?.intValue ?? Int.max <= NativeJSON.maximumBytes else {
                        throw NativeError.invalid("Backup-Datei zu groß")
                    }
                    let data = try Data(contentsOf: url)
                    let imported = try NativeJSON.backupRoot(from: data)
                    self.settle(callId, result: imported, error: nil)
                } catch let error as NativeError {
                    self.settle(callId, result: nil, error: error)
                } catch {
                    self.settle(callId, result: nil, error: .io("Backup konnte nicht gelesen werden"))
                }
            }
            if let window = self.window {
                panel.beginSheetModal(for: window, completionHandler: handleResponse)
            } else {
                panel.begin(completionHandler: handleResponse)
            }
        }
    }

    private func presentExportBackupPanel(callId: String, data: [String: Any]) {
        do {
            let bytes = try NativeJSON.exportBackup(data)
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                let panel = NSSavePanel()
                panel.allowedContentTypes = [.json]
                panel.nameFieldStringValue = "CashCount-Budget-Backup.json"
                NSApp.activate(ignoringOtherApps: true)
                self.window?.makeKeyAndOrderFront(nil)
                let handleResponse: (NSApplication.ModalResponse) -> Void = { [weak self] response in
                    guard let self else { return }
                    guard response == .OK, let url = panel.url else {
                        self.settle(callId, result: nil, error: .cancelled)
                        return
                    }
                    do {
                        try NativeStore.atomicWrite(bytes, to: url)
                        self.settle(callId, result: ["exported": true], error: nil)
                    } catch let error as NativeError {
                        self.settle(callId, result: nil, error: error)
                    } catch {
                        self.settle(callId, result: nil, error: .io("Backup konnte nicht geschrieben werden"))
                    }
                }
                if let window = self.window {
                    panel.beginSheetModal(for: window, completionHandler: handleResponse)
                } else {
                    panel.begin(completionHandler: handleResponse)
                }
            }
        } catch let error as NativeError {
            settle(callId, result: nil, error: error)
        } catch {
            settle(callId, result: nil, error: .io("Backup konnte nicht vorbereitet werden"))
        }
    }

    // MARK: - Belege

    /// Die Menueleiste: Belege vom iPhone (Continuity Camera), Bild waehlen, Key.
    private func buildMenu() {
        let mainMenu = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(NSMenuItem(title: "CashCount Budget beenden", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        appItem.submenu = appMenu
        mainMenu.addItem(appItem)
        let belegItem = NSMenuItem()
        let belegMenu = NSMenu(title: "Beleg")
        let continuity = NSMenuItem(title: "Vom iPhone aufnehmen (Continuity Camera)", action: #selector(takeReceiptFromPasteboard), keyEquivalent: "")
        continuity.target = self
        belegMenu.addItem(continuity)
        let pick = NSMenuItem(title: "Belegbild wählen …", action: #selector(pickReceiptImage), keyEquivalent: "")
        pick.target = self
        belegMenu.addItem(pick)
        let key = NSMenuItem(title: "Claude API-Key und Modell …", action: #selector(editReceiptAPIKey), keyEquivalent: "")
        key.target = self
        belegMenu.addItem(key)
        belegItem.submenu = belegMenu
        mainMenu.addItem(belegItem)
        NSApp.mainMenu = mainMenu
    }

    @objc private func takeReceiptFromPasteboard() {
        // Die Rohdaten (PNG/TIFF) gehen unverändert an den Bildprozessor (ImageIO liest
        // beides); die Umwandlung über NSImage entfällt, damit der Main-Thread frei bleibt.
        let board = NSPasteboard.general
        guard let raw = board.data(forType: .png) ?? board.data(forType: .tiff) else {
            presentMessage(title: "Kein Bild gefunden",
                           text: "Nimm mit dem iPhone ein Foto auf oder wähle eine Bilddatei. Das Bild liegt dann in der Zwischenablage.")
            return
        }
        handlePasteboardImage(raw)
    }

    @objc private func pickReceiptImage() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.jpeg, .png, .heic, .pdf]
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
        guard let window else { return }
        panel.beginSheetModal(for: window) { [weak self] response in
            guard let self else { return }
            guard response == .OK, let url = panel.url else { return }
            self.importReceiptFile(url, name: "beleg") { self.finishReceiptImport($0) }
        }
    }

    @objc private func editReceiptAPIKey() {
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
        guard let answer = askForAPIKeyAndModel() else { return }
        do {
            if let key = answer.key { try ReceiptService.shared.setAPIKey(key) }
            ReceiptService.shared.setModelName(answer.model)
            presentMessage(title: "Key gespeichert",
                           text: "Der Key liegt in der Keychain dieses Geräts. Ausgewertet wird mit dem Modell "
                               + ReceiptService.shared.modelName + ".")
        } catch {
            presentMessage(title: "Key nicht gespeichert", text: error.localizedDescription)
        }
    }

    /// Die native Abfrage von Key und Modell: der Key beruehrt das WebView nie.
    /// Das Modell legt fest, welches Claude-Modell die Belege auswertet. Bleibt das
    /// Key-Feld leer, wird der gespeicherte Key behalten — so laesst sich nur das
    /// Modell wechseln.
    private func askForAPIKeyAndModel() -> (key: String?, model: String)? {
        let alert = NSAlert()
        alert.messageText = "Claude API-Key"
        alert.informativeText = "Der Key wird in der Keychain gespeichert (nur auf diesem Gerät) und nie in die Daten geschrieben. Das Modell wertet die Belege aus."
        let keyField = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        keyField.placeholderString = "sk-ant-…"
        let modelField = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        modelField.stringValue = ReceiptService.shared.modelName
        func caption(_ text: String) -> NSTextField {
            let label = NSTextField(labelWithString: text)
            label.font = .systemFont(ofSize: 12, weight: .medium)
            label.textColor = .secondaryLabelColor
            label.alignment = .right
            return label
        }
        // Feste Rahmen: das accessoryView eines NSAlert legt seine Elemente nicht
        // selbst in Auto Layout, ein Stapel ohne Rahmen ueberlappt den Text.
        let accessory = NSView(frame: NSRect(x: 0, y: 0, width: 340, height: 92))
        let keyLabel = caption("API-Key")
        keyLabel.frame = NSRect(x: 0, y: 64, width: 90, height: 18)
        keyField.frame = NSRect(x: 100, y: 62, width: 240, height: 24)
        let modelLabel = caption("Modell")
        modelLabel.frame = NSRect(x: 0, y: 28, width: 90, height: 18)
        modelField.frame = NSRect(x: 100, y: 26, width: 240, height: 24)
        for view in [keyLabel, keyField, modelLabel, modelField] as [NSView] {
            accessory.addSubview(view)
        }
        alert.accessoryView = accessory
        alert.addButton(withTitle: "Speichern")
        alert.addButton(withTitle: "Abbrechen")
        guard alert.runModal() == .alertFirstButtonReturn else { return nil }
        let key = keyField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let model = modelField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if key.isEmpty && !ReceiptService.shared.hasAPIKey() {
            presentMessage(title: "Kein Key eingegeben", text: "Ohne API-Key können keine Belege ausgewertet werden.")
            return nil
        }
        return (key.isEmpty ? nil : key, model.isEmpty ? ReceiptService.defaultModel : model)
    }

    private func handleDroppedImage(_ url: URL) {
        importReceiptFile(url, name: "beleg") { [weak self] in self?.finishReceiptImport($0) }
    }

    private func handlePasteboardImage(_ data: Data) {
        importReceiptData(data, name: "iphone") { [weak self] in self?.finishReceiptImport($0) }
    }

    /// Prüft die Größe VOR dem Lesen (Attribute, nicht Inhalt), liest die Datei und
    /// bereitet das Bild im Hintergrund auf; `done` läuft auf dem Main-Thread.
    /// PDF bleibt erlaubt: der Bildprozessor (CashCountKit) rendert die erste Seite.
    private func importReceiptFile(_ url: URL, name: String, done: @escaping (Result<String, Error>) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result<String, Error> {
                let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
                guard ((attributes[.size] as? NSNumber)?.intValue ?? Int.max) <= BudgetHost.maximumReceiptBytes else {
                    throw ReceiptServiceError.invalid("Die Datei ist größer als 30 MB.")
                }
                let data = try Data(contentsOf: url)
                return try ReceiptService.shared.store(data, suggestedName: name)
            }
            DispatchQueue.main.async { done(result) }
        }
    }

    /// Wie `importReceiptFile`, für Daten aus der Zwischenablage.
    private func importReceiptData(_ data: Data, name: String, done: @escaping (Result<String, Error>) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result<String, Error> {
                guard data.count <= BudgetHost.maximumReceiptBytes else {
                    throw ReceiptServiceError.invalid("Das Bild ist größer als 30 MB.")
                }
                return try ReceiptService.shared.store(data, suggestedName: name)
            }
            DispatchQueue.main.async { done(result) }
        }
    }

    private func finishReceiptImport(_ result: Result<String, Error>) {
        switch result {
        case .success(let stored): extractAndDeliver(stored)
        case .failure(let error as ReceiptExtractionError):
            presentMessage(title: "Belegbild nicht verarbeitet", text: error.localizedDescription)
        case .failure(let error):
            presentMessage(title: "Belegbild nicht lesbar", text: error.localizedDescription)
        }
    }

    /// Legt das Bild lokal ab, wertet es aus und schickt das Ergebnis an den Pruefbildschirm.
    /// Der Empfang von Belegen, die vom iPhone kommen. Der Mac meldet sich im
    /// lokalen Netz an; die Belege werden wie ein Bild aus der Zwischenablage
    /// behandelt - abgelegt, ausgewertet und im Pruefbildschirm gezeigt.
    private func startReceiptTransfer() {
        let transfer = MacReceiptTransfer { [weak self] data, name in
            guard let self else { throw ReceiptTransferError.sendFailed("Die App laeuft nicht mehr.") }
            let stored = try ReceiptService.shared.storeFromPhone(data, phoneName: name)
            // Ein bekannter Beleg wird nur bestaetigt, nicht erneut ausgewertet.
            if stored.isNew {
                DispatchQueue.main.async { self.extractAndDeliver(stored.name) }
            }
        }
        transfer.onError = { [weak self] message in
            self?.presentMessage(title: "Beleg nicht angenommen", text: message)
        }
        transfer.onStateChange = { [weak self] state in
            if case .failed(let reason) = state {
                self?.presentMessage(title: "Uebertragung nicht bereit", text: reason)
            }
        }
        self.transfer = transfer
        transfer.start()
    }

    /// Wertet den abgelegten Beleg aus und zeigt den Pruefbildschirm.
    private func extractAndDeliver(_ stored: String) {
        Task { [weak self] in
            do {
                let extraction = try await ReceiptService.shared.extract(named: stored)
                DispatchQueue.main.async { self?.deliverReceipt(extraction) }
            } catch let error as ReceiptExtractionError {
                DispatchQueue.main.async { self?.deliverReceiptError(error.localizedDescription + " (" + error.queueReason + ")", imageRef: stored) }
            } catch {
                DispatchQueue.main.async { self?.deliverReceiptError("Die Belegauswertung ist fehlgeschlagen.", imageRef: stored) }
            }
        }
    }

    /// Der Rumpf des Ereignis-Aufrufs. WebKit bindet die Schluessel von "arguments"
    /// als benannte Variablen; ein nackter Member-Ausdruck wuerde nie ausgefuehrt.
    static let emitBody = "window.cashCountNativeEvents.emit(name, detail)"

    private func deliverReceipt(_ payload: [String: Any]) {
        let ref = payload["imageRef"] as? String ?? "?"
        emitEvent("receipt", detail: payload, imageRef: ref)
    }

    private func deliverReceiptError(_ message: String, imageRef: String) {
        emitEvent("receiptError", detail: ["message": message, "imageRef": imageRef], imageRef: imageRef)
    }

    private func emitEvent(_ name: String, detail: [String: Any], imageRef: String) {
        guard let webView else {
            ReceiptLog.append("Zustellung (\(name)) Fehler: \(imageRef) - kein Fenster")
            return
        }
        webView.callAsyncJavaScript(Self.emitBody, arguments: ["name": name, "detail": detail], in: nil, in: .page) { result in
            switch result {
            case .success: ReceiptLog.append("Zustellung (\(name)) OK: \(imageRef)")
            case .failure(let error): ReceiptLog.append("Zustellung (\(name)) Fehler: \(imageRef) - \(error.localizedDescription)")
            }
        }
    }

    private func presentReceiptKeyPrompt(callId: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            NSApp.activate(ignoringOtherApps: true)
            self.window?.makeKeyAndOrderFront(nil)
            guard let answer = self.askForAPIKeyAndModel() else {
                self.settle(callId, result: nil, error: .cancelled)
                return
            }
            do {
                if let key = answer.key { try ReceiptService.shared.setAPIKey(key) }
                ReceiptService.shared.setModelName(answer.model)
                self.settle(callId, result: ["saved": true, "model": ReceiptService.shared.modelName], error: nil)
            } catch {
                self.settle(callId, result: nil, error: .invalid("Der Key konnte nicht gespeichert werden."))
            }
        }
    }

    private func presentReceiptImagePanel(callId: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [.jpeg, .png, .heic, .pdf]
            panel.allowsMultipleSelection = false
            panel.canChooseDirectories = false
            panel.canChooseFiles = true
            NSApp.activate(ignoringOtherApps: true)
            self.window?.makeKeyAndOrderFront(nil)
            let handleResponse: (NSApplication.ModalResponse) -> Void = { [weak self] response in
                guard let self else { return }
                guard response == .OK, let url = panel.url else {
                    self.settle(callId, result: nil, error: .cancelled)
                    return
                }
                self.importReceiptFile(url, name: "beleg") { [weak self] result in
                    guard let self else { return }
                    switch result {
                    case .failure(let error as ReceiptExtractionError):
                        self.settle(callId, result: nil, error: .receipt(error.localizedDescription))
                    case .failure(let error as ReceiptServiceError):
                        self.settle(callId, result: nil, error: .receipt(error.localizedDescription))
                    case .failure:
                        self.settle(callId, result: nil, error: .io("Das Belegbild liess sich nicht lesen"))
                    case .success(let stored):
                        Task { [weak self] in
                            do {
                                let extraction = try await ReceiptService.shared.extract(named: stored)
                                DispatchQueue.main.async { self?.settle(callId, result: extraction, error: nil) }
                            } catch let error as ReceiptExtractionError {
                                let failure = NativeError.receipt(error.localizedDescription + " (" + error.queueReason + ")")
                                DispatchQueue.main.async { self?.settle(callId, result: nil, error: failure) }
                            } catch {
                                let failure = NativeError.receipt("Die Belegauswertung ist fehlgeschlagen.")
                                DispatchQueue.main.async { self?.settle(callId, result: nil, error: failure) }
                            }
                        }
                    }
                }
            }
            if let window = self.window {
                panel.beginSheetModal(for: window, completionHandler: handleResponse)
            } else {
                panel.begin(completionHandler: handleResponse)
            }
        }
    }

    private func presentMessage(title: String, text: String) {
        DispatchQueue.main.async {
            let alert = NSAlert()
            alert.messageText = title
            alert.informativeText = text
            alert.addButton(withTitle: "OK")
            NSApp.activate(ignoringOtherApps: true)
            alert.runModal()
        }
    }

    private func settle(_ id: String, result: Any?, error: NativeError?) {
        guard let webView else { return }
        let errorValue: Any = error.map { ["code": $0.code, "message": $0.message] } ?? NSNull()
        webView.callAsyncJavaScript("window.cashCountNative.__settle(id, result, error)",
                                    arguments: ["id": id, "result": result ?? NSNull(), "error": errorValue],
                                    in: nil, in: .page) { _ in }
    }
}
