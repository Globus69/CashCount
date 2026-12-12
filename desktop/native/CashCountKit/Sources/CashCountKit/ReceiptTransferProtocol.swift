import Foundation

/// Das Protokoll der lokalen Übertragung: vom iPhone an den Mac, ohne Server
/// und ohne Konto.
///
/// Es gibt zwei Nachrichten: der Beleg und die Bestätigung. Erst wenn der Mac
/// den Beleg bestätigt, löscht das iPhone seine eigene Kopie — bis dahin bleibt
/// der Beleg auf beiden Geräten.

/// Ein aufbereiteter Beleg auf dem Weg zum Mac.
public struct ReceiptTransferPayload: Codable, Equatable {
    /// Die Kennung des Belegs (UUID). Sie wird für die Bestätigung gebraucht.
    public let id: String
    /// Der Dateiname auf dem iPhone (`beleg-<Kürzel>.jpg`).
    public let name: String
    /// Wann der Beleg aufgenommen wurde.
    public let capturedAt: Date
    /// Der Bildinhalt (JPEG, höchstens 1600 px an der langen Kante).
    public let image: Data
    /// Der Bildtyp.
    public let mediaType: String

    public init(id: String = UUID().uuidString, name: String, capturedAt: Date = Date(),
                image: Data, mediaType: String = "image/jpeg") {
        self.id = id
        self.name = name
        self.capturedAt = capturedAt
        self.image = image
        self.mediaType = mediaType
    }

    /// Die Bytes, die über die Verbindung gehen.
    public func encoded() throws -> Data {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        return try encoder.encode(self)
    }

    public static func decode(_ data: Data) throws -> ReceiptTransferPayload {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(ReceiptTransferPayload.self, from: data)
    }
}

/// Die Nachrichten der Übertragung.
public enum ReceiptTransferMessage: Codable, Equatable {
    /// Ein Beleg vom iPhone an den Mac.
    case receipt(ReceiptTransferPayload)
    /// Die Bestätigung des Mac an das iPhone.
    case acknowledged(id: String)
    /// Der Mac meldet nach dem Schluesselaustausch, dass die Sitzung steht.
    /// Sie ist mit dem Sitzungsschluessel versiegelt: nur mit dem richtigen
    /// PIN laesst sie sich oeffnen.
    case ready

    public func encoded() throws -> Data {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        return try encoder.encode(self)
    }

    public static func decode(_ data: Data) throws -> ReceiptTransferMessage {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(ReceiptTransferMessage.self, from: data)
    }
}

/// Der Zustand der Übertragung.
public enum ReceiptTransferState: Equatable {
    /// Nichts laeuft.
    case idle
    /// Die Seite wartet auf die andere (Empfaenger sucht, Sender sucht).
    case searching
    /// Beide Seiten sind verbunden.
    case connected
    /// Der Aufbau ist gescheitert.
    case failed(String)

    /// Der Zustand in einer kurzen Form fuer die Anzeige.
    public var label: String {
        switch self {
        case .idle: return "Bereit"
        case .searching: return "Suche den Mac …"
        case .connected: return "Mac verbunden"
        case .failed(let reason): return reason
        }
    }
}

/// Die Schnittstelle der Übertragung.
///
/// Im Einsatz ist die Variante auf Basis des Netz-Frameworks. Die Schnittstelle
/// hält den Ablauf trotzdem prüfbar: die Tests setzen eine Attrappe ein.
public protocol ReceiptTransferClient: AnyObject {
    var state: ReceiptTransferState { get }
    /// Wird aufgerufen, wenn sich der Zustand aendert.
    var onStateChange: ((ReceiptTransferState) -> Void)? { get set }
    /// Wird aufgerufen, wenn eine Nachricht ankommt.
    var onMessage: ((ReceiptTransferMessage) -> Void)? { get set }
    func start()
    func stop()
    func send(_ message: ReceiptTransferMessage) throws
}

/// Die Fehler der Übertragung.
public enum ReceiptTransferError: LocalizedError {
    /// Es ist keine Gegenstelle verbunden.
    case noPeer
    /// Die Nachricht liess sich nicht senden.
    case sendFailed(String)

    public var errorDescription: String? {
        switch self {
        case .noPeer: return "Es ist kein Mac verbunden."
        case .sendFailed(let reason): return reason
        }
    }
}
