import Foundation

/// Der Empfänger: nimmt Belege vom iPhone an, legt sie ab und bestätigt sie.
///
/// Die Ablage ist die des Mac (lokal, im Ordner `receipts/`). Erst danach
/// bestätigt der Empfänger den Beleg — das iPhone löscht seine Kopie erst dann.
public final class ReceiptTransferReceiver {
    private let client: ReceiptTransferClient
    private let store: (Data, String) throws -> Void

    /// Wird aufgerufen, wenn sich der Zustand der Verbindung aendert.
    public var onStateChange: ((ReceiptTransferState) -> Void)?
    /// Wird aufgerufen, wenn ein Beleg angenommen wurde (Dateiname).
    public var onReceipt: ((String) -> Void)?
    /// Wird aufgerufen, wenn ein Beleg nicht angenommen werden konnte.
    public var onError: ((String) -> Void)?

    public init(client: ReceiptTransferClient, store: @escaping (Data, String) throws -> Void) {
        self.client = client
        self.store = store
    }

    /// Startet die Anmeldung: der Mac macht sich für das iPhone sichtbar.
    public func start() {
        client.onStateChange = { [weak self] state in
            self?.onStateChange?(state)
        }
        client.onMessage = { [weak self] message in
            guard let self else { return }
            guard case .receipt(let payload) = message else { return }
            do {
                try self.store(payload.image, payload.name)
                try? self.client.send(.acknowledged(id: payload.id))
                self.onReceipt?(payload.name)
            } catch {
                self.onError?(error.localizedDescription)
            }
        }
        client.start()
    }
}
