import Foundation

/// Ein Belegbild, wie es aus Kamera, Datei oder Zwischenablage kommt.
/// Das Bild bleibt lokal: es reist nie in die Daten und nie nach GitHub.
public struct ReceiptImage: Equatable {
    public let data: Data
    public let mediaType: String
    public let fileName: String

    public init(data: Data, mediaType: String = "image/jpeg", fileName: String = "beleg.jpg") {
        self.data = data
        self.mediaType = mediaType
        self.fileName = fileName
    }
}

/// Eine aus dem Beleg gelesene Position.
public struct ExtractedPosition: Codable, Equatable {
    /// Der deutsche Produktname (aus fremdsprachigem Original uebersetzt).
    public var product: String
    /// Der Originaltext auf dem Beleg, falls vorhanden.
    public var originalName: String?
    /// Der Positionsbetrag in Cent.
    public var amountCents: Int
    /// Die Menge, falls erkennbar.
    public var quantity: Double?
    /// Der Einzelpreis in Cent, falls erkennbar.
    public var unitPriceCents: Int?
    /// Die Sprachkennung des Originaltexts, etwa "sq".
    public var language: String?
    /// Die Konfidenz der Auswertung zwischen 0 und 1.
    public var confidence: Double
    /// Ein unverbindlicher Kategorievorschlag aus dem Beleg.
    public var categoryHint: String?

    public init(product: String, originalName: String? = nil, amountCents: Int, quantity: Double? = nil,
                unitPriceCents: Int? = nil, language: String? = nil, confidence: Double = 1,
                categoryHint: String? = nil) {
        self.product = product
        self.originalName = originalName
        self.amountCents = amountCents
        self.quantity = quantity
        self.unitPriceCents = unitPriceCents
        self.language = language
        self.confidence = confidence
        self.categoryHint = categoryHint
    }
}

/// Das Ergebnis der Belegauswertung: Laden, Datum, Summe und die Positionen.
public struct ReceiptExtraction: Codable, Equatable {
    public var store: String
    /// Das Belegdatum als "YYYY-MM-DD", wenn auf dem Beleg lesbar.
    public var date: String?
    /// Die Belegsumme in Cent, wenn auf dem Beleg lesbar.
    public var totalCents: Int?
    public var currency: String
    /// Die erkannte Buchungsart: "expense" (Eingangsrechnung) oder "income"
    /// (Ausgangsrechnung). Fehlt sie, ist der Beleg eine Ausgabe.
    public var direction: String?
    public var positions: [ExtractedPosition]

    public init(store: String, date: String? = nil, totalCents: Int? = nil, currency: String = "EUR",
                direction: String? = nil, positions: [ExtractedPosition]) {
        self.store = store
        self.date = date
        self.totalCents = totalCents
        self.currency = currency
        self.direction = direction
        self.positions = positions
    }

    /// Die Summe der gelesenen Positionen in Cent.
    public var positionsTotalCents: Int {
        positions.reduce(0) { $0 + $1.amountCents }
    }
}
