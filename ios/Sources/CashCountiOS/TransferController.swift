import CashCountKit
import Foundation
import UIKit

/// Die Übertragung auf dem iPhone.
///
/// Der Sender sucht den Mac im lokalen Netz und schickt die wartenden Belege,
/// sobald er sich gemeldet hat. Ein Beleg wird erst gelöscht, wenn der Mac
/// bestätigt hat, dass er ihn angenommen hat.
///
/// Die Kopplung läuft über einen PIN: sechs Ziffern, die der Mac im Bereich
/// „Belege“ anzeigt. Der PIN wird einmal eingetragen und bleibt gemerkt —
/// danach verbindet sich das iPhone von selbst, ohne dass noch etwas zu tun
/// ist. Ohne PIN geht nichts raus: der Mac nimmt nur Belege von einem Gerät
/// an, das den PIN kennt.
final class TransferController {
    /// Der Fehler beim Eintragen des PIN.
    enum Fehler: LocalizedError {
        case ungueltigerPin

        var errorDescription: String? {
            switch self {
            case .ungueltigerPin:
                return "Der PIN hat sechs Ziffern (der Mac zeigt ihn im Bereich „Belege“)."
            }
        }
    }

    /// Der Schluessel, unter dem der PIN gemerkt wird.
    private static let pinSchluessel = "cashcount.transfer.pin"

    private var client: NetworkReceiptTransfer?
    private var sender: ReceiptTransferSender?
    private let pending: PendingReceipts

    /// Der Zustand der Verbindung (fuer die Leiste).
    var onStateChange: ((ReceiptTransferState) -> Void)?
    /// Eine Meldung zum Vorgang (fuer die Leiste).
    var onProgress: ((String) -> Void)?
    /// Wird aufgerufen, wenn sich die Zahl der wartenden Belege aendert.
    var onPendingChange: ((Int) -> Void)?

    init(pending: PendingReceipts) {
        self.pending = pending
    }

    /// Der gemerkte PIN — leer, wenn noch keiner eingetragen ist.
    var pin: String {
        UserDefaults.standard.string(forKey: Self.pinSchluessel) ?? ""
    }

    /// Trägt den PIN ein und verbindet. Der PIN bleibt gemerkt.
    func setPin(_ eingabe: String) throws {
        guard let pin = ReceiptTransferPairing.normalizePin(eingabe) else {
            throw Fehler.ungueltigerPin
        }
        UserDefaults.standard.set(pin, forKey: Self.pinSchluessel)
        start()
    }

    /// Startet die Übertragung — mit dem gemerkten PIN. Ohne PIN läuft nichts.
    func start() {
        client?.stop()
        sender = nil

        let gemerkterPin = pin
        guard let pin = ReceiptTransferPairing.normalizePin(gemerkterPin) else {
            onStateChange?(.idle)
            return
        }

        let client = NetworkReceiptTransfer(role: .sender,
                                            peerName: UIDevice.current.name,
                                            secret: pin)
        self.client = client

        let sender = ReceiptTransferSender(client: client,
                                            loadPending: { [pending] in
                                                pending.pendingFiles().map {
                                                    ReceiptTransferSender.PendingFile(name: $0.name, data: $0.data)
                                                }
                                            },
                                            removePending: { [pending] name in try? pending.remove(named: name) })
        self.sender = sender

        sender.onStateChange = { [weak self] state in
            self?.onStateChange?(state)
            self?.onPendingChange?(self?.pending.count ?? 0)
        }
        sender.onProgress = { [weak self] message in
            self?.onProgress?(message)
            self?.onPendingChange?(self?.pending.count ?? 0)
        }
        sender.start()
    }

    /// Sendet alle wartenden Belege von Hand (der Auslöser in der Leiste).
    func sendAll() {
        sender?.sendAll()
    }

    func pendingCount() -> Int { pending.count }
}
