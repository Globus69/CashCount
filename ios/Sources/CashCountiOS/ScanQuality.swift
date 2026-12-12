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
