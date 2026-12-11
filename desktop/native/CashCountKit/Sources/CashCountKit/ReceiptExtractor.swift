import Foundation

/// Die Fehler der Belegauswertung. Die Faelle sind getrennt, damit die Oberflaeche
/// sagen kann, was zu tun ist: Key hinterlegen, Netz pruefen, spaeter versuchen.
public enum ReceiptExtractionError: Error, LocalizedError {
    case missingAPIKey
    case invalidAPIKey
    case imageUnreadable(String)
    case unsupportedFormat(String)
    case offline
    case rateLimited(retryAfter: TimeInterval?)
    case apiError(status: Int, message: String)
    case invalidResponse(String)

    public var errorDescription: String? {
        switch self {
        case .missingAPIKey:
            return "Es ist kein API-Key hinterlegt. Bitte den Key im Fenster eintragen."
        case .invalidAPIKey:
            return "Der API-Key wurde abgelehnt. Bitte den Key pruefen und neu eintragen."
        case .imageUnreadable(let detail):
            return "Das Belegbild konnte nicht gelesen werden: \(detail)"
        case .unsupportedFormat(let format):
            return "Das Dateiformat wird nicht unterstuetzt: \(format)"
        case .offline:
            return "Keine Verbindung. Der Beleg bleibt in der Warteschlange."
        case .rateLimited(let retryAfter):
            if let retryAfter {
                return "Zu viele Anfragen. Der Beleg wird in \(Int(retryAfter)) Sekunden erneut versucht."
            }
            return "Zu viele Anfragen. Der Beleg wird spaeter erneut versucht."
        case .apiError(let status, let message):
            if ReceiptExtractionError.isCreditMessage(message) {
                return "Die Belegauswertung ist fehlgeschlagen (\(status)): Es fehlt Guthaben bei Anthropic. Bitte in „Plans & Billing“ aufladen. \(message)"
            }
            return "Die Belegauswertung ist fehlgeschlagen (\(status)): \(message)"
        case .invalidResponse(let detail):
            return "Die Antwort der Auswertung war unbrauchbar: \(detail)"
        }
    }

    /// Der Grund, warum ein Beleg in der Warteschlange bleibt.
    public var queueReason: String {
        switch self {
        case .missingAPIKey: return "kein Key"
        case .invalidAPIKey: return "Key abgelehnt"
        case .offline: return "offline"
        case .rateLimited: return "Limit"
        case .apiError(let status, let message):
            if ReceiptExtractionError.isCreditMessage(message) { return "kein Guthaben" }
            if status == 404 { return "Modell unbekannt" }
            return "Fehler"
        case .imageUnreadable: return "Bild unlesbar"
        case .unsupportedFormat: return "Format"
        case .invalidResponse: return "Antwort unbrauchbar"
        }
    }

    /// Ob ein spaeterer Versuch sinnvoll ist: nur Netzfehler, Limits und
    /// Serverfehler. Ein 400er (fehlendes Guthaben, unbekanntes Modell) bleibt
    /// liegen, bis der Nutzer etwas geaendert hat.
    public var isRetryable: Bool {
        switch self {
        case .offline, .rateLimited: return true
        case .apiError(let status, _): return status >= 500
        case .missingAPIKey, .invalidAPIKey, .imageUnreadable, .unsupportedFormat, .invalidResponse: return false
        }
    }

    /// Ob der Beleg in der Warteschlange bleiben soll (Entscheidung E4): ein
    /// fehlender oder abgelehnter Key, ein Limit und jeder API-Fehler bleiben
    /// sichtbar; nur ein unlesbares Bild oder eine unbrauchbare Antwort nicht.
    public var staysQueued: Bool {
        switch self {
        case .missingAPIKey, .invalidAPIKey, .offline, .rateLimited, .apiError: return true
        case .imageUnreadable, .unsupportedFormat, .invalidResponse: return false
        }
    }

    /// Erkennt die Meldung der API ueber fehlendes Guthaben.
    static func isCreditMessage(_ message: String) -> Bool {
        message.lowercased().contains("credit balance")
    }
}

/// Die Schnittstelle der Belegauswertung. Die Claude-Variante ist eine Implementierung;
/// Tests und Probelauf koennen eine andere setzen.
public protocol ReceiptExtractor {
    func extract(_ image: ReceiptImage) async throws -> ReceiptExtraction
}
