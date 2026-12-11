import XCTest
@testable import CashCountKit

/// Der Keychain-Fehlerpfad. Der Key selbst wird nicht in den Bestand geschrieben.
final class ReceiptKeychainTests: XCTestCase {

    func testLeererKeyWirdAbgewiesen() {
        let keychain = ReceiptKeychain(service: "de.sws.cashcount.anthropic.test", account: "leer")
        XCTAssertThrowsError(try keychain.writeAPIKey("   ")) { error in
            guard let error = error as? ReceiptKeychainError else {
                return XCTFail("falscher Fehlertyp: \(error)")
            }
            XCTAssertEqual(error.errorDescription, "Der API-Key darf nicht leer sein.")
        }
    }

    func testFehlenderKeyIstKeinFehler() throws {
        let keychain = ReceiptKeychain(service: "de.sws.cashcount.anthropic.test", account: "fehlt")
        let key = try keychain.readAPIKey()
        XCTAssertNil(key)
    }

    func testLoeschenEinesFehlendenKeysIstKeinFehler() throws {
        let keychain = ReceiptKeychain(service: "de.sws.cashcount.anthropic.test", account: "fehlt")
        XCTAssertNoThrow(try keychain.deleteAPIKey())
    }

    func testDerKeyGehoertZumClaudeEintrag() {
        XCTAssertEqual(ReceiptKeychain.service, "de.sws.cashcount.anthropic")
        XCTAssertEqual(ReceiptKeychain.account, "api-key")
    }
}
