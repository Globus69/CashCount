import CryptoKit
import XCTest
@testable import CashCountKit

/// Die Verschlüsselung und die Rahmen der lokalen Übertragung.
///
/// Beide Seiten leiten aus dem Schlüsselaustausch denselben Sitzungsschlüssel
/// ab — ohne einen Schlüssel im Programm. Danach ist jeder Rahmen mit
/// ChaCha20-Poly1305 verschlüsselt und gegen Veränderung geschützt.
final class ReceiptTransferCipherTests: XCTestCase {

    func testVerschluesselterRahmenKommtUnveraendertAn() throws {
        let key = ReceiptTransferCipher.sessionKey(sharedSecret: Self.paar().gemeinsam)
        let inhalt = Data("der Inhalt eines Belegs".utf8)
        let verschluesselt = try key.seal(inhalt)
        XCTAssertNotEqual(verschluesselt, inhalt, "Der Inhalt darf nicht im Klartext gehen.")
        XCTAssertEqual(try key.open(verschluesselt), inhalt)
    }

    func testBeideSeitenLeitenDenselbenSchluesselAb() throws {
        let erstes = ReceiptTransferCipher.KeyPair()
        let zweites = ReceiptTransferCipher.KeyPair()
        // Jede Seite rechnet das gemeinsame Geheimnis selbst aus.
        let gemeinsamA = erstes.sharedSecret(withOtherPublicKey: zweites.publicKeyData)!
        let gemeinsamB = zweites.sharedSecret(withOtherPublicKey: erstes.publicKeyData)!

        let schluesselA = ReceiptTransferCipher.sessionKey(sharedSecret: gemeinsamA)
        let schluesselB = ReceiptTransferCipher.sessionKey(sharedSecret: gemeinsamB)
        let verschluesselt = try schluesselA.seal(Data([0x01, 0x02, 0x03]))

        XCTAssertEqual(try schluesselB.open(verschluesselt), Data([0x01, 0x02, 0x03]),
                       "Beide Seiten müssen denselben Schlüssel haben.")
    }

    func testFremderSchluesselKommtNichtDurch() throws {
        let eigener = ReceiptTransferCipher.sessionKey(sharedSecret: Self.paar().gemeinsam)
        let fremd = ReceiptTransferCipher.sessionKey(sharedSecret: Self.paar().gemeinsam)
        let verschluesselt = try eigener.seal(Data("geheim".utf8))
        XCTAssertThrowsError(try fremd.open(verschluesselt))
    }

    func testVeraenderterRahmenWirdAbgewiesen() throws {
        let key = ReceiptTransferCipher.sessionKey(sharedSecret: Self.paar().gemeinsam)
        var verschluesselt = try key.seal(Data("Beleg".utf8))
        verschluesselt[verschluesselt.startIndex] ^= 0xFF
        XCTAssertThrowsError(try key.open(verschluesselt),
                             "Ein veränderter Rahmen darf nicht durchgehen.")
    }

    func testBelegBleibtNachDerVerschluesselungLesbar() throws {
        let key = ReceiptTransferCipher.sessionKey(sharedSecret: Self.paar().gemeinsam)
        // Der Zeitstempel geht in Sekunden: ISO-8601 kennt keine Bruchsekunden.
        let payload = ReceiptTransferPayload(name: "beleg-abcd1234.jpg",
                                             capturedAt: Date(timeIntervalSince1970: 1_700_000_000),
                                             image: Data(repeating: 0x7A, count: 40_000))
        let rahmen = try key.seal(payload.encoded())
        let offen = try key.open(rahmen)
        let wieder = try ReceiptTransferPayload.decode(offen)
        XCTAssertEqual(wieder, payload)
    }

    func testRahmenKommenUeberDieNetzgrenzeHinwegAn() {
        var framing = ReceiptTransferFraming()
        let nutzlast = Data(repeating: 0x41, count: 300)
        let strom = ReceiptTransferFraming.frame(nutzlast)
        var rahmen: [Data] = []
        for byte in strom {
            rahmen += framing.append(Data([byte]))
        }
        XCTAssertEqual(rahmen, [nutzlast], "Ein Rahmen muss auch zerstückelt ankommen.")
    }

    func testMehrereRahmenBleibenGetrennt() {
        var framing = ReceiptTransferFraming()
        let strom = ReceiptTransferFraming.frame(Data([0x01, 0x02]))
            + ReceiptTransferFraming.frame(Data([0x03]))
        let rahmen = framing.append(strom)
        XCTAssertEqual(rahmen, [Data([0x01, 0x02]), Data([0x03])])
    }

    func testMehrereRahmenUeberDieGrenze() {
        var framing = ReceiptTransferFraming()
        let strom = ReceiptTransferFraming.frame(Data([0x01, 0x02]))
            + ReceiptTransferFraming.frame(Data([0x03]))
        var rahmen: [Data] = []
        for byte in strom {
            rahmen += framing.append(Data([byte]))
        }
        XCTAssertEqual(rahmen, [Data([0x01, 0x02]), Data([0x03])])
    }

    func testKaputterStromWirdVerworfen() {
        var framing = ReceiptTransferFraming()
        // Eine Länge, die es nicht geben kann.
        let rahmen = framing.append(Data([0xFF, 0xFF, 0xFF, 0xFF, 0x01]))
        XCTAssertTrue(rahmen.isEmpty)
        XCTAssertTrue(framing.buffer.isEmpty, "Der Puffer muss geleert sein.")
    }

    /// Zwei Seiten, die sich geeinigt haben — mit dem gemeinsamen Geheimnis.
    private static func paar() -> (gemeinsam: CryptoKit.SharedSecret, eigener: ReceiptTransferCipher.KeyPair) {
        let erstes = ReceiptTransferCipher.KeyPair()
        let zweites = ReceiptTransferCipher.KeyPair()
        let gemeinsam = erstes.sharedSecret(withOtherPublicKey: zweites.publicKeyData)!
        return (gemeinsam, erstes)
    }
}
