import UIKit
import XCTest
@testable import CashCountiOS

/// Die Beurteilung eines Scanbilds: zu dunkel oder zu klein wird abgewiesen,
/// ein brauchbares Bild nicht.
final class ScanQualityTests: XCTestCase {
    func testHellesBildWirdAkzeptiert() throws {
        let image = try XCTUnwrap(Self.makeImage(width: 1200, height: 1600, gray: 0.9).cgImage)
        XCTAssertEqual(ScanQuality.evaluate(image: image), .usable)
    }

    func testDunklesBildWirdAbgewiesen() throws {
        let image = try XCTUnwrap(Self.makeImage(width: 1200, height: 1600, gray: 0.02).cgImage)
        guard case .unusable(let reason) = ScanQuality.evaluate(image: image) else {
            return XCTFail("Ein zu dunkles Bild muss abgewiesen werden.")
        }
        XCTAssertTrue(reason.contains("dunkel"), "Grund: \(reason)")
    }

    func testZuKleinesBildWirdAbgewiesen() throws {
        let image = try XCTUnwrap(Self.makeImage(width: 320, height: 400, gray: 0.9).cgImage)
        guard case .unusable(let reason) = ScanQuality.evaluate(image: image) else {
            return XCTFail("Ein zu kleines Bild muss abgewiesen werden.")
        }
        XCTAssertTrue(reason.contains("klein"), "Grund: \(reason)")
    }

    func testMittlereHelligkeitLiegtImErwartungsbereich() throws {
        let hell = try XCTUnwrap(Self.makeImage(width: 200, height: 200, gray: 1.0).cgImage)
        let dunkel = try XCTUnwrap(Self.makeImage(width: 200, height: 200, gray: 0.0).cgImage)
        XCTAssertEqual(ScanQuality.averageLuminance(image: hell), 1.0, accuracy: 0.02)
        XCTAssertEqual(ScanQuality.averageLuminance(image: dunkel), 0.0, accuracy: 0.02)
    }

    /// Die Pixelgroesse ist unabhaengig von der Geraeteskalierung - sonst waere
    /// das Testbild auf dem Simulator dreimal so gross wie gedacht.
    static func makeImage(width: Int, height: Int, gray: CGFloat) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format)
        return renderer.image { context in
            UIColor(white: gray, alpha: 1).setFill()
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        }
    }
}
