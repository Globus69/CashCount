import XCTest
@testable import CashCountKit

/// Die lokale Übertragung: das Protokoll, das Senden und das Annehmen.
///
/// Die Verbindung selbst (Netz-Framework) wird nicht getestet — sie braucht ein
/// zweites Gerät und eine Freigabe für das lokale Netz. Getestet wird, was
/// daneben passiert: was gesendet wird, was bestätigt wird und was der Mac
/// mit einer Nachricht macht.
final class ReceiptTransferTests: XCTestCase {
    /// Eine Attrappe der Verbindung.
    final class StubClient: ReceiptTransferClient {
        var state: ReceiptTransferState = .idle
        var onStateChange: ((ReceiptTransferState) -> Void)?
        var onMessage: ((ReceiptTransferMessage) -> Void)?
        var sent: [ReceiptTransferMessage] = []
        var startCount = 0

        func start() { startCount += 1 }
        func stop() {}

        func send(_ message: ReceiptTransferMessage) throws {
            guard state == .connected else { throw ReceiptTransferError.noPeer }
            sent.append(message)
        }

        /// Testhilfe: die Gegenstelle meldet sich.
        func connect() {
            state = .connected
            onStateChange?(.connected)
        }

        /// Testhilfe: die Verbindung bricht ab.
        func disconnect() {
            state = .searching
            onStateChange?(.searching)
        }

        /// Testhilfe: eine Nachricht kommt an.
        func receive(_ message: ReceiptTransferMessage) {
            onMessage?(message)
        }
    }

    func testBelegKommtUnveraendertAn() throws {
        let payload = ReceiptTransferPayload(name: "beleg-abcd1234.jpg",
                                             capturedAt: Date(timeIntervalSince1970: 1_700_000_000),
                                             image: Data([0x01, 0x02, 0x03]))
        let wieder = try ReceiptTransferPayload.decode(payload.encoded())
        XCTAssertEqual(wieder, payload)
    }

    func testNachrichtenKommenUnveraendertAn() throws {
        // Der Zeitstempel geht in Sekunden: ISO-8601 kennt keine Bruchsekunden.
        let payload = ReceiptTransferPayload(name: "beleg-abcd1234.jpg",
                                             capturedAt: Date(timeIntervalSince1970: 1_700_000_000),
                                             image: Data([0x01]))
        let empfaenger = try ReceiptTransferMessage.decode(ReceiptTransferMessage.receipt(payload).encoded())
        XCTAssertEqual(empfaenger, .receipt(payload))
        let bestaetigung = try ReceiptTransferMessage.decode(ReceiptTransferMessage.acknowledged(id: "abc").encoded())
        XCTAssertEqual(bestaetigung, .acknowledged(id: "abc"))
    }

    func testSenderSendetDieWartendenBelege() {
        let client = StubClient()
        var entfernt: [String] = []
        let sender = ReceiptTransferSender(client: client,
                                            loadPending: {
                                                [ReceiptTransferSender.PendingFile(name: "beleg-a.jpg", data: Data([0x01])),
                                                 ReceiptTransferSender.PendingFile(name: "beleg-b.jpg", data: Data([0x02]))]
                                            },
                                            removePending: { entfernt.append($0) })
        sender.start()
        XCTAssertEqual(client.startCount, 1)
        XCTAssertTrue(client.sent.isEmpty, "Ohne Verbindung wird nichts gesendet.")

        client.connect()
        XCTAssertEqual(client.sent.count, 2, "Beide wartenden Belege gehen raus.")
        XCTAssertTrue(client.sent.allSatisfy { if case .receipt = $0 { return true }; return false })
        XCTAssertTrue(entfernt.isEmpty, "Vor der Bestätigung bleibt der Beleg auf dem iPhone.")

        // Der Mac bestätigt den ersten Beleg.
        guard case .receipt(let payload) = client.sent[0] else { return XCTFail("kein Beleg") }
        client.receive(.acknowledged(id: payload.id))
        XCTAssertEqual(entfernt, ["beleg-a.jpg"], "Erst nach der Bestätigung wird gelöscht.")
    }

