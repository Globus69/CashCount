import Foundation

/// Der Empfänger auf dem Mac: nimmt Belege vom iPhone an.
///
/// Der Mac meldet sich im lokalen Netz an (Bonjour) und nimmt ein iPhone an.
/// Die Belege werden lokal abgelegt und wie ein Bild aus der Zwischenablage
/// ausgewertet — der Weg zum Prüfbildschirm ist derselbe.
///
/// Der PIN: sechs Ziffern, die der Mac im Bereich „Belege“ anzeigt. Das
/// iPhone trägt ihn einmal ein und merkt sich — danach verbindet es sich von
/// selbst. Mit dem PIN wandert der Mac in die Ableitung des Sitzungsschlüssels:
/// ohne den richtigen PIN entsteht keine Sitzung.
final class MacReceiptTransfer {
    private let client: NetworkReceiptTransfer
    private let receiver: ReceiptTransferReceiver
    /// Der PIN der Kopplung. Er bleibt über Starts hinweg gleich, damit ein
    /// einmal eingetragener PIN gültig bleibt.
    private let pin: String

    /// Wird aufgerufen, wenn ein Beleg angenommen wurde (der Name auf dem iPhone).
    var onReceipt: ((String) -> Void)?
    /// Wird aufgerufen, wenn ein Beleg nicht angenommen werden konnte.
    var onError: ((String) -> Void)?
    /// Wird aufgerufen, wenn sich der Zustand der Verbindung ändert.
    var onStateChange: ((ReceiptTransferState) -> Void)?

    /// Der Beleg wird übergeben, sobald er angekommen ist; der Rückgabewert
    /// entscheidet, ob er bestätigt wird.
    init(onImage: @escaping (Data, String) throws -> Void) {
        let rechner = Host.current().localizedName ?? "Mac"
        pin = MacReceiptTransfer.gespeicherterPin()
        client = NetworkReceiptTransfer(role: .receiver,
                                        peerName: "CashCount auf \(rechner)",
                                        secret: pin,
                                        port: ReceiptTransferPairing.port)
        receiver = ReceiptTransferReceiver(client: client, store: onImage)
    }

    /// Die Angaben für die Oberfläche: der PIN, den das iPhone einträgt.
    var pairingInfo: [String: Any] {
        ["pin": pin]
    }

    func start() {
        receiver.onReceipt = { [weak self] name in self?.onReceipt?(name) }
        receiver.onError = { [weak self] message in self?.onError?(message) }
        receiver.onStateChange = { [weak self] state in self?.onStateChange?(state) }
        receiver.start()
    }

    /// Der PIN — einmal erzeugt und dann gemerkt.
    private static func gespeicherterPin() -> String {
        let schluessel = "cashcount.transfer.pin"
        if let vorhanden = UserDefaults.standard.string(forKey: schluessel),
           let normal = ReceiptTransferPairing.normalizePin(vorhanden) {
            return normal
        }
        let neu = ReceiptTransferPairing.makePin()
        UserDefaults.standard.set(neu, forKey: schluessel)
        return neu
    }
}
