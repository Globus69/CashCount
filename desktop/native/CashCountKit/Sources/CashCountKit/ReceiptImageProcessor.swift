import Foundation
import CoreGraphics
import ImageIO

/// Die Bildaufbereitung: JPEG, PNG, HEIC und PDF lesen, auf die lange Kante
/// verkleinern und als JPEG ausgeben. Das Ergebnis geht an die Auswertung;
/// das Originalbild bleibt lokal.
public struct ReceiptImageProcessor {
    /// Die lange Kante des uebergebenen Bildes.
    public static let longEdge = 1600
    public static let jpegQuality: CGFloat = 0.8

    private let longEdge: Int

    public init(longEdge: Int = ReceiptImageProcessor.longEdge) {
        self.longEdge = max(320, longEdge)
    }

    /// Bereitet ein Belegbild auf: lesen, verkleinern, als JPEG ausgeben.
    public func prepare(data: Data, fileName: String = "beleg.jpg") throws -> ReceiptImage {
        guard !data.isEmpty else { throw ReceiptExtractionError.imageUnreadable("die Datei ist leer") }
        let image = try decode(data: data)
        let jpeg = encode(resize(image))
        guard !jpeg.isEmpty else { throw ReceiptExtractionError.imageUnreadable("das Bild liess sich nicht als JPEG schreiben") }
        return ReceiptImage(data: jpeg, mediaType: "image/jpeg", fileName: fileName)
    }

    private func decode(data: Data) throws -> CGImage {
        if let source = CGImageSourceCreateWithData(data as CFData, nil),
           let image = CGImageSourceCreateImageAtIndex(source, 0, nil) {
            return image
        }
        // PDF: die erste Seite wird gerendert.
        if let provider = CGDataProvider(data: data as CFData),
           let document = CGPDFDocument(provider),
           let page = document.page(at: 1) {
            let box = page.getBoxRect(.mediaBox)
            let factor = min(2, CGFloat(longEdge) / max(box.width, box.height, 1))
            let width = max(1, Int(box.width * factor))
            let height = max(1, Int(box.height * factor))
            guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                          bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
                throw ReceiptExtractionError.imageUnreadable("die PDF-Seite liess sich nicht rendern")
            }
            context.setFillColor(CGColor(gray: 1, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            context.translateBy(x: 0, y: CGFloat(height))
            context.scaleBy(x: factor, y: -factor)
            context.drawPDFPage(page)
            guard let rendered = context.makeImage() else {
                throw ReceiptExtractionError.imageUnreadable("die PDF-Seite liess sich nicht rendern")
            }
            return rendered
        }
        throw ReceiptExtractionError.unsupportedFormat("unbekanntes Bildformat")
    }

    private func resize(_ image: CGImage) -> CGImage {
        let factor = CGFloat(longEdge) / CGFloat(max(image.width, image.height, 1))
        guard factor < 1 else { return image }
        let width = max(1, Int(CGFloat(image.width) * factor))
        let height = max(1, Int(CGFloat(image.height) * factor))
        guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                      bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return image }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return context.makeImage() ?? image
    }

    private func encode(_ image: CGImage) -> Data {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, "public.jpeg" as CFString, 1, nil) else {
            return Data()
        }
        CGImageDestinationAddImage(destination, image, [
            kCGImageDestinationLossyCompressionQuality: ReceiptImageProcessor.jpegQuality,
        ] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { return Data() }
        return output as Data
    }
}
