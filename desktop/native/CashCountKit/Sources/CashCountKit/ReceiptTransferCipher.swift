import CryptoKit
import Foundation

/// Die Verschlüsselung der lokalen Übertragung.
///
/// Der Beleg (das Bild) soll im WLAN nicht mitlesbar sein. Deshalb wird die
/// Sitzung mit einem Schlüsselaustausch eröffnet: beide Seiten erzeugen ein
/// vorläufiges Schlüsselpaar (X25519) und tauschen die öffentlichen Schlüssel
/// aus. Daraus leiten sie denselben Sitzungsschlüssel ab (HKDF) und
/// verschlüsseln danach jeden Rahmen mit ChaCha20-Poly1305.
///
/// Es gibt keinen festen Schlüssel im Programm — wer den Byte-Strom im WLAN
/// mitliest, kommt ohne die beiden Geräte nicht an den Inhalt.
public enum ReceiptTransferCipher {
    /// Die Länge des ausgetauschten öffentlichen Schlüssels in Byte (X25519).
    public static let publicKeyLength = 32

    /// Das vorläufige Schlüsselpaar einer Sitzung.
    public struct KeyPair {
        /// Der geheime Schlüssel — er bleibt auf dem Gerät.
        public let privateKey: Curve25519.KeyAgreement.PrivateKey

        public init() {
            privateKey = Curve25519.KeyAgreement.PrivateKey()
        }

        /// Der öffentliche Schlüssel, der an die Gegenseite geht.
        public var publicKeyData: Data {
            privateKey.publicKey.rawRepresentation
        }

        /// Das gemeinsame Geheimnis aus dem Schlüssel der Gegenseite.
        public func sharedSecret(withOtherPublicKey data: Data) -> SharedSecret? {
            guard let other = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: data) else { return nil }
            return try? privateKey.sharedSecretFromKeyAgreement(with: other)
        }
    }

    /// Der Sitzungsschlüssel: er verschlüsselt und entschlüsselt die Rahmen.
    public struct SessionKey {
        private let key: SymmetricKey

        init(_ key: SymmetricKey) {
            self.key = key
        }

        /// Verschlüsselt einen Rahmen.
        public func seal(_ data: Data) throws -> Data {
            try ChaChaPoly.seal(data, using: key).combined
        }

        /// Entschlüsselt einen Rahmen. Ein veränderter Rahmen wird abgewiesen.
        public func open(_ data: Data) throws -> Data {
            let box = try ChaChaPoly.SealedBox(combined: data)
            return try ChaChaPoly.open(box, using: key)
        }
    }

    /// Die Domäne der Ableitung — sie trennt die Sitzungsschlüssel von
    /// anderen Verwendungen desselben Geheimnisses.
    private static let salt = Data("cashcount-receipts".utf8)

    /// Leitet aus dem gemeinsamen Geheimnis den Sitzungsschlüssel ab.
    ///
    /// Das Kennwort wandert in die Ableitung hinein: zwei Seiten mit
    /// unterschiedlichem Kennwort kommen nicht auf denselben Schlüssel — die
    /// Sitzung scheitert dann an der ersten Nachricht.
    public static func sessionKey(sharedSecret: SharedSecret, secret: String = "") -> SessionKey {
        var salt = Data("cashcount-receipts".utf8)
        salt.append(Data(secret.utf8))
        let key = sharedSecret.hkdfDerivedSymmetricKey(using: SHA256.self,
                                                       salt: salt,
                                                       sharedInfo: Data(),
                                                       outputByteCount: 32)
        return SessionKey(key)
    }
}
