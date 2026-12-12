import Foundation

/// Die Kopplung von iPhone und Mac über einen PIN.
///
/// Der Mac zeigt einen sechsstelligen PIN, das iPhone trägt ihn ein — einmal.
/// Der PIN ist das zweite Paar der Sitzung: er wandert in die Ableitung des
/// Sitzungsschlüssels. Zwei Seiten mit unterschiedlichem PIN kommen auf
/// verschiedene Schlüssel, die erste Nachricht scheitert — es entsteht keine
/// Sitzung. Der Mac nimmt also nur Belege von einem Gerät an, das den PIN kennt.
///
/// Der Mac meldet sich im Netz (Bonjour), das iPhone sucht ihn und verbindet
/// sich. Nach der ersten Eingabe bleibt der PIN gemerkt.
public enum ReceiptTransferPairing {
    /// Die Länge des PIN.
    public static let pinLength = 6
    /// Der Port, auf dem der Mac hört. Fest, damit er sich nicht ändert.
    public static let port: UInt16 = 54321

    /// Ein neuer PIN: sechs Ziffern.
    public static func makePin() -> String {
        String(format: "%06d", Int.random(in: 0...999_999))
    }

    /// Prüft einen eingegebenen PIN und bringt ihn in die Normalform.
    /// Leerzeichen und Bindestriche sind erlaubt (der Nutzer tippt den PIN
    /// vielleicht als „471 823“). Genau sechs Ziffern müssen es sein.
    public static func normalizePin(_ input: String) -> String? {
        let ziffern = input.filter { $0.isNumber }
        guard ziffern.count == pinLength else { return nil }
        return ziffern
    }
}
