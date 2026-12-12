import XCTest
@testable import CashCountKit

/// Prüft die Begrenzung neuer Verbindungen und die Zuordnung der Quittungen —
/// ohne echtes Netz.
final class NetworkReceiptTransferLimitsTests: XCTestCase {
    private final class Uhr {
        var jetzt: TimeInterval = 1000
    }

    func testRateLimiterLaesstZehnProMinuteZu() {
        let uhr = Uhr()
        var limiter = ConnectionRateLimiter(maxCount: 10, window: 60, now: { uhr.jetzt })
        for _ in 0..<10 { XCTAssertTrue(limiter.allow()) }
        XCTAssertFalse(limiter.allow())
        XCTAssertFalse(limiter.allow())
    }

    func testRateLimiterGibtNachDemFensterFrei() {
        let uhr = Uhr()
        var limiter = ConnectionRateLimiter(maxCount: 2, window: 60, now: { uhr.jetzt })
        XCTAssertTrue(limiter.allow())
        uhr.jetzt += 30
        XCTAssertTrue(limiter.allow())
        XCTAssertFalse(limiter.allow())
        uhr.jetzt += 31 // der erste Eintrag ist älter als 60 s
        XCTAssertTrue(limiter.allow())
        XCTAssertFalse(limiter.allow())
    }

    private final class Dummy {}

    func testQuittungGehtAnDieSitzungDesBelegs() {
        var router = ReceiptAckRouter<Dummy>()
        let a = Dummy(), b = Dummy()
        router.record(id: "1", session: a)
        router.record(id: "2", session: b)
        // `b` war zuletzt aktiv, trotzdem geht Beleg 1 an `a`.
        XCTAssertTrue(router.route(id: "1", fallback: b) === a)
        XCTAssertTrue(router.route(id: "2", fallback: a) === b)
    }

    func testOhneZuordnungGiltDerErsatz() {
        var router = ReceiptAckRouter<Dummy>()
        let ersatz = Dummy()
        XCTAssertTrue(router.route(id: "x", fallback: ersatz) === ersatz)
        XCTAssertNil(router.route(id: "x", fallback: nil))
    }

    func testZuordnungWirdBeiVerlustAufgeraeumt() {
        var router = ReceiptAckRouter<Dummy>()
        let a = Dummy(), b = Dummy()
        router.record(id: "1", session: a)
        router.record(id: "2", session: a)
        router.record(id: "3", session: b)
        router.remove(session: a)
        XCTAssertEqual(router.count, 1)
        XCTAssertTrue(router.route(id: "3", fallback: nil) === b)
    }
}
