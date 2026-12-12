import CashCountKit
import Foundation
import Security
import UIKit

/// Der PIN liegt in der Keychain, nicht in den UserDefaults: die Defaults sind
/// unverschlüsselt und landen im Geräte-Backup.
private enum PinSpeicher {
    private static let dienst = "de.sws.cashcount.ios.pin"
    private static let konto = "mac-pin"

    private static var abfrage: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: dienst,
         kSecAttrAccount as String: konto]
    }

    static func lesen() -> String? {
        var suche = abfrage
        suche[kSecReturnData as String] = true
        suche[kSecMatchLimit as String] = kSecMatchLimitOne
        var treffer: CFTypeRef?
        guard SecItemCopyMatching(suche as CFDictionary, &treffer) == errSecSuccess,
              let daten = treffer as? Data else { return nil }
        return String(data: daten, encoding: .utf8)
    }

    /// Schreibt den PIN (ersetzt einen vorhandenen). Liefert, ob es geklappt hat.
    @discardableResult
    static func schreiben(_ pin: String) -> Bool {
        SecItemDelete(abfrage as CFDictionary)
        var neu = abfrage
        neu[kSecValueData as String] = Data(pin.utf8)
        neu[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(neu as CFDictionary, nil) == errSecSuccess
    }
}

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
        case speichernFehlgeschlagen

        var errorDescription: String? {
            switch self {
            case .ungueltigerPin:
                return "Der PIN hat sechs Ziffern (der Mac zeigt ihn im Bereich „Belege“)."
            case .speichernFehlgeschlagen:
                return "Der PIN konnte nicht sicher gespeichert werden."
            }
        }
    }

    /// Der alte Schluessel in den UserDefaults (nur noch fuer die Migration).
    private static let pinSchluessel = "cashcount.transfer.pin"

    private var client: NetworkReceiptTransfer?
    private var state: ReceiptTransferState = .idle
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
        migrierePin()
    }

    /// Einmalig: ein PIN aus den UserDefaults zieht in die Keychain um und wird
    /// dort entfernt. Nur wenn das Schreiben klappt, wird der alte Wert gelöscht.
    private func migrierePin() {
        let defaults = UserDefaults.standard
        guard let alt = defaults.string(forKey: Self.pinSchluessel) else { return }
        if PinSpeicher.lesen() != nil || PinSpeicher.schreiben(alt) {
            defaults.removeObject(forKey: Self.pinSchluessel)
        }
    }

    /// Der gemerkte PIN — leer, wenn noch keiner eingetragen ist.
    var pin: String {
        PinSpeicher.lesen() ?? ""
    }

    /// Trägt den PIN ein und verbindet. Der PIN bleibt gemerkt.
    func setPin(_ eingabe: String) throws {
        guard let pin = ReceiptTransferPairing.normalizePin(eingabe) else {
            throw Fehler.ungueltigerPin
        }
        guard PinSpeicher.schreiben(pin) else { throw Fehler.speichernFehlgeschlagen }
        start()
    }

    /// Startet die Übertragung — mit dem gemerkten PIN. Ohne PIN läuft nichts.
    func start() {
        client?.stop()
        sender = nil

        let gemerkterPin = pin
        guard let pin = ReceiptTransferPairing.normalizePin(gemerkterPin) else {
            state = .idle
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
            self?.state = state
            self?.onStateChange?(state)
            self?.onPendingChange?(self?.pending.count ?? 0)
        }
        sender.onProgress = { [weak self] message in
            self?.onProgress?(message)
            self?.onPendingChange?(self?.pending.count ?? 0)
        }
        sender.start()
    }

    /// Kommt die App in den Vordergrund, ist die Verbindung oft tot (das
    /// System hat im Hintergrund die Netzverbindung gekappt). Dann wird neu
    /// gesucht — mit gemerktem PIN, sonst passiert nichts.
    func reconnectIfNeeded() {
        guard ReceiptTransferPairing.normalizePin(pin) != nil, state != .connected else { return }
        start()
    }

    /// Sendet alle wartenden Belege von Hand (der Auslöser in der Leiste).
    func sendAll() {
        sender?.sendAll()
    }

    func pendingCount() -> Int { pending.count }
}
