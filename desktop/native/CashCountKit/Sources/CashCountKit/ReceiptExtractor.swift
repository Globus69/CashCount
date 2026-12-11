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
        case .apiError: return "Fehler"
        case .imageUnreadable: return "Bild unlesbar"
        case .unsupportedFormat: return "Format"
        case .invalidResponse: return "Antwort unbrauchbar"
        }
    }

    /// Ob ein spaeterer Versuch sinnvoll ist.
    public var isRetryable: Bool {
        switch self {
        case .offline, .rateLimited, .apiError: return true
        case .missingAPIKey, .invalidAPIKey, .imageUnreadable, .unsupportedFormat, .invalidResponse: return false
        }
    }
}

/// Die Schnittstelle der Belegauswertung. Die Claude-Variante ist eine Implementierung;
/// Tests und Probelauf koennen eine andere setzen.
public protocol ReceiptExtractor {
    func extract(_ image: ReceiptImage) async throws -> ReceiptExtraction
}
