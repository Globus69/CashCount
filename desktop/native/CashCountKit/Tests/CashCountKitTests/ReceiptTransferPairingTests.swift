import CryptoKit
import XCTest
@testable import CashCountKit

/// Die Kopplung von iPhone und Mac über den Code.
///
/// Der Code nennt Adresse, Port und Kennwort. Das Kennwort ist das zweite
/// Paar der Sitzung: ohne dasselbe Kennwort kommt keine Sitzung zustande.
final class ReceiptTransferPairingTests: XCTestCase {

    func testCodeLaesstSichLesen() throws {
        let ziel = ReceiptTransferPairing.Target(host: "192.168.1.24", port: 54321, secret: "A7B2C3")
        let gelesen = try XCTUnwrap(ReceiptTransferPairing.parse(ziel.code))
        XCTAssertEqual(gelesen, ziel)
        XCTAssertEqual(gelesen.code, "CC-192.168.1.24-54321-A7B2C3")
    }

    func testKleinschreibungUndLeerzeichenSindEgal() throws {
        let gelesen = try XCTUnwrap(ReceiptTransferPairing.parse("  cc-192.168.1.24-54321-a7b2c3  "))
        XCTAssertEqual(gelesen.secret, "A7B2C3")
        XCTAssertEqual(gelesen.host, "192.168.1.24")
    }

    func testKaputterCodeWirdAbgewiesen() {
        XCTAssertNil(ReceiptTransferPairing.parse(""))
        XCTAssertNil(ReceiptTransferPairing.parse("nonsense"))
        XCTAssertNil(ReceiptTransferPairing.parse("CC-192.168.1.24-54321"))
        XCTAssertNil(ReceiptTransferPairing.parse("XX-192.168.1.24-54321-A7B2C3"))
        XCTAssertNil(ReceiptTransferPairing.parse("CC-192.168.1.400-54321-A7B2C3"), "keine gueltige Adresse")
        XCTAssertNil(ReceiptTransferPairing.parse("CC-192.168.1.24-0-A7B2C3"), "kein gueltiger Port")
        XCTAssertNil(ReceiptTransferPairing.parse("CC-192.168.1.24-54321-A7B2"), "Kennwort zu kurz")
        XCTAssertNil(ReceiptTransferPairing.parse("CC-192.168.1.24-54321-A7B2C0"), "Kennwort mit verwechselbaren Zeichen")
    }

    func testKennwortOhneVerwechselbareZeichen() {
        for _ in 0..<50 {
            let kennwort = ReceiptTransferPairing.makeSecret()
            XCTAssertEqual(kennwort.count, ReceiptTransferPairing.secretLength)
            XCTAssertFalse(kennwort.contains("O"), "O ist zu leicht mit 0 zu verwechseln.")
            XCTAssertFalse(kennwort.contains("I"), "I ist zu leicht mit 1 zu verwechseln.")
            XCTAssertFalse(kennwort.contains("L"), "L ist zu leicht mit 1 zu verwechseln.")
            XCTAssertFalse(kennwort.contains("U"), "U ist zu leicht mit V zu verwechseln.")
        }
    }

    func testGleichesKennwortGibtDenselbenSchluessel() throws {
        let geheimnis = try XCTUnwrap(Self.geheimnis())
        let a = ReceiptTransferCipher.sessionKey(sharedSecret: geheimnis, secret: "A7B2C3")
        let b = ReceiptTransferCipher.sessionKey(sharedSecret: geheimnis, secret: "A7B2C3")
        let verschluesselt = try a.seal(Data("beleg".utf8))
        XCTAssertEqual(try b.open(verschluesselt), Data("beleg".utf8))
    }

    func testFalschesKennwortKommtNichtDurch() throws {
        let geheimnis = try XCTUnwrap(Self.geheimnis())
        let richtig = ReceiptTransferCipher.sessionKey(sharedSecret: geheimnis, secret: "A7B2C3")
        let falsch = ReceiptTransferCipher.sessionKey(sharedSecret: geheimnis, secret: "X9Y8Z7")
        let verschluesselt = try richtig.seal(Data("beleg".utf8))
        XCTAssertThrowsError(try falsch.open(verschluesselt),
                             "Ein falsches Kennwort darf keine Sitzung aufbauen.")
    }

    /// Ein gemeinsames Geheimnis — wie nach dem Schlüsselaustausch.
    private static func geheimnis() -> SharedSecret? {
        let a = ReceiptTransferCipher.KeyPair()
        let b = ReceiptTransferCipher.KeyPair()
        return a.sharedSecret(withOtherPublicKey: b.publicKeyData)
    }
}
