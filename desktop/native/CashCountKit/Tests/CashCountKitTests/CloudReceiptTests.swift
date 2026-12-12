import XCTest
@testable import CashCountKit

/// Die Belege in der privaten Cloud (W5b).
///
/// Geprüft wird mit einer Attrappe: sie verhält sich wie die private
/// iCloud-Datenbank, braucht aber kein Konto. Die Regel des Weges steht im
/// Mittelpunkt: ein Beleg wird aus der Cloud **erst gelöscht, wenn die lokale
/// Ablage ihn angenommen hat**.
final class CloudReceiptTests: XCTestCase {

    /// Die Attrappe: eine private Datenbank im Speicher.
    private final class Attrappe: CloudReceiptStore {
        var belege: [CloudPendingReceipt] = []
        var legfehler: String?
        var loeschfehler: String?

        func wartendeBelege() async throws -> [CloudPendingReceipt] { belege }

        func ablegen(_ beleg: CloudPendingReceipt) async throws {
            if let legfehler { throw CloudReceiptError.ablegenFehlgeschlagen(legfehler) }
            belege.append(beleg)
        }

        func loeschen(id: String) async throws {
            if let loeschfehler { throw CloudReceiptError.loeschenFehlgeschlagen(loeschfehler) }
            belege.removeAll { $0.id == id }
        }
    }

    func testDerSenderLegtDieWartendenBelegeAb() async throws {
        let store = Attrappe()
        let sender = CloudReceiptSender(store: store, device: "iPhone") {
            [(name: "beleg-abc.jpg", data: Data([1, 2, 3])),
             (name: "beleg-def.jpg", data: Data([4, 5]))]
        }
        let gesendet = await sender.senden()
        XCTAssertEqual(gesendet, ["beleg-abc.jpg", "beleg-def.jpg"])
        XCTAssertEqual(store.belege.count, 2)
        XCTAssertEqual(store.belege.first?.name, "beleg-abc.jpg")
        XCTAssertEqual(store.belege.first?.device, "iPhone")
        XCTAssertEqual(store.belege.first?.image, Data([1, 2, 3]))
    }

    func testDerSenderMeldetNurWasDieCloudAngenommenHat() async throws {
        let store = Attrappe()
        store.legfehler = "Die Cloud streikt"
        var gemeldet: [String] = []
        let sender = CloudReceiptSender(store: store) {
            [(name: "beleg-abc.jpg", data: Data([1]))]
        }
        sender.onSent = { gemeldet = $0 }
        var fehler: String?
        sender.onError = { fehler = $0 }

        let gesendet = await sender.senden()
        XCTAssertTrue(gesendet.isEmpty, "Nichts ist angenommen worden.")
        XCTAssertTrue(gemeldet.isEmpty, "Ohne Annahme wird nichts gemeldet — das iPhone loescht seine Kopie nicht.")
        XCTAssertEqual(fehler, "Die Cloud streikt")
    }

    func testDerEingangLegtAbUndLoeschtInDerCloud() async throws {
        let store = Attrappe()
        let beleg = CloudPendingReceipt(name: "beleg-abc.jpg", image: Data([9, 9]))
        try await store.ablegen(beleg)

        var abgelegt: [(Data, String)] = []
        let eingang = CloudReceiptInbox(store: store) { daten, name in
            abgelegt.append((daten, name))
        }
        var angenommen: [String] = []
        eingang.onReceipt = { angenommen.append($0) }

        let anzahl = await eingang.leeren()
        XCTAssertEqual(anzahl, 1)
        XCTAssertEqual(abgelegt.count, 1)
        XCTAssertEqual(abgelegt.first?.1, "beleg-abc.jpg")
        XCTAssertEqual(abgelegt.first?.0, Data([9, 9]))
        XCTAssertEqual(angenommen, ["beleg-abc.jpg"])
        XCTAssertTrue(store.belege.isEmpty, "Der Datensatz wird nach dem Buchen geloescht.")
    }

    func testBeiFehlgeschlagenerAblageBleibtDerBelegInDerCloud() async throws {
        let store = Attrappe()
        try await store.ablegen(CloudPendingReceipt(name: "beleg-abc.jpg", image: Data([1])))

        struct Fehler: LocalizedError {
            var errorDescription: String? { "Der Ordner ist voll" }
        }
        var fehler: String?
        let eingang = CloudReceiptInbox(store: store) { _, _ in throw Fehler() }
        eingang.onError = { fehler = $0 }

        let anzahl = await eingang.leeren()
        XCTAssertEqual(anzahl, 0)
        XCTAssertEqual(fehler, "Der Ordner ist voll")
        XCTAssertEqual(store.belege.count, 1, "Der Beleg bleibt in der Cloud — nichts ist verloren.")
    }

    func testDerBelegBleibtWennDasLoeschenMisslingt() async throws {
        let store = Attrappe()
        try await store.ablegen(CloudPendingReceipt(name: "beleg-abc.jpg", image: Data([1])))
        store.loeschfehler = "Der Datensatz haengt"

        let eingang = CloudReceiptInbox(store: store) { _, _ in }
        var fehler: String?
        eingang.onError = { fehler = $0 }

        let anzahl = await eingang.leeren()
        XCTAssertEqual(anzahl, 0, "Ohne geloeschten Datensatz gilt der Beleg als nicht angenommen.")
        XCTAssertEqual(fehler, "Der Datensatz haengt")
        XCTAssertEqual(store.belege.count, 1)
    }

    func testDieNamenDerFelderSindFest() {
        XCTAssertEqual(CloudReceiptSchema.recordType, "PendingReceipt")
        XCTAssertEqual(CloudReceiptSchema.containerIdentifier, "iCloud.de.sws.cashcount")
    }
}
