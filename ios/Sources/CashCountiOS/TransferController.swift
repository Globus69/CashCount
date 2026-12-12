import CashCountKit
import Foundation
import UIKit

/// Die Übertragung auf dem iPhone.
///
/// Der Sender sucht den Mac im lokalen Netz (Bonjour) und schickt die wartenden
/// Belege, sobald er sich gemeldet hat. Ein Beleg wird erst gelöscht, wenn der
/// Mac bestätigt hat, dass er ihn angenommen hat.
final class TransferController {
    private let client: NetworkReceiptTransfer
    private let sender: ReceiptTransferSender
    private let pending: PendingReceipts

    /// Der Zustand der Verbindung (fuer die Leiste).
    var onStateChange: ((ReceiptTransferState) -> Void)?
    /// Eine Meldung zum Vorgang (fuer die Leiste).
    var onProgress: ((String) -> Void)?
    /// Wird aufgerufen, wenn sich die Zahl der wartenden Belege aendert.
    var onPendingChange: ((Int) -> Void)?

    init(pending: PendingReceipts) {
        self.pending = pending
        let client = NetworkReceiptTransfer(role: .sender, peerName: UIDevice.current.name)
        self.client = client
        sender = ReceiptTransferSender(client: client,
                                        loadPending: { [pending] in
                                            pending.pendingFiles().map {
                                                ReceiptTransferSender.PendingFile(name: $0.name, data: $0.data)
                                            }
                                        },
                                        removePending: { [pending] name in try? pending.remove(named: name) })
    }

    func start() {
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
        sender.sendAll()
    }

    func pendingCount() -> Int { pending.count }
}
