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
    /// Der Zweck (COICOP-Abteilung "01" bis "13") des Artikels, falls erkennbar.
    public var coicop: String?
    /// Die Einheit zur Menge: "piece", "kg", "g", "l" oder "ml".
    public var unit: String?
    /// Der MwSt.-Satz in Prozent (0 bis 100), wenn auf dem Beleg angegeben.
    public var vatRatePercent: Double?
    /// Der Rabatt auf diese Position in Cent (positiver Betrag).
    public var discountCents: Int?
    /// true bei einer Pfandposition; sonst nil.
    public var isDeposit: Bool?

    public init(product: String, originalName: String? = nil, amountCents: Int, quantity: Double? = nil,
                unitPriceCents: Int? = nil, language: String? = nil, confidence: Double = 1,
                categoryHint: String? = nil, unit: String? = nil, vatRatePercent: Double? = nil,
                discountCents: Int? = nil, isDeposit: Bool? = nil, coicop: String? = nil) {
        self.product = product
        self.originalName = originalName
        self.amountCents = amountCents
        self.quantity = quantity
        self.unitPriceCents = unitPriceCents
        self.language = language
        self.confidence = confidence
        self.categoryHint = categoryHint
        self.unit = unit
        self.vatRatePercent = vatRatePercent
        self.discountCents = discountCents
        self.isDeposit = isDeposit
        self.coicop = coicop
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
    /// Vorschlag fuer die Art des Geschaefts: eine ID der Startliste (ClaudeReceiptExtractor.storeTypes).
    public var storeType: String?
    public var positions: [ExtractedPosition]
    /// Die Uhrzeit vom Bon als "HH:MM".
    public var time: String?
    /// Die Anschrift des Geschaefts vom Bon.
    public var address: String?
    /// Die Zahlart: "cash", "card" oder "other".
    public var paymentMethod: String?
    /// Die Bon- oder Belegnummer.
    public var receiptNumber: String?
    /// Die enthaltene MwSt. gesamt in Cent.
    public var vatCents: Int?
    /// Die Rabatte gesamt in Cent (positiver Betrag).
    public var discountCents: Int?
    /// Das Pfand gesamt in Cent (positiver Betrag).
    public var depositCents: Int?

    public init(store: String, date: String? = nil, totalCents: Int? = nil, currency: String = "EUR",
                direction: String? = nil, storeType: String? = nil, positions: [ExtractedPosition],
                time: String? = nil, address: String? = nil, paymentMethod: String? = nil,
                receiptNumber: String? = nil, vatCents: Int? = nil, discountCents: Int? = nil,
                depositCents: Int? = nil) {
        self.store = store
        self.date = date
        self.totalCents = totalCents
        self.currency = currency
        self.direction = direction
        self.storeType = storeType
        self.positions = positions
        self.time = time
        self.address = address
        self.paymentMethod = paymentMethod
        self.receiptNumber = receiptNumber
        self.vatCents = vatCents
        self.discountCents = discountCents
        self.depositCents = depositCents
    }

    /// Die Summe der gelesenen Positionen in Cent.
    public var positionsTotalCents: Int {
        positions.reduce(0) { $0 + $1.amountCents }
    }
}
