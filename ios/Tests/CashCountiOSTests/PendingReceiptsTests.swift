import CashCountKit
import UIKit
import XCTest
@testable import CashCountiOS

/// Die Ablage der aufbereiteten Belege: sie warten auf die Übertragung (R8c),
/// werden gezählt und liegen nicht im Dokumenten-Ordner.
final class PendingReceiptsTests: XCTestCase {
    private var directory: URL!

    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("cashcount-ios-tests-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: directory)
    }

    func testBelegWirdAbgelegtUndGezaehlt() throws {
        let store = PendingReceipts(directory: directory)
        XCTAssertEqual(store.count, 0)
        let name = try store.store(Data([0x01, 0x02, 0x03]), name: "beleg-test1234.jpg")
        XCTAssertEqual(name, "beleg-test1234.jpg")
        XCTAssertEqual(store.count, 1)
        XCTAssertTrue(FileManager.default.fileExists(atPath: directory.appendingPathComponent(name).path))
    }

    func testUngueltigerNameWirdAbgewiesen() {
        let store = PendingReceipts(directory: directory)
        XCTAssertThrowsError(try store.store(Data(), name: "../ausbruch.jpg"))
        XCTAssertThrowsError(try store.store(Data(), name: "beleg.png"))
        XCTAssertEqual(store.count, 0)
    }

    func testNameFolgtDerKonvention() {
        XCTAssertEqual(PendingReceipts.suggestedName(group: "abcd1234", page: 1), "beleg-abcd1234.jpg")
        XCTAssertEqual(PendingReceipts.suggestedName(group: "abcd1234", page: 2), "beleg-abcd1234-2.jpg")
        XCTAssertEqual(PendingReceipts.suggestedName(group: "abcd1234", page: 3), "beleg-abcd1234-3.jpg")
    }

    /// Die wartenden Belege tragen ihren Inhalt - das ist, was gesendet wird.
    /// Erst wenn der Mac bestaetigt hat, wird einer davon geloescht.
    func testWartendeBelegeLiefernInhaltUndKonnenGeloeschtWerden() throws {
        let store = PendingReceipts(directory: directory)
        _ = try store.store(Data([0x01, 0x02]), name: "beleg-aaaa1111.jpg")
        _ = try store.store(Data([0x03]), name: "beleg-bbbb2222.jpg")

        let wartend = store.pendingFiles()
        XCTAssertEqual(wartend.count, 2)
        XCTAssertEqual(wartend.map(\.name), ["beleg-aaaa1111.jpg", "beleg-bbbb2222.jpg"])
        XCTAssertEqual(wartend.first?.data, Data([0x01, 0x02]))

        try store.remove(named: "beleg-aaaa1111.jpg")
        XCTAssertEqual(store.count, 1)
        XCTAssertEqual(store.pendingFiles().map(\.name), ["beleg-bbbb2222.jpg"])
    }

    /// Ein Beleg, den es gar nicht gibt, ist kein Fehler.
    func testEntfernenEinesUnbekanntenBelegsIstKeinFehler() throws {
        let store = PendingReceipts(directory: directory)
        XCTAssertNoThrow(try store.remove(named: "beleg-cccc3333.jpg"))
    }

    /// Die Aufbereitung bleibt die des Mac: JPEG, höchstens 1600 Pixel an der
    /// langen Kante.
    func testAufbereitetesBildBleibtUnter1600Pixel() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 2400, height: 3200), format: format)
        let gross = renderer.image { context in
            UIColor(white: 0.9, alpha: 1).setFill()
            context.fill(CGRect(x: 0, y: 0, width: 2400, height: 3200))
        }
        let daten = try XCTUnwrap(gross.jpegData(compressionQuality: 1))
        let prepared = try ReceiptImageProcessor().prepare(data: daten, fileName: "beleg-test1234.jpg")
        let image = try XCTUnwrap(UIImage(data: prepared.data))
        XCTAssertLessThanOrEqual(max(image.size.width, image.size.height), 1600)
        XCTAssertEqual(prepared.fileName, "beleg-test1234.jpg")
    }
}
