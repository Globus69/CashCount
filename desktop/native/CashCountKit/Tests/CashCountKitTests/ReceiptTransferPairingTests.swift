import CryptoKit
import XCTest
@testable import CashCountKit

/// Die Kopplung von iPhone und Mac über den PIN.
///
/// Der PIN hat sechs Ziffern. Er ist das zweite Paar der Sitzung: er wandert
/// in die Ableitung des Sitzungsschlüssels. Zwei Seiten mit unterschiedlichem
/// PIN kommen auf verschiedene Schlüssel, die erste Nachricht scheitert — es
/// entsteht keine Sitzung. Der Mac nimmt also nur Belege von einem Gerät an,
/// das den PIN kennt.
final class ReceiptTransferPairingTests: XCTestCase {

    func testPinHatSechsZiffern() {
        for _ in 0..<50 {
            let pin = ReceiptTransferPairing.makePin()
            XCTAssertEqual(pin.count, ReceiptTransferPairing.pinLength)
            XCTAssertTrue(pin.allSatisfy { $0.isNumber }, "Der PIN besteht nur aus Ziffern: \(pin)")
        }
    }

    func testPinLaesstSichNormalisieren() throws {
        XCTAssertEqual(ReceiptTransferPairing.normalizePin("471823"), "471823")
        XCTAssertEqual(ReceiptTransferPairing.normalizePin(" 471 823 "), "471823",
                       "Leerzeichen sind erlaubt — der Nutzer tippt den PIN in-groups.")
        XCTAssertEqual(ReceiptTransferPairing.normalizePin("471-823"), "471823",
                       "Bindestriche sind erlaubt.")
    }

    func testKaputterPinWirdAbgewiesen() {
        XCTAssertNil(ReceiptTransferPairing.normalizePin(""))
        XCTAssertNil(ReceiptTransferPairing.normalizePin("47182"), "zu kurz")
        XCTAssertNil(ReceiptTransferPairing.normalizePin("4718234"), "zu lang")
        XCTAssertNil(ReceiptTransferPairing.normalizePin("abcdef"), "keine Ziffern")
        XCTAssertNil(ReceiptTransferPairing.normalizePin("47 18 3"), "nur fünf Ziffern")
    }

    func testDerPortIstFest() {
        // Der Mac hört immer an derselben Stelle — der PIN bleibt gültig,
        // auch wenn die App neu startet.
        XCTAssertEqual(ReceiptTransferPairing.port, 54321)
    }

    func testGleichesPinGibtDenselbenSchluessel() throws {
        let geheimnis = try XCTUnwrap(Self.geheimnis())
        let a = ReceiptTransferCipher.sessionKey(sharedSecret: geheimnis, secret: "471823")
        let b = ReceiptTransferCipher.sessionKey(sharedSecret: geheimnis, secret: "471823")
        let verschluesselt = try a.seal(Data("beleg".utf8))
        XCTAssertEqual(try b.open(verschluesselt), Data("beleg".utf8))
    }

    func testFalscherPinKommtNichtDurch() throws {
        let geheimnis = try XCTUnwrap(Self.geheimnis())
        let richtig = ReceiptTransferCipher.sessionKey(sharedSecret: geheimnis, secret: "471823")
        let falsch = ReceiptTransferCipher.sessionKey(sharedSecret: geheimnis, secret: "471824")
        let verschluesselt = try richtig.seal(Data("beleg".utf8))
        XCTAssertThrowsError(try falsch.open(verschluesselt),
                             "Ein falscher PIN darf keine Sitzung aufbauen.")
    }

    /// Ein gemeinsames Geheimnis — wie nach dem Schlüsselaustausch.
    private static func geheimnis() -> SharedSecret? {
        let a = ReceiptTransferCipher.KeyPair()
        let b = ReceiptTransferCipher.KeyPair()
        return a.sharedSecret(withOtherPublicKey: b.publicKeyData)
    }
}
