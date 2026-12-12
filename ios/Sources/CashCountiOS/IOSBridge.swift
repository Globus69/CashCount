import Foundation
import WebKit

/// Die Bruecke der iOS-Huelle.
///
/// R8a liefert das Geruest: die Oberflaeche braucht zum Start genau zwei
/// Antworten - loadState und loadAccountConfig. Beide liefern noch nichts (null),
/// also startet die Oberflaeche mit leerem Bestand. Jeder weitere Aufruf wird
/// sauber abgelehnt, bis die Pakete R8b (Scan) und R8c (Daten, Uebertragung)
/// folgen.
///
/// Der Vertrag ist derselbe wie auf dem Mac: dieselbe Pruefung, dieselbe
/// Allowlist, dieselbe Antwortform. Nur die dahinterliegende Funktion fehlt.
final class IOSBridge: NSObject, WKScriptMessageHandler {
    private let nonce = UUID().uuidString
    private weak var webView: WKWebView?
    private var expectedPort: UInt16 = 0

    /// Das Boot-Skript: derselbe Text wie in der Mac-Huelle.
    var bootstrapScript: String { BridgeBootstrap.script(nonce: nonce) }

    func attach(webView: WKWebView, port: UInt16) {
        self.webView = webView
        self.expectedPort = port
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard webView != nil else { return }
        let frame = message.frameInfo
        let url = frame.request.url
        guard BridgeValidation.validFrame(isMainFrame: frame.isMainFrame, scheme: url?.scheme,
                                          host: url?.host, port: url?.port, expectedPort: expectedPort) else { return }
        let id = (message.body as? [String: Any])?["id"] as? String
        do {
            let call = try BridgeValidation.parse(message.body, expectedNonce: nonce)
            switch call.operation {
            case "loadState", "loadAccountConfig":
                // Der Bestand folgt mit R8c. Bis dahin startet die Oberflaeche leer.
                settle(id: call.id, result: NSNull(), error: nil)
            default:
                settle(id: call.id, result: nil,
                       error: .invalid("Diese Funktion steht in der iOS-Huelle noch nicht zur Verfuegung."))
            }
        } catch let error as NativeError {
            if let id { settle(id: id, result: nil, error: error) }
        } catch {
            if let id { settle(id: id, result: nil, error: .io("Vorgang fehlgeschlagen")) }
        }
    }

    private func settle(id: String, result: Any?, error: NativeError?) {
        guard let webView else { return }
        let errorValue: Any = error.map { ["code": $0.code, "message": $0.message] } ?? NSNull()
        webView.callAsyncJavaScript("window.cashCountNative.__settle(id, result, error)",
                                    arguments: ["id": id, "result": result ?? NSNull(), "error": errorValue],
                                    in: nil, in: .page) { _ in }
    }
}
