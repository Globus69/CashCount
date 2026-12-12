import UIKit
import WebKit

/// Die iOS-Huelle: sie liefert die Web-Oberflaeche aus dem eigenen Bundle aus und
/// laedt sie in eine WebView.
///
/// Der Server bindet 127.0.0.1 - wie auf dem Mac. Dadurch hat die Oberflaeche
/// denselben Ursprung wie dort, und der lokale Speicher (IndexedDB) verhaelt
/// sich wie erwartet. Die WebView darf ausschliesslich diesen Server besuchen.
final class WebHostViewController: UIViewController, WKNavigationDelegate {
    private var server: LocalHTTPServer?
    private var webView: WKWebView?
    private let bridge = IOSBridge()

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
            NSLayoutConstraint.activate([
                webView.topAnchor.constraint(equalTo: view.topAnchor),
                webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
                webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
                webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            ])
            self.webView = webView
            bridge.attach(webView: webView, port: server.port)
            webView.load(URLRequest(url: entry, cachePolicy: .reloadIgnoringLocalCacheData))
        } catch {
            showFailure(error)
        }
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
            message = "Die Oberflaeche konnte nicht gestartet werden."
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
