import Foundation
import Security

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

    private static let pinService = "de.sws.cashcount.budget.pin"
    private static let pinAccount = "mac-pairing"
    private static let alterSchluessel = "cashcount.transfer.pin"

    private static func pinQuery() -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: pinService,
         kSecAttrAccount as String: pinAccount]
    }

    private static func pinAusKeychain() -> String? {
        var query = pinQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data, let text = String(data: data, encoding: .utf8) else { return nil }
        return ReceiptTransferPairing.normalizePin(text)
    }

    /// Legt den PIN in die Keychain (nur dieses Gerät). Gibt zurück, ob es gelang.
    private static func pinInKeychainSchreiben(_ pin: String) -> Bool {
        SecItemDelete(pinQuery() as CFDictionary)
        var attributes = pinQuery()
        attributes[kSecValueData as String] = Data(pin.utf8)
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        return SecItemAdd(attributes as CFDictionary, nil) == errSecSuccess
    }

    /// Der PIN — einmal erzeugt und dann in der Keychain gemerkt. Ein früher in den
    /// UserDefaults abgelegter PIN wird einmalig übernommen (gleicher Wert, die
    /// bestehende Kopplung bleibt gültig) und erst nach erfolgreichem Schreiben dort
    /// entfernt. Scheitert die Keychain, bleibt der alte Eintrag stehen.
    private static func gespeicherterPin() -> String {
        if let vorhanden = pinAusKeychain() {
            UserDefaults.standard.removeObject(forKey: alterSchluessel)
            return vorhanden
        }
        if let alt = UserDefaults.standard.string(forKey: alterSchluessel),
           let normal = ReceiptTransferPairing.normalizePin(alt) {
            if pinInKeychainSchreiben(normal) { UserDefaults.standard.removeObject(forKey: alterSchluessel) }
            return normal
        }
        let neu = ReceiptTransferPairing.makePin()
        if !pinInKeychainSchreiben(neu) {
            // Ohne Keychain bleibt der PIN über Starts stabil, indem er wie bisher gemerkt wird.
            UserDefaults.standard.set(neu, forKey: alterSchluessel)
        }
        return neu
    }
}
