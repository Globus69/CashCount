import XCTest
import CoreGraphics
import ImageIO
@testable import CashCountKit

/// Die Bildaufbereitung: Groesse, Format und Fehlerpfad.
final class ReceiptImageProcessorTests: XCTestCase {

    private func makeImage(width: Int, height: Int) -> Data {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil),
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                     bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                     bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return Data() }
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        guard let image = context.makeImage() else { return Data() }
        CGImageDestinationAddImage(destination, image, nil)
        CGImageDestinationFinalize(destination)
        return data as Data
    }

    private func makePDF(width: Int, height: Int) -> Data {
        let data = NSMutableData()
        var box = CGRect(x: 0, y: 0, width: width, height: height)
        guard let consumer = CGDataConsumer(data: data),
              let context = CGContext(consumer: consumer, mediaBox: &box, nil) else { return Data() }
        context.beginPDFPage(nil)
        context.setFillColor(CGColor(gray: 0.4, alpha: 1))
        context.fill(box)
        context.endPDFPage()
        context.closePDF()
        return data as Data
    }

    private func size(of data: Data) -> (width: Int, height: Int)? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
        return (image.width, image.height)
    }

    func testVerkleinertAufDieLangeKante() throws {
        let processor = ReceiptImageProcessor(longEdge: 1600)
        let prepared = try processor.prepare(data: makeImage(width: 3200, height: 1200))
        XCTAssertEqual(prepared.mediaType, "image/jpeg")
        let result = try XCTUnwrap(size(of: prepared.data))
        XCTAssertEqual(result.width, 1600)
        XCTAssertEqual(result.height, 600)
    }

    func testKleineBilderBleibenUnveraendert() throws {
        let processor = ReceiptImageProcessor(longEdge: 1600)
        let prepared = try processor.prepare(data: makeImage(width: 800, height: 400))
        let result = try XCTUnwrap(size(of: prepared.data))
        XCTAssertEqual(result.width, 800)
        XCTAssertEqual(result.height, 400)
    }

    func testLiestEinePDFSeite() throws {
        let processor = ReceiptImageProcessor(longEdge: 1200)
        let prepared = try processor.prepare(data: makePDF(width: 2480, height: 3508), fileName: "beleg.pdf")
        let result = try XCTUnwrap(size(of: prepared.data))
        XCTAssertLessThanOrEqual(max(result.width, result.height), 1200)
        XCTAssertGreaterThan(result.width, 0)
    }

    func testUnbekanntesFormatWirdGemeldet() {
        let processor = ReceiptImageProcessor()
        XCTAssertThrowsError(try processor.prepare(data: Data("kein bild".utf8))) { error in
            guard let error = error as? ReceiptExtractionError else {
                return XCTFail("falscher Fehlertyp: \(error)")
            }
            XCTAssertEqual(error.queueReason, "Format")
        }
    }

    func testLeereDateiWirdGemeldet() {
        let processor = ReceiptImageProcessor()
        XCTAssertThrowsError(try processor.prepare(data: Data())) { error in
            guard let error = error as? ReceiptExtractionError else {
                return XCTFail("falscher Fehlertyp: \(error)")
            }
            XCTAssertEqual(error.queueReason, "Bild unlesbar")
        }
    }
}
