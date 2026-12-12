import CashCountKit
import UIKit
import WebKit

/// Die iOS-Hülle: sie liefert die PWA aus dem eigenen Bundle aus und lädt sie
/// in eine WebView.
///
/// Ausgeliefert wird der Ordner „src" — die PWA, die auch auf GitHub Pages
/// läuft. Die App zeigt damit dieselbe Oberfläche wie die Live-Version; die
/// Auswertung der Belege bleibt am Mac.
///
/// Der Server bindet 127.0.0.1 mit einem festen Port. Der feste Port ist
/// wichtig: nur bei gleichem Ursprung (http://127.0.0.1:54322) findet die
/// WebView ihren IndexedDB-Bestand wieder — sonst wäre die App nach jedem
/// Start leer.
///
/// Unter der Oberfläche liegt die native Leiste: sie startet den Scan mit der
/// Dokumentenkamera (R8b), zeigt, wie viele Belege auf die Übertragung warten
/// (R8c), und öffnet das Menü mit dem PIN und der Live-Version.
final class WebHostViewController: UIViewController, WKNavigationDelegate, IOSBridgeHost {
    /// Der feste Port des lokalen Servers — er hält den Ursprung stabil.
    static let webPort: UInt16 = 54322
    private var server: LocalHTTPServer?
    private var webView: WKWebView?
    private var scanBar: ScanBarView?
    private let bridge = IOSBridge()
    private let scanner = ReceiptScanner()
    private let transfer = TransferController(pending: PendingReceipts())
    private var transferState: ReceiptTransferState = .idle
    /// Der letzte Stand der wartenden Belege — damit ein neuer Beleg
    /// erkannt wird.
    private var letzterStand = 0
    /// Der laufende Scan-Aufruf aus der Oberflaeche (Antwort steht noch aus).
    private var scanAufruf: String?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        startHosting()
    }

    deinit {
        server?.stop()
    }

    private func startHosting() {
        do {
            guard let resources = Bundle.main.resourceURL else { throw NativeError.io("App-Ressourcen fehlen") }
            // Die PWA liegt im Bundle unter "src".
            let root = resources.appendingPathComponent("src", isDirectory: true)
            // Die GitHub-API ist erlaubt: die PWA gleicht ihren Bestand über
            // das private Repository mit dem Mac ab.
            let server = try LocalHTTPServer(resourceDirectory: root,
                                             port: Self.webPort,
                                             connectSources: ["https://api.github.com"])
            let entry = try server.start()
            self.server = server

            let controller = WKUserContentController()
            controller.add(bridge, name: "cashCountBridge")
            controller.addUserScript(WKUserScript(source: bridge.bootstrapScript,
                                                 injectionTime: .atDocumentStart,
                                                 forMainFrameOnly: true))
            let configuration = WKWebViewConfiguration()
            configuration.userContentController = controller
            // Der Speicher muss bestehen bleiben: die PWA hält ihren Bestand
            // im IndexedDB, und der lebt am Ursprung.
            configuration.websiteDataStore = .default()
            configuration.defaultWebpagePreferences.allowsContentJavaScript = true
            let webView = WKWebView(frame: view.bounds, configuration: configuration)
            webView.navigationDelegate = self
            webView.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(webView)

            let bar = ScanBarView()
            bar.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(bar)
            scanBar = bar

            NSLayoutConstraint.activate([
                webView.topAnchor.constraint(equalTo: view.topAnchor),
                webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
                webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
                bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
                bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
                // Die Leiste sitzt auf dem sicheren Bereich: darunter bleibt nur
                // der Streifen der Home-Anzeige, der dieselbe Farbe traegt.
                bar.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
                bar.heightAnchor.constraint(equalToConstant: ScanBarView.height),
                webView.bottomAnchor.constraint(equalTo: bar.topAnchor),
            ])

            self.webView = webView
            bridge.attach(webView: webView, port: server.port)
            bridge.host = self
            scanner.onFinish = { [weak self] aufgenommen in
                guard let self else { return }
                // Die PWA wartet auf diese Antwort: erst jetzt ist der
                // Aufruf aus der Oberflaeche beantwortet.
                if let callId = self.scanAufruf {
                    self.scanAufruf = nil
                    var stand = self.bridgeTransferStatus()
                    stand["scanned"] = aufgenommen
                    self.bridge.settle(id: callId, result: stand, error: nil)
                }
                if !aufgenommen { return }
            }
            scanner.onChange = { [weak self] count in
                guard let self else { return }
                self.scanBar?.update(pending: count, state: self.transferState)
                // Ein frisch aufgenommener Beleg geht sofort an den Mac, wenn
                // der Mac bereit ist. Sonst wartet er auf den nächsten
                // Verbindungsversuch (oder auf einen Fingertipp auf „Senden“).
                if count > self.letzterStand, self.transferState == .connected {
                    self.transfer.sendAll()
                }
                self.letzterStand = count
            }
            bar.onScan = { [weak self] in
                guard let self else { return }
                self.scanner.start(from: self)
            }
            bar.onSend = { [weak self] in
                self?.transfer.sendAll()
            }
            bar.onConnect = { [weak self] in
                self?.presentMenu()
            }
            transfer.onStateChange = { [weak self] state in
                guard let self else { return }
                self.transferState = state
                self.scanBar?.update(pending: self.transfer.pendingCount(), state: state)
            }
            transfer.onProgress = { [weak self] message in
                self?.scanBar?.show(message: message)
            }
            transfer.onPendingChange = { [weak self] count in
                guard let self else { return }
                self.scanBar?.update(pending: count, state: self.transferState)
                // Die Oberflaeche zeigt die Zahl am Scan-Knopf. Ohne diese
                // Meldung bliebe eine veraltete Zahl stehen, wenn der Mac den
                // Beleg bestaetigt und das iPhone seine Kopie loescht.
                self.meldeBestaende()
            }
            bar.update(pending: scanner.pendingCount(), state: transferState)
            transfer.start()
            // Ohne PIN geht nichts raus - dann wird er gleich abgefragt.
            if transfer.pin.isEmpty {
                scanBar?.show(message: "PIN eingeben")
                DispatchQueue.main.async { [weak self] in self?.presentPinDialog() }
            }
            webView.load(URLRequest(url: entry, cachePolicy: .reloadIgnoringLocalCacheData))
        } catch {
            showFailure(error)
        }
    }

    // MARK: - Die Brücke

    /// Die Oberfläche will einen Beleg aufnehmen: die Dokumentenkamera öffnet
    /// sich. Die Antwort kommt später — der Nutzer fotografiert erst.
    func bridgeStartScan(callId: String) {
        scanAufruf = callId
        scanner.start(from: self)
    }

    /// Die Zahl der wartenden Belege an die Oberflaeche melden.
    private func meldeBestaende() {
        let stand = bridgeTransferStatus()
        webView?.callAsyncJavaScript("window.cashCountNativeEvents.emit",
                                    arguments: ["name": "receiptPending", "detail": stand],
                                    in: nil, in: .page) { _ in }
    }

    /// Der Stand für die Oberfläche: wartende Belege und die Verbindung zum Mac.
    func bridgeTransferStatus() -> [String: Any] {
        ["pending": transfer.pendingCount(),
         "connected": transferState == .connected,
         "state": transferState.label]
    }

    /// Der PIN vom Mac: sechs Ziffern aus dem Bereich „Belege“. Er wird
    /// einmal eingetragen und bleibt gemerkt — danach verbindet sich das
    /// iPhone von selbst.
    private func presentPinDialog() {
        let hinweis = "Der Mac zeigt seinen PIN im Bereich „Belege“. Hier\neintragen — danach ist die Kopplung dauerhaft."
        let dialog = UIAlertController(title: "Mit dem Mac verbinden",
                                       message: hinweis,
                                       preferredStyle: .alert)
        dialog.addTextField { [weak self] feld in
            feld.placeholder = "471823"
            feld.text = self?.transfer.pin
            feld.keyboardType = .numberPad
            feld.autocorrectionType = .no
            feld.clearButtonMode = .whileEditing
        }
        dialog.addAction(UIAlertAction(title: "Verbinden", style: .default) { [weak self, weak dialog] _ in
            guard let self, let text = dialog?.textFields?.first?.text else { return }
            do {
                try self.transfer.setPin(text)
            } catch {
                self.scanBar?.show(message: error.localizedDescription)
            }
        })
        dialog.addAction(UIAlertAction(title: "Abbrechen", style: .cancel))
        present(dialog, animated: true)
    }

    /// Das Menü der Leiste: PIN ändern und die Live-Version öffnen.
    private func presentMenu() {
        let blatt = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        blatt.addAction(UIAlertAction(title: "PIN eingeben oder ändern", style: .default) { [weak self] _ in
            self?.presentPinDialog()
        })
        blatt.addAction(UIAlertAction(title: "Live-Version öffnen", style: .default) { _ in
            // Die veröffentlichte Fassung im Safari — sie ist immer aktuell.
            guard let url = URL(string: "https://globus69.github.io/CashCount/") else { return }
            UIApplication.shared.open(url)
        })
        blatt.addAction(UIAlertAction(title: "Abbrechen", style: .cancel))
        if let blatt = blatt.popoverPresentationController {
            blatt.sourceView = view
            blatt.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 40, width: 1, height: 1)
        }
        present(blatt, animated: true)
    }

    /// Nur der eigene Server darf besucht werden - alles andere wird verworfen.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(local(navigationAction.request.url) && navigationAction.targetFrame?.isMainFrame == true
                       ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(local(navigationResponse.response.url) ? .allow : .cancel)
    }

    private func local(_ url: URL?) -> Bool {
        guard let url, let server else { return false }
        return BridgeValidation.validFrame(isMainFrame: true, scheme: url.scheme, host: url.host,
                                           port: url.port, expectedPort: server.port)
    }

    private func showFailure(_ error: Error) {
        let message: String
        if let failure = error as? NativeError {
            message = failure.message
        } else {
            message = "Die Oberfläche konnte nicht gestartet werden."
        }
        let label = UILabel()
        label.numberOfLines = 0
        label.textAlignment = .center
        label.textColor = .secondaryLabel
        label.text = message
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            label.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            label.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
        ])
    }
}
