import Foundation

/// Der Empfänger auf dem Mac: nimmt Belege vom iPhone an.
///
/// Der Mac meldet sich im lokalen Netz an (Bonjour) und nimmt ein iPhone an.
/// Die Belege werden lokal abgelegt und wie ein Bild aus der Zwischenablage
/// ausgewertet — der Weg zum Prüfbildschirm ist derselbe.
final class MacReceiptTransfer {
    private let client: NetworkReceiptTransfer
    private let receiver: ReceiptTransferReceiver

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
        client = NetworkReceiptTransfer(role: .receiver, peerName: "CashCount auf \(rechner)")
        receiver = ReceiptTransferReceiver(client: client, store: onImage)
    }

    func start() {
        receiver.onReceipt = { [weak self] name in self?.onReceipt?(name) }
        receiver.onError = { [weak self] message in self?.onError?(message) }
        receiver.onStateChange = { [weak self] state in self?.onStateChange?(state) }
        receiver.start()
    }
}
