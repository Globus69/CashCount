import XCTest
@testable import CashCountKit

/// Die Warteschlange: aufnehmen, Fehler merken, wieder entfernen.
final class ReceiptQueueTests: XCTestCase {

    func testBelegKommtInDieWarteschlange() {
        var queue = ReceiptQueue()
        let entry = queue.enqueue(imageFileName: "beleg-1.jpg", createdAt: "2026-03-10T10:00:00Z")
        XCTAssertEqual(queue.entries.count, 1)
        XCTAssertEqual(entry.imageFileName, "beleg-1.jpg")
        XCTAssertTrue(queue.contains(imageFileName: "beleg-1.jpg"))
        XCTAssertEqual(queue.pending.count, 1)
    }

    func testFehlversuchWirdVermerkt() {
        var queue = ReceiptQueue()
        let entry = queue.enqueue(imageFileName: "beleg-1.jpg", createdAt: "2026-03-10T10:00:00Z")
        queue.markFailure(id: entry.id, reason: "offline")
        queue.markFailure(id: entry.id, reason: "offline")
        let stored = queue.entry(imageFileName: "beleg-1.jpg")
        XCTAssertEqual(stored?.attempts, 2)
        XCTAssertEqual(stored?.lastReason, "offline")
    }

    func testAusgewerteterBelegVerschwindet() {
        var queue = ReceiptQueue()
        let entry = queue.enqueue(imageFileName: "beleg-1.jpg")
        queue.remove(id: entry.id)
        XCTAssertEqual(queue.entries.count, 0)
        XCTAssertFalse(queue.contains(imageFileName: "beleg-1.jpg"))
    }

    func testWartendeBelegeNachAlter() {
        var queue = ReceiptQueue()
        queue.enqueue(imageFileName: "spaeter.jpg", createdAt: "2026-03-11T10:00:00Z")
        queue.enqueue(imageFileName: "frueher.jpg", createdAt: "2026-03-10T10:00:00Z")
        XCTAssertEqual(queue.pending.map { $0.imageFileName }, ["frueher.jpg", "spaeter.jpg"])
    }

    func testDieWarteschlangeLaesstSichSichern() throws {
        var queue = ReceiptQueue()
        queue.enqueue(imageFileName: "beleg-1.jpg", createdAt: "2026-03-10T10:00:00Z")
        let bytes = try JSONEncoder().encode(queue)
        let restored = try JSONDecoder().decode(ReceiptQueue.self, from: bytes)
        XCTAssertEqual(restored.entries.count, 1)
        XCTAssertEqual(restored.entries[0].imageFileName, "beleg-1.jpg")
    }
}
