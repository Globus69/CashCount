import Foundation
import WebKit

/// Die Bruecke der iOS-Huelle.
///
/// Der Vertrag ist derselbe wie auf dem Mac: dieselbe Pruefung, dieselbe
/// Allowlist, dieselbe Antwortform. loadState und loadAccountConfig liefern
/// noch nichts (null) - die PWA in src/ bringt ihren Bestand selbst mit
/// (IndexedDB) und liest sich ueber den GitHub-Abgleich vom Mac.
///
/// Zwei Aufrufe kommen zur PWA dazu:
/// - `receipt.scan` startet die Dokumentenkamera. Die Antwort kommt erst
///   spaeter: der Nutzer fotografiert, bestaetigt, und erst dann antwortet
///   die Bruecke.
/// - `receipt.status` meldet den Stand der Uebertragung (wartende Belege,
///   Verbindung zum Mac).
protocol IOSBridgeHost: AnyObject {
    /// Startet den Scan. Die Antwort folgt ueber settle, wenn der Nutzer
    /// fertig ist.
    func bridgeStartScan(callId: String)
    /// Der Stand der Uebertragung fuer die Oberflaeche.
    func bridgeTransferStatus() -> [String: Any]
}

final class IOSBridge: NSObject, WKScriptMessageHandler {
    private let nonce = UUID().uuidString
    private weak var webView: WKWebView?
    private var expectedPort: UInt16 = 0
    /// Die Huelle, die den Scan startet und den Stand liefert.
    weak var host: IOSBridgeHost?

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
                // Der Bestand der PWA liegt in ihrem eigenen IndexedDB.
                settle(id: call.id, result: NSNull(), error: nil)
            case "receipt.status":
                settle(id: call.id, result: host?.bridgeTransferStatus() ?? [:], error: nil)
            case "receipt.scan":
                guard let host else {
                    settle(id: call.id, result: nil, error: .unavailable)
                    return
                }
                // Die Antwort kommt spaeter: erst fotografiert der Nutzer.
                host.bridgeStartScan(callId: call.id)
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

    /// Die Antwort auf einen Aufruf. Die Huelle ruft sie auch von aussen,
    /// wenn der Scan erst spaeter fertig ist.
    func settle(id: String, result: Any?, error: NativeError?) {
        guard let webView else { return }
        let errorValue: Any = error.map { ["code": $0.code, "message": $0.message] } ?? NSNull()
        webView.callAsyncJavaScript("window.cashCountNative.__settle(id, result, error)",
                                    arguments: ["id": id, "result": result ?? NSNull(), "error": errorValue],
                                    in: nil, in: .page) { _ in }
    }
}
