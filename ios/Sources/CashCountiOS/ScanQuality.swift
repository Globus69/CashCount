import CoreGraphics
import Foundation

/// Die Beurteilung eines Scanbilds.
///
/// VisionKit beurteilt Unschärfe, Reflexionen und Schatten selbst und fordert
/// bei Mängeln eine neue Aufnahme an — das ist die Entscheidung des Systems.
/// Diese Prüfung deckt ab, was danach noch fehlen kann: ein zu dunkles oder ein
/// zu kleines Bild.
enum ScanQuality {
    enum Verdict: Equatable {
        case usable
        case unusable(reason: String)
    }

    /// Die kürzere Kante muss mindestens so viele Pixel haben, dass der Text
    /// auf dem Beleg lesbar bleibt.
    static let minimumShortEdge = 600
    /// Mittlere Helligkeit unterhalb dieses Werts gilt als zu dunkel.
    static let minimumLuminance = 0.12

    static func evaluate(image: CGImage) -> Verdict {
        let shortEdge = min(image.width, image.height)
        guard shortEdge >= minimumShortEdge else {
            return .unusable(reason: "Das Bild ist zu klein (\(shortEdge) Pixel). Bitte näher heran.")
        }
        let luminance = averageLuminance(image: image)
        guard luminance >= minimumLuminance else {
            return .unusable(reason: "Das Bild ist zu dunkel. Bitte bei mehr Licht erneut aufnehmen.")
        }
        return .usable
    }

    /// Der mittlere Helligkeitswert des Bildes (0 = schwarz, 1 = weiß).
    static func averageLuminance(image: CGImage) -> Double {
        let side = 32
        var pixels = [UInt8](repeating: 0, count: side * side)
        let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
            guard let base = buffer.baseAddress else { return false }
            guard let context = CGContext(data: base, width: side, height: side, bitsPerComponent: 8,
                                          bytesPerRow: side, space: CGColorSpaceCreateDeviceGray(),
                                          bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            context.interpolationQuality = .medium
            context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        guard drawn else { return 1 }
        let total = pixels.reduce(0) { $0 + Int($1) }
        return Double(total) / Double(pixels.count * 255)
    }
}

// MARK: - Bewertung (rein, ohne UI und ohne Vision)

/// Die gemessenen Werte einer Seite. Die Messung selbst steht in
/// `ScanQualityAnalyzer`; hier wird nur bewertet — damit die Schwellwerte
/// ohne Kamera und ohne Vision testbar bleiben.
struct ScanMetrics: Equatable {
    /// Ergebnis der Texterkennung.
    struct Text: Equatable {
        /// Zeilen, die mit ausreichender Konfidenz erkannt wurden.
        var confidentLineCount: Int
        /// Mittlere Konfidenz über alle erkannten Zeilen (0 ... 1).
        var meanConfidence: Double
        /// Erkannte Zeilen mit einem Preis (Muster wie 1,29).
        var priceCount: Int
    }

    var width: Int
    var height: Int
    /// Varianz des Laplace-Filters auf dem normierten Graubild (0 ... ~10000).
    var sharpness: Double
    /// Mittlere Helligkeit (0 = schwarz, 1 = weiß).
    var meanLuminance: Double
    /// Anteil der „Tinten“-Pixel (Helligkeit unter `ScanQuality.inkLevel`).
    var inkFraction: Double
    /// nil, wenn die Texterkennung nicht lief (dann wird nur nach Bildwerten bewertet).
    var text: Text?
}

extension ScanQuality {
    // Alle Schwellwerte an einer Stelle. Sie sind aus Erfahrungswerten für
    // Kassenbons gewählt und MÜSSEN am Gerät mit echten Belegen nachkalibriert
    // werden (gute und absichtlich schlechte Aufnahmen).

    /// Unterhalb davon ist der Beleg sicher unscharf (Laplace-Varianz bei
    /// Normierung auf `ScanQualityAnalyzer.normalizedLongEdge`).
    static let blurHardLimit = 30.0
    /// Grauzone: unterhalb davon gilt ein Bild nur als unscharf, wenn auch der
    /// Text nicht überzeugend erkannt wurde.
    static let blurSoftLimit = 100.0
    /// Überbelichtung: mittlere Helligkeit darüber = Text ausgebrannt.
    static let maximumLuminance = 0.96
    /// Pixel dunkler als dieser Wert zählen als Schrift.
    static let inkLevel = 0.5
    /// Weniger Schrift-Anteil = Kontrast fehlt (ausgebleicht/überstrahlt).
    static let minimumInkFraction = 0.002
    /// Eine Zeile zählt als sicher erkannt ab dieser Konfidenz.
    static let minimumLineConfidence = 0.5
    /// Mindestens so viele sicher erkannte Zeilen braucht ein lesbarer Beleg.
    static let minimumReadableLines = 6
    /// Mindest-Durchschnittskonfidenz der Texterkennung.
    static let minimumMeanConfidence = 0.5
    /// „Überzeugende“ Texterkennung (hebt die Unschärfe-Grauzone auf).
    static let convincingLines = 15
    static let convincingConfidence = 0.7

