import CashCountKit
import Foundation
import UIKit

/// Die Übertragung auf dem iPhone.
///
/// Der Sender sucht den Mac im lokalen Netz und schickt die wartenden Belege,
/// sobald er sich gemeldet hat. Ein Beleg wird erst gelöscht, wenn der Mac
/// bestätigt hat, dass er ihn angenommen hat.
///
/// Zwei Wege zum Mac: die Suche im Netz (automatisch) und der Code, den der
/// Mac im Bereich „Belege“ anzeigt. Mit dem Code wird der Mac direkt
/// verbunden — ohne Suche. Der Code bleibt gemerkt, damit nach dem Start
/// nichts mehr einzutippen ist.
final class TransferController {
    /// Der Fehler beim Eingeben des Codes.
    enum Fehler: LocalizedError {
        case ungueltigerCode

        var errorDescription: String? {
            switch self {
            case .ungueltigerCode:
                return "Der Code gehört nicht zu einem Mac (er sieht so aus: CC-192.168.1.24-54321-A7B2C3)."
            }
        }
    }

    /// Der Schluessel, unter dem der Code gemerkt wird.
    private static let codeSchluessel = "cashcount.transfer.code"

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

    /// Der gemerkte Code — leer, wenn der Mac im Netz gesucht wird.
    var code: String {
        UserDefaults.standard.string(forKey: Self.codeSchluessel) ?? ""
    }

    /// Trägt den Code ein und verbindet neu. Der Code bleibt gemerkt.
    func setCode(_ eingabe: String) throws {
        guard let target = ReceiptTransferPairing.parse(eingabe) else {
            throw Fehler.ungueltigerCode
        }
        UserDefaults.standard.set(target.code, forKey: Self.codeSchluessel)
        start()
    }

    /// Vergisst den Code — der Mac wird wieder im Netz gesucht.
    func clearCode() {
        UserDefaults.standard.removeObject(forKey: Self.codeSchluessel)
        start()
    }

    func start() {
        client?.stop()
        sender = nil

        let gemerkterCode = code
        let target = gemerkterCode.isEmpty ? nil : ReceiptTransferPairing.parse(gemerkterCode)
        let client = NetworkReceiptTransfer(role: .sender,
                                            peerName: UIDevice.current.name,
                                            secret: target?.secret ?? "")
        // Das Ziel wird vor dem Start gesetzt: der Transport verbindet dann
        // direkt, statt den Mac zu suchen.
        if let target { client.setTarget(target) }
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
