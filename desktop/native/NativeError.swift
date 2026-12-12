import Foundation

// Der Fehlertyp der nativen Ebene. Er steht in einer eigenen Datei, weil ihn
// nicht nur der Mac-Host braucht: die iOS-Huelle benutzt dieselben Module
// (LocalHTTPServer, BridgeValidation) und soll sie unveraendert mitbauen.
enum NativeError: Error {
    case invalid(String)
    case io(String)
    case cancelled
    case unavailable
    case transport(String, String)
    case receipt(String)

    var code: String {
        switch self {
        case .invalid: return "INVALID_DATA"
        case .io: return "STORAGE_ERROR"
        case .cancelled: return "USER_CANCELLED"
        case .unavailable: return "GITHUB_UNAVAILABLE"
        case .transport(let code, _): return code
        case .receipt: return "RECEIPT_ERROR"
        }
    }
    var message: String {
        switch self {
        case .invalid(let value), .io(let value): return value
        case .cancelled: return "Dateiauswahl abgebrochen"
        case .unavailable: return "GitHub-Synchronisierung ist noch nicht verfügbar"
        case .transport(_, let message): return message
        case .receipt(let value): return value
        }
    }
}
