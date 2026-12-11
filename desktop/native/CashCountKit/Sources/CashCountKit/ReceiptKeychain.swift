import Foundation
import Security

/// Der API-Key liegt ausschliesslich in der Keychain: `ThisDeviceOnly`, damit er
/// das Geraet nicht verlaesst. Er wird nie in die Daten geschrieben, nie im
/// WebView angezeigt und nie uebertragen.
public struct ReceiptKeychain {
    /// Der Keychain-Eintrag des Claude-Keys.
    public static let service = "de.sws.cashcount.anthropic"
    public static let account = "api-key"

    private let service: String
    private let account: String

    public init(service: String = ReceiptKeychain.service, account: String = ReceiptKeychain.account) {
        self.service = service
        self.account = account
    }

    private func baseQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    /// Liest den Key. `nil` bedeutet: es ist keiner hinterlegt - das ist kein Fehler.
    public func readAPIKey() throws -> String? {
        var query = baseQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        switch status {
        case errSecSuccess:
            guard let data = item as? Data else { return nil }
            return String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
        case errSecItemNotFound:
            return nil
        default:
            throw ReceiptKeychainError.status(status)
        }
    }

    /// Legt den Key ab (ersetzt einen vorhandenen).
    public func writeAPIKey(_ key: String) throws {
        let clean = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { throw ReceiptKeychainError.empty }
        try deleteAPIKey()
        var attributes = baseQuery()
        attributes[kSecValueData as String] = Data(clean.utf8)
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(attributes as CFDictionary, nil)
        guard status == errSecSuccess else { throw ReceiptKeychainError.status(status) }
    }

    /// Entfernt den Key. Ein fehlender Key ist kein Fehler.
    public func deleteAPIKey() throws {
        let status = SecItemDelete(baseQuery() as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw ReceiptKeychainError.status(status)
        }
    }
}

public enum ReceiptKeychainError: Error, LocalizedError {
    case empty
    case status(OSStatus)

    public var errorDescription: String? {
        switch self {
        case .empty:
            return "Der API-Key darf nicht leer sein."
        case .status(let code):
            return "Die Keychain verweigert den Zugriff (Code \(code))."
        }
    }
}