    enum Issue: Equatable {
        case tooSmall, tooBlurry, tooDark, tooBright, textNotRecognized

        /// Kurzgrund für die Anzeige.
        var label: String {
            switch self {
            case .tooSmall: return "Auflösung zu gering"
            case .tooBlurry: return "zu unscharf"
            case .tooDark: return "zu dunkel"
            case .tooBright: return "überbelichtet"
            case .textNotRecognized: return "Text nicht erkennbar"
            }
        }

        /// Was der Nutzer tun kann.
        var advice: String {
            switch self {
            case .tooSmall: return "Näher an den Beleg heran."
            case .tooBlurry: return "Ruhig halten und warten, bis das Bild scharf ist."
            case .tooDark: return "Mehr Licht, Schatten vermeiden."
            case .tooBright: return "Reflexe und direktes Licht vermeiden."
            case .textNotRecognized: return "Beleg flach und vollständig im Bild aufnehmen."
            }
        }
    }

    struct Assessment: Equatable {
        var issues: [Issue]
        /// Hinweise, die das Senden nicht sperren.
        var noPricesRecognized: Bool
        var isReadable: Bool { issues.isEmpty }
    }

    /// Bewertet die Messwerte einer Seite.
    static func assess(_ m: ScanMetrics) -> Assessment {
        var issues: [Issue] = []
        if min(m.width, m.height) < minimumShortEdge { issues.append(.tooSmall) }
        if m.meanLuminance < minimumLuminance { issues.append(.tooDark) }
        if m.meanLuminance > maximumLuminance || m.inkFraction < minimumInkFraction {
            // Sehr dunkle Bilder haben viel „Tinte“; zu hell ist nur, was auch hell ist.
            if m.meanLuminance >= minimumLuminance { issues.append(.tooBright) }
        }
        var textWeak = false
        var textConvincing = false
        if let t = m.text {
            textWeak = t.confidentLineCount < minimumReadableLines || t.meanConfidence < minimumMeanConfidence
            textConvincing = t.confidentLineCount >= convincingLines && t.meanConfidence >= convincingConfidence
            if textWeak { issues.append(.textNotRecognized) }
        }
        let blurry = m.sharpness < blurHardLimit || (m.sharpness < blurSoftLimit && !textConvincing)
        if blurry { issues.append(.tooBlurry) }
        let noPrices = (m.text.map { !textWeak && $0.priceCount == 0 }) ?? false
        return Assessment(issues: issues, noPricesRecognized: noPrices)
    }

    /// Das Gesamturteil über alle Seiten eines Belegs.
    struct Report: Equatable {
        var pages: [Assessment]
        var isReadable: Bool { pages.allSatisfy { $0.isReadable } }
        var hasPriceHint: Bool { isReadable && pages.contains { $0.noPricesRecognized } && pages.allSatisfy { $0.noPricesRecognized } }

        /// Überschrift für den Bestätigungsdialog.
        var headline: String {
            isReadable ? "Gut lesbar" : "Nicht gut lesbar"
        }

        /// Erklärung, bei mehreren Seiten mit Seitenangabe.
        var detail: String {
            if isReadable {
                return hasPriceHint
                    ? "Der Beleg ist lesbar, es wurden aber keine Preise erkannt. Prüfe, ob alles im Bild ist."
                    : "Der Beleg kann sicher ausgewertet werden."
            }
            var lines: [String] = []
            for (index, page) in pages.enumerated() where !page.isReadable {
                let reasons = page.issues.map(\.label).joined(separator: ", ")
                lines.append(pages.count > 1 ? "Seite \(index + 1): \(reasons)" : reasons.prefix(1).uppercased() + reasons.dropFirst())
            }
            let first = pages.flatMap(\.issues).first
            if let first { lines.append(first.advice) }
            return lines.joined(separator: "\n")
        }
    }

    static func report(for pages: [ScanMetrics]) -> Report {
        Report(pages: pages.map(assess))
    }
}
