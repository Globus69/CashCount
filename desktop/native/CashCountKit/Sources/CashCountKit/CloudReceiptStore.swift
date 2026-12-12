import Foundation

/// Die Belege in der privaten Cloud (W5b, Stufe 2).
///
/// Der iPhone legt einen aufbereiteten Beleg in der privaten iCloud-Datenbank ab,
/// der Mac holt ihn sich, legt ihn lokal ab und löscht den Cloud-Datensatz **erst
/// danach**. Dieselbe Regel wie im lokalen Weg: „Beleg → Quittung“. Was in der
/// Cloud liegt, ist eine Warteschlange — kein Bestand, kein Ledger.
///
/// Der Bildinhalt verlässt damit das Gerät. Das ist die ausdrückliche Ausnahme
/// von E3 für den Cloud-Weg (E9/E15).
///
/// Die Ablage selbst ist ein Protokoll: die Implementierung mit CloudKit kommt
/// erst mit dem bezahlten Konto (der Container braucht eine Team-ID). Die Logik
/// darum herum — ablegen, holen, löschen nach dem Buchen — lässt sich ohne
/// Konto mit einer Attrappe prüfen.

/// Ein Beleg, der auf dem Weg zum Mac ist.
public struct CloudPendingReceipt: Equatable {
    /// Die Kennung des Belegs (UUID).
    public let id: String
    /// Der Dateiname (`beleg-<Kürzel>.jpg`) — der Mac legt ihn unter dem Namen ab.
    public let name: String
    /// Der Bildinhalt (JPEG, höchstens 1600 px an der langen Kante).
    public let image: Data
    /// Wann der Beleg aufgenommen wurde.
    public let capturedAt: Date
    /// Von welchem Gerät der Beleg kommt.
    public let device: String

    public init(id: String = UUID().uuidString, name: String, image: Data,
                capturedAt: Date = Date(), device: String = "") {
        self.id = id
        self.name = name
        self.image = image
        self.capturedAt = capturedAt
        self.device = device
    }
}

/// Die Namen der Felder in der Cloud. Beide Seiten müssen sich nach denselben
/// Namen richten — deshalb stehen sie hier und nicht in der CloudKit-Implementierung.
public enum CloudReceiptSchema {
    /// Die Art des Datensatzes in der privaten Datenbank.
    public static let recordType = "PendingReceipt"
    public static let fieldId = "id"
    public static let fieldName = "name"
    public static let fieldImage = "image"
    public static let fieldCapturedAt = "capturedAt"
    public static let fieldDevice = "device"
    /// Der iCloud-Container. Das Präfix folgt dem Namespaceschema
    /// (`docs/account/NAMESPACE.md`, N1/N8): `iCloud.<ID_PREFIX>.<APP_SLUG>`.
    public static let containerIdentifier = "iCloud.de.sws.cashcount"
}

/// Die Schnittstelle zur privaten Cloud.
public protocol CloudReceiptStore: AnyObject {
    /// Die Belege, die auf die Abholung warten.
    func wartendeBelege() async throws -> [CloudPendingReceipt]
    /// Legt einen Beleg ab (das iPhone).
    func ablegen(_ beleg: CloudPendingReceipt) async throws
    /// Löscht einen Beleg (der Mac, nachdem er ihn lokal abgelegt hat).
    func loeschen(id: String) async throws
}

/// Die Fehler der Cloud-Übertragung.
public enum CloudReceiptError: LocalizedError {
    /// Der Cloud-Container ist nicht erreichbar (z. B. ohne iCloud-Entitlement).
    case nichtVerfuegbar(String)
    /// Das Ablegen ist gescheitert.
    case ablegenFehlgeschlagen(String)
    /// Das Löschen ist gescheitert.
    case loeschenFehlgeschlagen(String)

    public var errorDescription: String? {
        switch self {
        case .nichtVerfuegbar(let reason): return reason
        case .ablegenFehlgeschlagen(let reason): return reason
        case .loeschenFehlgeschlagen(let reason): return reason
        }
    }
}

/// Der Mac: holt die Belege aus der Cloud und legt sie lokal ab.
///
/// Ein Cloud-Datensatz wird **erst gelöscht, wenn die lokale Ablage ihn
/// angenommen hat**. Schlägt die Ablage fehl, bleibt der Beleg in der Cloud —
/// nichts geht verloren.
public final class CloudReceiptInbox {
    private let store: CloudReceiptStore
    private let ablage: (Data, String) throws -> Void

    /// Wird aufgerufen, wenn ein Beleg angenommen wurde (Dateiname).
    public var onReceipt: ((String) -> Void)?
    /// Wird aufgerufen, wenn ein Beleg nicht angenommen werden konnte.
    public var onError: ((String) -> Void)?

    public init(store: CloudReceiptStore, ablage: @escaping (Data, String) throws -> Void) {
        self.store = store
        self.ablage = ablage
    }

    /// Holt alle wartenden Belege und gibt zurück, wie viele angenommen wurden.
    @discardableResult
    public func leeren() async -> Int {
        let belege: [CloudPendingReceipt]
        do {
            belege = try await store.wartendeBelege()
        } catch {
            onError?(error.localizedDescription)
            return 0
        }
        var angenommen = 0
        for beleg in belege {
            do {
                try ablage(beleg.image, beleg.name)
                try await store.loeschen(id: beleg.id)
                angenommen += 1
                onReceipt?(beleg.name)
            } catch {
                // Der Datensatz bleibt in der Cloud — der Beleg ist nicht verloren.
                onError?(error.localizedDescription)
            }
        }
        return angenommen
    }
}

/// Das iPhone: legt die wartenden Belege in der Cloud ab.
///
/// Erst wenn die Cloud den Beleg angenommen hat, meldet der Sender die Namen
/// zurück — das iPhone darf seine eigene Kopie dann löschen. Dieselbe Regel wie
/// im lokalen Weg.
public final class CloudReceiptSender {
    private let store: CloudReceiptStore
    private let wartend: () -> [(name: String, data: Data)]
    private let device: String

    /// Wird aufgerufen, wenn Belege in der Cloud liegen (Dateinamen).
    public var onSent: (([String]) -> Void)?
    /// Wird aufgerufen, wenn ein Beleg nicht abgelegt werden konnte.
    public var onError: ((String) -> Void)?

    public init(store: CloudReceiptStore, device: String = "",
                wartend: @escaping () -> [(name: String, data: Data)]) {
        self.store = store
        self.device = device
        self.wartend = wartend
    }

    /// Legt alle wartenden Belege ab und meldet die Namen der angenommenen.
    @discardableResult
    public func senden() async -> [String] {
        var gesendet: [String] = []
        for beleg in wartend() {
            do {
                try await store.ablegen(CloudPendingReceipt(name: beleg.name, image: beleg.data, device: device))
                gesendet.append(beleg.name)
            } catch {
                onError?(error.localizedDescription)
            }
        }
        if !gesendet.isEmpty { onSent?(gesendet) }
        return gesendet
    }
}
