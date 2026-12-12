import CoreGraphics
import Foundation
import Vision

/// Misst die Bildwerte und lässt die Texterkennung laufen. Die Bewertung der
/// Messwerte steht in `ScanQuality.assess` (rein und testbar).
///
/// Alles läuft auf einer Hintergrund-Queue; nur das Ergebnis kommt im
/// Hauptthread zurück.
enum ScanQualityAnalyzer {
    /// Auf diese lange Kante wird für Schärfe/Helligkeit normiert, damit die
    /// Laplace-Varianz nicht von der Pixelzahl der Kamera abhängt.
    static let normalizedLongEdge = 1000

    private static let queue = DispatchQueue(label: "de.sws.cashcount.scanquality", qos: .userInitiated)
    /// Preismuster wie 1,29 / 12.50 / 103,99 (zwei Nachkommastellen).
    private static let pricePattern = try! NSRegularExpression(pattern: #"(?<![\d,.])\d{1,4}[,.]\d{2}(?![\d])"#)

    /// Prüft alle Seiten im Hintergrund. `completion` kommt im Hauptthread.
    static func analyze(images: [CGImage], completion: @escaping (ScanQuality.Report) -> Void) {
        queue.async {
            let metrics = images.map { measure(image: $0, recognizeText: true) }
            let report = ScanQuality.report(for: metrics)
            DispatchQueue.main.async { completion(report) }
        }
    }

    static func measure(image: CGImage, recognizeText: Bool) -> ScanMetrics {
        let pixel = pixelMetrics(image: image)
        return ScanMetrics(width: image.width, height: image.height,
                           sharpness: pixel.sharpness, meanLuminance: pixel.mean, inkFraction: pixel.ink,
                           text: recognizeText ? recognizedText(image: image) : nil)
    }

    // MARK: - Bildwerte

    /// Schärfe (Laplace-Varianz), mittlere Helligkeit und Tinten-Anteil auf
    /// einem Graubild mit `normalizedLongEdge` Pixeln an der langen Kante.
    static func pixelMetrics(image: CGImage) -> (sharpness: Double, mean: Double, ink: Double) {
        let long = max(image.width, image.height)
        let scale = Double(normalizedLongEdge) / Double(max(long, 1))
        let w = max(3, Int((Double(image.width) * scale).rounded()))
        let h = max(3, Int((Double(image.height) * scale).rounded()))
        var pixels = [UInt8](repeating: 0, count: w * h)
        let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
            guard let base = buffer.baseAddress,
                  let context = CGContext(data: base, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                          space: CGColorSpaceCreateDeviceGray(),
                                          bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            context.interpolationQuality = .high
            context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        guard drawn else { return (0, 1, 1) }

        var sum = 0, ink = 0
        let inkByte = UInt8(ScanQuality.inkLevel * 255)
        for p in pixels {
            sum += Int(p)
            if p < inkByte { ink += 1 }
        }
        var lapSum = 0.0, lapSquares = 0.0
        var n = 0.0
        for y in 1..<(h - 1) {
            let row = y * w
            for x in 1..<(w - 1) {
                let c = Int(pixels[row + x])
                let l = 4 * c - Int(pixels[row + x - 1]) - Int(pixels[row + x + 1])
                    - Int(pixels[row - w + x]) - Int(pixels[row + w + x])
                let d = Double(l)
                lapSum += d
                lapSquares += d * d
                n += 1
            }
        }
        let mean = lapSum / max(n, 1)
        let variance = lapSquares / max(n, 1) - mean * mean
        let total = Double(pixels.count)
        return (variance, Double(sum) / (total * 255), Double(ink) / total)
    }

    // MARK: - Texterkennung

    /// nil, wenn Vision scheitert — dann wird nur nach Bildwerten bewertet.
    static func recognizedText(image: CGImage) -> ScanMetrics.Text? {
        let request = VNRecognizeTextRequest()
        // .accurate: Kassenbons haben kleine Schrift; .fast verfehlt sie oft.
        // Dauer pro Seite am Gerät messen (Erwartung: 1-2 s), sonst auf .fast.
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        if let supported = try? request.supportedRecognitionLanguages(), supported.contains("de-DE") {
            request.recognitionLanguages = ["de-DE"]
        }
        do {
            try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        } catch {
            return nil
        }
        let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first }
        guard !lines.isEmpty else { return ScanMetrics.Text(confidentLineCount: 0, meanConfidence: 0, priceCount: 0) }
        let confident = lines.filter { Double($0.confidence) >= ScanQuality.minimumLineConfidence }
        let mean = lines.reduce(0.0) { $0 + Double($1.confidence) } / Double(lines.count)
        return ScanMetrics.Text(confidentLineCount: confident.count, meanConfidence: mean,
                                priceCount: confident.filter { containsPrice($0.string) }.count)
    }

    static func containsPrice(_ text: String) -> Bool {
        pricePattern.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }
}
