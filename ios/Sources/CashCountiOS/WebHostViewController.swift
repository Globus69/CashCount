import CashCountKit
import UIKit
import WebKit

/// Die iOS-Hülle: sie liefert die Web-Oberfläche aus dem eigenen Bundle aus und
/// lädt sie in eine WebView.
///
/// Der Server bindet 127.0.0.1 - wie auf dem Mac. Dadurch hat die Oberfläche
/// denselben Ursprung wie dort, und der lokale Speicher (IndexedDB) verhält
/// sich wie erwartet. Die WebView darf ausschließlich diesen Server besuchen.
///
/// Über der Oberfläche liegt die native Leiste: sie startet den Scan mit der
/// Dokumentenkamera (R8b) und zeigt, wie viele Belege auf die Übertragung
/// warten (R8c).
final class WebHostViewController: UIViewController, WKNavigationDelegate {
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
            let server = try LocalHTTPServer(resourceDirectory: resources)
            let entry = try server.start()
            self.server = server

            let controller = WKUserContentController()
            controller.add(bridge, name: "cashCountBridge")
            controller.addUserScript(WKUserScript(source: bridge.bootstrapScript,
                                                 injectionTime: .atDocumentStart,
                                                 forMainFrameOnly: true))
            let configuration = WKWebViewConfiguration()
            configuration.userContentController = controller
            configuration.websiteDataStore = .nonPersistent()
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
                self?.presentCodeDialog()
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
            }
            bar.update(pending: scanner.pendingCount(), state: transferState)
            transfer.start()
            webView.load(URLRequest(url: entry, cachePolicy: .reloadIgnoringLocalCacheData))
        } catch {
            showFailure(error)
        }
    }

    /// Der Code vom Mac: damit wird der Mac direkt verbunden — ohne Suche im
    /// Netz. Der Code bleibt gemerkt, nach dem Start muss nichts mehr getan
    /// werden.
    private func presentCodeDialog() {
        let hinweis = "Der Mac zeigt seinen Code im Bereich „Belege“. Code hier\neintragen — oder „Suche im Netz“ wählen."
        let dialog = UIAlertController(title: "Mit dem Mac verbinden",
                                       message: hinweis,
                                       preferredStyle: .alert)
        dialog.addTextField { [weak self] feld in
            feld.placeholder = "CC-192.168.1.24-54321-A7B2C3"
            feld.text = self?.transfer.code
            feld.autocapitalizationType = .allCharacters
            feld.autocorrectionType = .no
            feld.clearButtonMode = .whileEditing
        }
        dialog.addAction(UIAlertAction(title: "Verbinden", style: .default) { [weak self, weak dialog] _ in
            guard let self, let text = dialog?.textFields?.first?.text else { return }
            do {
                try self.transfer.setCode(text)
            } catch {
                self.scanBar?.show(message: error.localizedDescription)
            }
        })
        dialog.addAction(UIAlertAction(title: "Suche im Netz", style: .default) { [weak self] _ in
            self?.transfer.clearCode()
        })
        dialog.addAction(UIAlertAction(title: "Abbrechen", style: .cancel))
        present(dialog, animated: true)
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
