import Foundation

/// Die Kopplung von iPhone und Mac über einen Code.
///
/// Der Mac zeigt einen Code, das iPhone trägt ihn ein. Damit verbunden wird der
/// Mac direkt über seine Adresse — ohne Suche im Netz. Das ist der Weg, wenn
/// Bonjour im Netz nicht kommt (getrennte Netze, gesperrte Multicasts).
///
/// Der Code bringt drei Dinge mit: die Adresse des Mac, den Port und ein
/// Kennwort. Das Kennwort ist das zweite Paar der Sitzung: der Mac nimmt einen
/// Beleg nur an, wenn beide Seiten dasselbe Kennwort kennen.
public enum ReceiptTransferPairing {
    /// Die Zeichen des Kennworts. Ohne 0/O, 1/I/L und U — beim Abtippen werden
    /// die Zeichen zu oft verwechselt.
    static let alphabet = Array("ABCDEFGHJKMNPQRSTVWXYZ23456789")
    /// Die Länge des Kennworts.
    public static let secretLength = 6
    /// Der Port, auf dem der Mac hört. Fest, damit der Code gültig bleibt.
    public static let port: UInt16 = 54321

    /// Ein neues Kennwort.
    public static func makeSecret() -> String {
        String((0..<secretLength).map { _ in alphabet.randomElement() ?? "A" })
    }

    /// Liest einen Code — siehe `Target.parse`.
    public static func parse(_ input: String) -> Target? {
        Target.parse(input)
    }

    /// Das Ziel: Adresse, Port und Kennwort.
    public struct Target: Equatable {
        /// Die Adresse des Mac im Netz (IPv4).
        public let host: String
        /// Der Port, auf dem der Mac hört.
        public let port: UInt16
        /// Das Kennwort — ohne es kommt keine Sitzung zustande.
        public let secret: String

        public init(host: String, port: UInt16, secret: String) {
            self.host = host
            self.port = port
            self.secret = secret
        }

        /// Der Code zum Abtippen: `CC-<Adresse>-<Port>-<Kennwort>`.
        public var code: String {
            "CC-\(host)-\(port)-\(secret)"
        }

        /// Liest einen Code. Gross- und Kleinschreibung sind egal, Leerzeichen
        /// am Ende werden ignoriert.
        public static func parse(_ input: String) -> Target? {
            let bereinigt = input.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            let teile = bereinigt.split(separator: "-", omittingEmptySubsequences: false).map(String.init)
            guard teile.count == 4, teile[0] == "CC" else { return nil }
            guard isIPv4(teile[1]) else { return nil }
            guard let port = UInt16(teile[2]), port > 0 else { return nil }
            guard teile[3].count == secretLength, teile[3].allSatisfy({ alphabet.contains($0) }) else { return nil }
            return Target(host: teile[1], port: port, secret: teile[3])
        }

        /// Prüft, ob der Text eine IPv4-Adresse ist.
        static func isIPv4(_ text: String) -> Bool {
            let teile = text.split(separator: ".", omittingEmptySubsequences: false)
            guard teile.count == 4 else { return false }
            return teile.allSatisfy { teil in
                guard !teil.isEmpty, teil.count <= 3, teil.allSatisfy({ $0.isNumber }) else { return false }
                guard let wert = Int(teil) else { return false }
                return wert >= 0 && wert <= 255
            }
        }
    }
}
