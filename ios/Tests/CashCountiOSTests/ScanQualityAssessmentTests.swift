import CoreGraphics
import UIKit
import XCTest
@testable import CashCountiOS

/// Die reine Bewertungslogik (Messwerte -> Urteil) und die Messfunktionen.
final class ScanQualityAssessmentTests: XCTestCase {
    private func good() -> ScanMetrics {
        ScanMetrics(width: 1500, height: 2400, sharpness: 400, meanLuminance: 0.8, inkFraction: 0.05,
                    text: .init(confidentLineCount: 25, meanConfidence: 0.9, priceCount: 8))
    }

    func testGuterBelegIstLesbar() {
        let a = ScanQuality.assess(good())
        XCTAssertTrue(a.isReadable)
        XCTAssertFalse(a.noPricesRecognized)
    }

    func testUnscharfMitSchwachemText() {
        var m = good()
        m.sharpness = 20
        XCTAssertEqual(ScanQuality.assess(m).issues, [.tooBlurry])
    }

    func testGrauzoneUnschaerfeNurBeiSchwachemText() {
        var m = good()
        m.sharpness = 60
        XCTAssertTrue(ScanQuality.assess(m).isReadable, "Überzeugender Text hebt die Grauzone auf.")
        m.text = .init(confidentLineCount: 8, meanConfidence: 0.6, priceCount: 2)
        XCTAssertEqual(ScanQuality.assess(m).issues, [.tooBlurry])
    }

    func testZuDunkel() {
        var m = good()
        m.meanLuminance = 0.05
        m.inkFraction = 0.9
        XCTAssertEqual(ScanQuality.assess(m).issues, [.tooDark])
    }

    func testUeberbelichtet() {
        var m = good()
        m.meanLuminance = 0.98
        m.inkFraction = 0.0005
        XCTAssertEqual(ScanQuality.assess(m).issues, [.tooBright])
    }

    func testTextNichtErkennbar() {
        var m = good()
        m.text = .init(confidentLineCount: 2, meanConfidence: 0.3, priceCount: 0)
        XCTAssertEqual(ScanQuality.assess(m).issues, [.textNotRecognized])
    }

    func testZuKlein() {
        var m = good()
        m.width = 400
        m.height = 500
        XCTAssertEqual(ScanQuality.assess(m).issues, [.tooSmall])
    }

    func testKeinePreiseIstNurHinweis() {
        var m = good()
        m.text = .init(confidentLineCount: 25, meanConfidence: 0.9, priceCount: 0)
        let a = ScanQuality.assess(m)
        XCTAssertTrue(a.isReadable)
        XCTAssertTrue(a.noPricesRecognized)
    }

    func testOhneTexterkennungNurBildwerte() {
        var m = good()
        m.text = nil
        m.sharpness = 400
        XCTAssertTrue(ScanQuality.assess(m).isReadable)
    }

    func testBerichtNenntSeiteUndGrund() {
        var bad = good()
        bad.sharpness = 10
        let report = ScanQuality.report(for: [good(), bad])
        XCTAssertFalse(report.isReadable)
        XCTAssertEqual(report.headline, "Nicht gut lesbar")
        XCTAssertTrue(report.detail.contains("Seite 2: zu unscharf"), report.detail)
        XCTAssertEqual(ScanQuality.report(for: [good()]).headline, "Gut lesbar")
    }

    func testPreisMuster() {
        XCTAssertTrue(ScanQualityAnalyzer.containsPrice("Milch 1,29 A"))
        XCTAssertTrue(ScanQualityAnalyzer.containsPrice("SUMME 103,99"))
        XCTAssertFalse(ScanQualityAnalyzer.containsPrice("Tel 0 30 1234"))
        XCTAssertFalse(ScanQualityAnalyzer.containsPrice("1,299"))
    }

    func testSchaerfeMessungUnterscheidetSchachbrettVonFlaeche() throws {
        let flat = try XCTUnwrap(ScanQualityTests.makeImage(width: 800, height: 1000, gray: 0.9).cgImage)
        let flatMetrics = ScanQualityAnalyzer.pixelMetrics(image: flat)
        XCTAssertLessThan(flatMetrics.sharpness, ScanQuality.blurHardLimit)

        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let board = UIGraphicsImageRenderer(size: CGSize(width: 800, height: 1000), format: format).image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 800, height: 1000))
            UIColor.black.setFill()
            for row in 0..<100 {
                for col in 0..<80 where (row + col) % 2 == 0 {
                    ctx.fill(CGRect(x: col * 10, y: row * 10, width: 5, height: 5))
                }
            }
        }
        let sharp = ScanQualityAnalyzer.pixelMetrics(image: try XCTUnwrap(board.cgImage))
        XCTAssertGreaterThan(sharp.sharpness, ScanQuality.blurSoftLimit)
    }
}