    /// Ein Sender mit zwei wartenden Belegen.
    private func zweiBelege(_ client: StubClient, entfernt: @escaping (String) -> Void = { _ in }) -> ReceiptTransferSender {
        // Wie die echte Ablage: eine bestaetigte Datei ist danach nicht mehr da.
        var weg: Set<String> = []
        return ReceiptTransferSender(client: client,
                              loadPending: {
                                  [ReceiptTransferSender.PendingFile(name: "beleg-a.jpg", data: Data([0x01])),
                                   ReceiptTransferSender.PendingFile(name: "beleg-b.jpg", data: Data([0x02]))]
                                      .filter { !weg.contains($0.name) }
                              },
                              removePending: { name in weg.insert(name); entfernt(name) })
    }

    func testBereitMeldungLaesstSichKodierenUndDekodieren() throws {
        let wieder = try ReceiptTransferMessage.decode(ReceiptTransferMessage.ready.encoded())
        XCTAssertEqual(wieder, .ready)
    }

    func testZweimalSendenVorDerBestaetigungSendetJeDateiEinmal() {
        let client = StubClient()
        let sender = zweiBelege(client)
        sender.start()
        client.connect()
        sender.sendAll()
        XCTAssertEqual(client.sent.count, 2, "Was auf die Bestätigung wartet, geht nicht noch einmal raus.")
    }

    func testNachVerbindungsabbruchWirdErneutGesendet() {
        let client = StubClient()
        let sender = zweiBelege(client)
        sender.start()
        client.connect()
        XCTAssertEqual(client.sent.count, 2)
        client.disconnect()
        client.connect()
        XCTAssertEqual(client.sent.count, 4, "Nach dem Abbruch gelten die Belege als nicht bestätigt.")
    }

    func testBestaetigungEntferntDieDatei() {
        let client = StubClient()
        var entfernt: [String] = []
        let sender = zweiBelege(client, entfernt: { entfernt.append($0) })
        sender.start()
        client.connect()
        guard case .receipt(let payload) = client.sent[1] else { return XCTFail("kein Beleg") }
        client.receive(.acknowledged(id: payload.id))
        XCTAssertEqual(entfernt, ["beleg-b.jpg"])
        sender.sendAll()
        XCTAssertEqual(client.sent.count, 2, "Der andere Beleg wartet noch auf die Bestätigung und geht nicht doppelt raus.")
    }

    func testSenderMeldetFehlendeVerbindung() {
        let client = StubClient()
        var meldung = ""
        let sender = ReceiptTransferSender(client: client, loadPending: { [] }, removePending: { _ in })
        sender.onProgress = { meldung = $0 }
        sender.start()
        sender.sendAll()
        XCTAssertEqual(meldung, "Es ist kein Mac verbunden.")
    }

    func testEmpfaengerLegtAbUndBestaetigt() throws {
        let client = StubClient()
        client.state = .connected
        var abgelegt: [(Data, String)] = []
        let empfaenger = ReceiptTransferReceiver(client: client, store: { daten, name in
            abgelegt.append((daten, name))
        })
        var angenommen: [String] = []
        empfaenger.onReceipt = { angenommen.append($0) }
        empfaenger.start()

        let payload = ReceiptTransferPayload(name: "beleg-abcd1234.jpg", image: Data([0x01, 0x02]))
        client.receive(.receipt(payload))

        XCTAssertEqual(abgelegt.count, 1)
        XCTAssertEqual(abgelegt.first?.1, "beleg-abcd1234.jpg")
        XCTAssertEqual(angenommen, ["beleg-abcd1234.jpg"])
        XCTAssertEqual(client.sent, [.acknowledged(id: payload.id)], "Der Mac bestätigt den Beleg.")
    }

    func testEmpfaengerBestaetigtNichtWennDieAblageScheitert() {
        let client = StubClient()
        client.state = .connected
        let empfaenger = ReceiptTransferReceiver(client: client, store: { _, _ in
            throw ReceiptStoreFailure()
        })
        var fehler = ""
        empfaenger.onError = { fehler = $0 }
        empfaenger.start()

        client.receive(.receipt(ReceiptTransferPayload(name: "beleg-abcd1234.jpg", image: Data([0x01]))))

        XCTAssertTrue(client.sent.isEmpty, "Ohne Ablage gibt es keine Bestätigung.")
        XCTAssertFalse(fehler.isEmpty, "Der Fehler muss gemeldet werden.")
    }

    struct ReceiptStoreFailure: Error {
    }
}
