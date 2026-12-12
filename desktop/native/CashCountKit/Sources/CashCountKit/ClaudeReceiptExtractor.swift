import Foundation

/// Der Transport der Auswertung. Die echte Implementierung nutzt URLSession;
/// Tests und Probelauf koennen eine gemockte Antwort setzen.
public protocol ReceiptTransport {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

extension URLSession: ReceiptTransport {
    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw ReceiptExtractionError.invalidResponse("keine HTTP-Antwort")
        }
        return (data, http)
    }
}

/// Die Auswertung eines Belegs mit der Claude-API.
/// Der API-Aufruf laeuft ausschliesslich hier in Swift, nie im WebView.
/// Das Ergebnis ist eine reine Datentruktur: der Host schickt sie an den
/// Pruefbildschirm, der JavaScript-Kern bucht daraus die Buchungen.
public struct ClaudeReceiptExtractor: ReceiptExtractor {
    /// Das Standardmodell der Auswertung. Anthropic hat `claude-sonnet-4-5`
    /// abgeschaltet; ein abgeschaltetes Modell liefert einen API-Fehler.
    /// Der Name steht in der Konfiguration und laesst sich in der Mac-Huelle
    /// umstellen (Einstellungen des Systems, kein Geheimnis).
    public static let defaultModel = "claude-sonnet-5-5"

    public struct Configuration {
        public var endpoint: URL
        public var model: String
        public var apiVersion: String
        public var maxTokens: Int
        /// Diagnose ohne Betraege, Keys und Bilddaten: meldet, ob der strukturierte
        /// Weg oder der Rueckfall lief, und wie viele Positionen einen Originaltext haben.
        public var onDiagnostic: ((String) -> Void)?

        /// 16000 statt 4096: das Modell denkt standardmaessig adaptiv, Denk-Tokens
        /// zaehlen zu max_tokens - bei 4096 wurde die Antwort abgeschnitten.
        public init(endpoint: URL = URL(string: "https://api.anthropic.com/v1/messages")!,
                    model: String = ClaudeReceiptExtractor.defaultModel,
                    apiVersion: String = "2026-10-21",
                    maxTokens: Int = 16000,
                    onDiagnostic: ((String) -> Void)? = nil) {
            self.endpoint = endpoint
            self.model = model
            self.apiVersion = apiVersion
            self.maxTokens = maxTokens
            self.onDiagnostic = onDiagnostic
        }
    }

    /// Die feste Startliste der Geschaeftsarten (ID, deutsche Bedeutung).
    /// Einzige Quelle fuer Prompt, Schema und Pruefung; gleich mit STORE_TYPES in desktop/core/catalog.mjs.
    public static let storeTypeList: [(id: String, name: String)] = [
        ("supermarket", "Supermarkt"), ("discounter", "Discounter"), ("bakery", "Bäckerei"),
        ("butcher", "Metzgerei"), ("market", "Markt/Wochenmarkt"), ("drugstore", "Drogerie"),
        ("pharmacy", "Apotheke"), ("restaurant", "Restaurant"), ("cafe", "Café"),
        ("fastfood", "Imbiss/Fast Food"), ("bar", "Bar/Kneipe"), ("gasstation", "Tankstelle"),
        ("kiosk", "Kiosk"), ("clothing", "Bekleidung"), ("electronics", "Elektronik"),
        ("hardware", "Baumarkt"), ("furniture", "Möbel/Einrichtung"), ("books", "Bücher/Schreibwaren"),
        ("online", "Onlinehandel"), ("transport", "Verkehr/Tickets"), ("health", "Arzt/Gesundheit"),
        ("services", "Dienstleistung"), ("other", "Sonstiges"),
    ]

    /// Nur die IDs der Startliste.
    public static let storeTypes: [String] = storeTypeList.map { $0.id }

    /// Die Anweisung an das Modell: lesen, uebersetzen, als JSON antworten.
    public static let prompt = """
    Du liest das Foto eines Kassenbelegs. Ermittle den Laden, das Datum, die Belegsumme und jede Position.

    Regeln:
    - Jede Zeile auf dem Beleg ist eine eigene Position - auch wenn dasselbe Produkt mehrmals vorkommt. Fasse nichts zusammen; das macht die Oberflaeche.
    - "originalName" gehoert zu JEDER Position und enthaelt den Text der Zeile exakt so, wie er auf dem Beleg steht: mit Abkuerzungen, Gross-/Kleinschreibung und Schreibweise, ohne Preis. Auch bei deutschen Produktnamen. Nichts korrigieren, nichts uebersetzen.
    - "product" ist ein gut lesbarer, ausgeschriebener deutscher Produktname. Loese typische Bon-Abkuerzungen auf, zum Beispiel "BIO VOLLM. 3,8%" wird "Bio-Vollmilch 3,8 %". Fremdsprachige Produktnamen uebersetzt du ins Deutsche; die Sprachkennung steht in "language" (etwa "sq" fuer Albanisch, "en" fuer Englisch).
    - Erfinde nichts: Ist eine Abkuerzung oder ein Name unklar, bleibe nah am Original und senke die "confidence".
    - Der Betrag steht in Cent in "amountCents", die Menge in "quantity", wenn sie auf dem Beleg steht.
    - Du erkennst die Art der Rechnung: eine Rechnung, die der Kunde dem Laden schuldet, ist eine Eingangsrechnung ("direction": "expense"); eine Rechnung, die das Geschaeft dem Kunden ausstellt, ist eine Ausgangsrechnung ("direction": "income").
    - "coicop" ist die COICOP-Abteilung des Artikels als zweistelliger Code "01" bis "13" (01 Nahrungsmittel und alkoholfreie Getraenke, 02 Alkohol und Tabak, 03 Bekleidung, 04 Wohnen und Energie, 05 Hausrat, 06 Gesundheit, 07 Verkehr, 08 Kommunikation, 09 Freizeit und Kultur, 10 Bildung, 11 Gastronomie und Beherbergung, 12 Versicherungen und Finanzen, 13 Koerperpflege und sonstige Waren). Nur setzen, wenn der Artikel klar zuzuordnen ist.
    - Ist ein Produktname nur schwer lesbar, nimmst du die lesbare Variante und senkst die "confidence".
    - Nicht lesbare Angaben (Datum, Summe) lässt du weg, statt sie zu raten.
    - Antworte ausschliesslich mit JSON: kein Text davor oder danach, keine Markdown-Fences.

    Die Antwort hat genau diese Form (die Werte sind nur ein Beispiel):
    {"store":"Markt","storeType":"market","date":"2026-01-31","totalCents":1250,"currency":"EUR","direction":"expense",
     "time":"14:32","address":"Hauptstr. 1, 12345 Musterstadt","paymentMethod":"card","receiptNumber":"0123/45","vatCents":200,"discountCents":50,"depositCents":25,
     "positions":[{"product":"Produktname","originalName":"Originalname","amountCents":500,"quantity":2,"unit":"piece","vatRatePercent":19,"discountCents":50,"language":"en","confidence":0.8},
                  {"product":"Pfand","originalName":"PFAND","amountCents":25,"isDeposit":true}]}

    - "store" ist der Laden, "date" der Tag als YYYY-MM-DD, "totalCents" die Belegsumme in Cent.
    - "direction" gehoert immer dazu: "expense" (Eingangsrechnung - der Kunde schuldet dem Laden)
      oder "income" (Ausgangsrechnung - das Geschaeft stellt dem Kunden eine Rechnung).
    - Jede lesbare Position auf dem Beleg gehoert in "positions" - die letzte genauso wie die erste,
      und es sind so viele, wie auf dem Beleg stehen. Die Werte im Beispiel sind NICHT die des Belegs.
    - Weitere Angaben, nur wenn sie auf dem Bon stehen (nichts raten, sonst weglassen):
      "time" die Uhrzeit als HH:MM, "address" die Anschrift des Geschaefts, "paymentMethod" die Zahlart
      ("cash" bar, "card" Karte, "other" sonst), "receiptNumber" die Bon- oder Belegnummer,
      "vatCents" die enthaltene MwSt. gesamt in Cent, "discountCents" die Rabatte gesamt und "depositCents"
      das Pfand gesamt, beides als positive Centbetraege.
    - Je Position, wenn angegeben: "unit" die Einheit zur Menge ("piece", "kg", "g", "l" oder "ml"),
      "vatRatePercent" der MwSt.-Satz in Prozent (zum Beispiel 7 oder 19), "discountCents" der Rabatt
      auf die Position als positiver Centbetrag, "isDeposit": true bei einer Pfandzeile.
    - "storeType": die Art des Geschaefts, genau eine dieser IDs (deutsche Bedeutung in Klammern): \(storeTypeList.map { "\($0.id) (\($0.name))" }.joined(separator: ", ")). Im Zweifel "other". Keine andere ID erfinden.
    - Fehlt eine Angabe, lasse das Feld weg - schreibe kein null und keine leere Liste. Ausnahme: "originalName" steht immer da.
    """

    /// Das Schema der strukturierten Ausgabe.
    public static let schema: [String: Any] = [
        "type": "object",
        // Die strukturierte Ausgabe verlangt additionalProperties: false fuer
        // jedes Objekt - ohne das weist die API das Schema zurueck.
        "additionalProperties": false,
        "properties": [
            "store": ["type": "string"],
            "date": ["type": "string"],
            "totalCents": ["type": "integer"],
            "currency": ["type": "string"],
            "direction": ["type": "string", "enum": ["expense", "income"]],
            "storeType": ["type": "string", "enum": storeTypes],
            "time": ["type": "string"],
            "address": ["type": "string"],
            "paymentMethod": ["type": "string", "enum": ["cash", "card", "other"]],
            "receiptNumber": ["type": "string"],
            "vatCents": ["type": "integer"],
            "discountCents": ["type": "integer"],
            "depositCents": ["type": "integer"],
            "positions": [
                "type": "array",
                "items": [
                    "type": "object",
                    "additionalProperties": false,
                    "properties": [
                        "product": ["type": "string"],
                        "originalName": ["type": "string"],
                        "amountCents": ["type": "integer"],
                        "quantity": ["type": "number"],
                        "unitPriceCents": ["type": "integer"],
                        "language": ["type": "string"],
                        "confidence": ["type": "number"],
                        "categoryHint": ["type": "string"],
                        "coicop": ["type": "string", "enum": ["01", "02", "03", "04", "05", "06", "07",
                                                              "08", "09", "10", "11", "12", "13"]],
                        "unit": ["type": "string", "enum": ["piece", "kg", "g", "l", "ml"]],
                        "vatRatePercent": ["type": "number"],
                        "discountCents": ["type": "integer"],
                        "isDeposit": ["type": "boolean"],
                    ],
                    "required": ["product", "originalName", "amountCents"],
                ],
            ],
        ],
        // Die Buchungsart gehoert immer dazu: sie entscheidet, ob Ausgaben oder
        // Einnahmen entstehen. Ohne sie waere der Beleg nicht buchbar.
        "required": ["store", "positions", "direction"],
    ]

    private struct RawPosition: Decodable {
        var product: String
        var originalName: String?
        var amountCents: Int
        var quantity: Double?
        var unitPriceCents: Int?
        var language: String?
        var confidence: Double?
        var categoryHint: String?
        var coicop: String?
        var unit: String?
        var vatRatePercent: Double?
        var discountCents: Int?
        var isDeposit: Bool?
    }

    private struct RawExtraction: Decodable {
        var store: String
        var date: String?
        var totalCents: Int?
        var currency: String?
        var direction: String?
        var storeType: String?
        var positions: [RawPosition]
        var time: String?
        var address: String?
        var paymentMethod: String?
        var receiptNumber: String?
        var vatCents: Int?
        var discountCents: Int?
        var depositCents: Int?
    }

    /// Text trimmen und kuerzen; leer wird zu nil.
    private static func cleanText(_ value: String?, max: Int) -> String? {
        guard let value else { return nil }
        let text = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : String(text.prefix(max))
    }

    /// Nur "HH:MM" von 00:00 bis 23:59.
    private static func cleanTime(_ value: String?) -> String? {
        guard let text = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              text.range(of: "^([01][0-9]|2[0-3]):[0-5][0-9]$", options: .regularExpression) != nil else { return nil }
        return text
    }

    /// Centbetrag nur, wenn nicht negativ.
    private static func cleanCents(_ value: Int?) -> Int? {
        guard let value, value >= 0 else { return nil }
        return value
    }

    /// Die erlaubten Zweck-Codes (COICOP-Abteilungen).
    static let coicopCodes: Set<String> = Set((1...13).map { String(format: "%02d", $0) })

    /// Satz 0 bis 100, auf hoechstens zwei Nachkommastellen gerundet.
    private static func cleanRate(_ value: Double?) -> Double? {
        guard let value, value.isFinite, value >= 0, value <= 100 else { return nil }
        return (value * 100).rounded() / 100
    }

    private let configuration: Configuration
    private let transport: ReceiptTransport
    private let keyProvider: () throws -> String

    public init(keyProvider: @escaping () throws -> String,
                transport: ReceiptTransport = URLSession.shared,
                configuration: Configuration = Configuration()) {
        self.keyProvider = keyProvider
        self.transport = transport
        self.configuration = configuration
    }

    public func extract(_ image: ReceiptImage) async throws -> ReceiptExtraction {
        let key: String
        do {
            key = try keyProvider()
        } catch {
            throw ReceiptExtractionError.missingAPIKey
        }
        let clean = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { throw ReceiptExtractionError.missingAPIKey }

        let request = try makeRequest(image: image, key: clean, structured: true)
        let (data, response): (Data, HTTPURLResponse)
        do {
            (data, response) = try await transport.send(request)
        } catch let error as URLError {
            switch error.code {
            case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .timedOut:
                throw ReceiptExtractionError.offline
            default:
                throw ReceiptExtractionError.apiError(status: 0, message: error.localizedDescription)
            }
        } catch let error as ReceiptExtractionError {
            throw error
        } catch {
            throw ReceiptExtractionError.apiError(status: 0, message: error.localizedDescription)
        }

        // Aeltere Modelle kennen die strukturierte Ausgabe nicht: dann ohne "format" erneut.
        if response.statusCode == 400 && mentionsFormat(data) {
            configuration.onDiagnostic?("Rueckfall ohne Schema: " + ClaudeReceiptExtractor.shortMessage(data))
            let fallback = try makeRequest(image: image, key: clean, structured: false)
            let (fallbackData, fallbackResponse) = try await transport.send(fallback)
            var result = try parse(fallbackData, status: fallbackResponse.statusCode, response: fallbackResponse)
            // Ohne Schema fehlt der Originaltext oft: genau eine Nachforderung.
            if result.positions.contains(where: { ($0.originalName ?? "").isEmpty }) {
                result = await completeOriginalNames(result, image: image, key: clean)
            }
            reportOriginalNames(result)
            return result
        }
        let result = try parse(data, status: response.statusCode, response: response)
        if response.statusCode == 200 { configuration.onDiagnostic?("strukturiert") }
        reportOriginalNames(result)
        return result
    }

    private func reportOriginalNames(_ result: ReceiptExtraction) {
        let filled = result.positions.filter { !($0.originalName ?? "").isEmpty }.count
        configuration.onDiagnostic?("Originaltext \(filled)/\(result.positions.count) Positionen")
    }

    /// Die API-Fehlermeldung, auf 200 Zeichen gekuerzt (ohne Betraege oder Keys).
    private static func shortMessage(_ data: Data) -> String {
        let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])
            .flatMap { ($0?["error"] as? [String: Any])?["message"] as? String } ?? ""
        return String(message.prefix(200))
    }

    /// Die Nachforderung im Rueckfall: gleiches Bild, ohne Schema, nur die
    /// Originaltexte in der Reihenfolge der Produktliste. Uebernommen wird nur
    /// bei exakt passender Anzahl; scheitert sie, bleibt das Hauptergebnis.
    private func completeOriginalNames(_ result: ReceiptExtraction, image: ReceiptImage, key: String) async -> ReceiptExtraction {
        let list = result.positions.enumerated().map { "\($0.offset + 1). \($0.element.product)" }.joined(separator: "\n")
        let text = """
        Du siehst das Foto eines Kassenbelegs. Diese Positionen wurden daraus gelesen:
        \(list)

        Gib fuer jede Position den Text der Zeile exakt so zurueck, wie er auf dem Beleg steht: mit Abkuerzungen, Gross-/Kleinschreibung und Schreibweise, ohne Preis. Nichts korrigieren, nichts uebersetzen.
        Antworte ausschliesslich mit JSON in der Reihenfolge der Liste, genau \(result.positions.count) Eintraege, kein Text davor oder danach:
        {"originalNames":["...", "..."]}
        """
        do {
            let request = try makeRequest(image: image, key: key, structured: false, text: text)
            let (data, response) = try await transport.send(request)
            guard (200..<300).contains(response.statusCode),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let content = object["content"] as? [Any],
                  let answer = firstText(in: content) else { return result }
            for candidate in jsonCandidates(from: answer) {
                guard let json = candidate.data(using: .utf8),
                      let names = try? JSONDecoder().decode(OriginalNames.self, from: json) else { continue }
                guard names.originalNames.count == result.positions.count else { return result }
                var merged = result
                for index in merged.positions.indices where (merged.positions[index].originalName ?? "").isEmpty {
                    let name = names.originalNames[index].trimmingCharacters(in: .whitespacesAndNewlines)
                    if !name.isEmpty { merged.positions[index].originalName = name }
                }
                return merged
            }
        } catch {
            return result
        }
        return result
    }

    private struct OriginalNames: Decodable {
        var originalNames: [String]
    }

    /// Der erste nicht leere Text oder das erste JSON-Objekt der Antwortbloecke.
    private func firstText(in content: [Any]) -> String? {
        for block in content {
            guard let block = block as? [String: Any] else { continue }
            if (block["type"] as? String) == "thinking" { continue }
            if let value = block["text"] as? String, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return value
            }
            if let input = block["input"], JSONSerialization.isValidJSONObject(input),
               let data = try? JSONSerialization.data(withJSONObject: input),
               let value = String(data: data, encoding: .utf8) {
                return value
            }
        }
        return nil
    }

    private func makeRequest(image: ReceiptImage, key: String, structured: Bool, text: String = ClaudeReceiptExtractor.prompt) throws -> URLRequest {
        var request = URLRequest(url: configuration.endpoint)
        request.httpMethod = "POST"
        request.setValue(key, forHTTPHeaderField: "x-api-key")
        request.setValue(configuration.apiVersion, forHTTPHeaderField: "anthropic-version")
        request.setValue("application/json", forHTTPHeaderField: "content-type")

        var payload: [String: Any] = [
            "model": configuration.model,
            "max_tokens": configuration.maxTokens,
            "messages": [[
                "role": "user",
                "content": [
                    ["type": "image", "source": ["type": "base64", "media_type": image.mediaType, "data": image.data.base64EncodedString()]],
                    ["type": "text", "text": text],
                ],
            ]],
        ]
        if structured {
            // Die strukturierte Ausgabe liegt in output_config.format. Der frueher
            // verwandte Parameter "format" wird von der API abgewiesen.
            payload["output_config"] = ["format": ["type": "json_schema", "schema": ClaudeReceiptExtractor.schema]]
        }
        request.httpBody = try JSONSerialization.data(withJSONObject: payload)
        return request
    }

    /// Liest das Ergebnis aus dem Text des Modells. Markdown-Fences und ein
    /// vorangestellter Satz sind moeglich - beides wird abgeschnitten, danach
    /// muss das JSON zur Form passen.
    private func decodeExtraction(from text: String) -> RawExtraction? {
        for candidate in jsonCandidates(from: text) {
            guard let data = candidate.data(using: .utf8) else { continue }
            if let raw = try? JSONDecoder().decode(RawExtraction.self, from: data) { return raw }
        }
        return nil
    }

    /// Die moeglichen JSON-Ausschnitte des Textes: der Text selbst, der Text
    /// ohne Markdown-Fences und das erste JSON-Objekt darin.
    private func jsonCandidates(from text: String) -> [String] {
        let cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
        var candidates: [String] = [cleaned]
        if cleaned.hasPrefix("```") {
            var inner = String(cleaned.dropFirst(3))
            if inner.lowercased().hasPrefix("json") { inner = String(inner.dropFirst(4)) }
            if let end = inner.range(of: "```") { inner = String(inner[inner.startIndex..<end.lowerBound]) }
            candidates.insert(inner.trimmingCharacters(in: .whitespacesAndNewlines), at: 0)
        }
        if let start = cleaned.firstIndex(of: "{"), let end = cleaned.lastIndex(of: "}"), start < end {
            candidates.append(String(cleaned[start...end]))
        }
        return candidates
    }

    /// Loest den Rueckfall ohne Schema nur aus, wenn die Meldung die strukturierte
    /// Ausgabe selbst beanstandet: "output_config" oder "json_schema" im Text, oder
    /// "format" zusammen mit einem Hinweis auf einen unbekannten/nicht unterstuetzten
    /// Parameter. Meldungen zu Bildern ("image", "media type", "base64" ...) loesen
    /// ihn nie aus - ein anderes Bildformat wird mit dem Rueckfall nicht besser.
    private func mentionsFormat(_ data: Data) -> Bool {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let error = object["error"] as? [String: Any],
              let message = error["message"] as? String else { return false }
        let text = message.lowercased()
        if text.contains("output_config") || text.contains("json_schema") { return true }
        guard text.contains("format") else { return false }
        let imageWords = ["image", "media type", "media_type", "base64", "jpeg", "jpg", "png", "gif", "webp"]
        if imageWords.contains(where: { text.contains($0) }) { return false }
        let unsupportedWords = ["extra inputs", "unknown", "unsupported", "not supported", "not permitted",
                                "unrecognized", "unexpected"]
        return unsupportedWords.contains(where: { text.contains($0) })
    }

    private func parse(_ data: Data, status: Int, response: HTTPURLResponse) throws -> ReceiptExtraction {
        guard (200..<300).contains(status) else {
            let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])
                .flatMap { ($0?["error"] as? [String: Any])?["message"] as? String } ?? ""
            switch status {
            case 401, 403:
                throw ReceiptExtractionError.invalidAPIKey
            case 429:
                let retry = response.value(forHTTPHeaderField: "retry-after").flatMap { TimeInterval($0.trimmingCharacters(in: .whitespaces)) }
                throw ReceiptExtractionError.rateLimited(retryAfter: retry)
            default:
                throw ReceiptExtractionError.apiError(status: status, message: message)
            }
        }
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let content = object["content"] as? [Any] else {
            throw ReceiptExtractionError.invalidResponse("kein Inhalt")
        }
        // Abgeschnittene oder verweigerte Antworten sagen es deutlich, statt als
        // "nicht zum Schema passend" zu erscheinen.
        switch object["stop_reason"] as? String {
        case "max_tokens":
            throw ReceiptExtractionError.invalidResponse("die Antwort wurde abgeschnitten (max_tokens)")
        case "refusal":
            throw ReceiptExtractionError.invalidResponse("das Modell hat die Auswertung abgelehnt (refusal)")
        default:
            break
        }
        let text = firstText(in: content)
        guard let text else { throw ReceiptExtractionError.invalidResponse("kein Textblock mit dem Ergebnis") }
        guard let raw = decodeExtraction(from: text) else {
            throw ReceiptExtractionError.invalidResponse("die Antwort passt nicht zum Schema")
        }
        let positions = raw.positions.map { position in
            ExtractedPosition(product: position.product.trimmingCharacters(in: .whitespacesAndNewlines),
                              originalName: position.originalName,
                              amountCents: position.amountCents,
                              quantity: position.quantity,
                              unitPriceCents: position.unitPriceCents,
                              language: position.language,
                              confidence: position.confidence ?? 1,
                              categoryHint: position.categoryHint,
                              unit: position.unit.flatMap { ["piece", "kg", "g", "l", "ml"].contains($0) ? $0 : nil },
                              vatRatePercent: ClaudeReceiptExtractor.cleanRate(position.vatRatePercent),
                              discountCents: ClaudeReceiptExtractor.cleanCents(position.discountCents),
                              isDeposit: position.isDeposit == true ? true : nil,
                              coicop: position.coicop.flatMap { ClaudeReceiptExtractor.coicopCodes.contains($0) ? $0 : nil })
        }
        guard !positions.isEmpty else {
            throw ReceiptExtractionError.invalidResponse("auf dem Beleg wurde keine Position gelesen")
        }
        // Die Buchungsart wird nur uebernommen, wenn sie eine der beiden erlaubten ist.
        let direction: String? = raw.direction == "income" ? "income" : (raw.direction == "expense" ? "expense" : nil)
        return ReceiptExtraction(store: raw.store.trimmingCharacters(in: .whitespacesAndNewlines),
                                 date: raw.date,
                                 totalCents: raw.totalCents,
                                 currency: raw.currency ?? "EUR",
                                 direction: direction,
                                 storeType: raw.storeType.flatMap { ClaudeReceiptExtractor.storeTypes.contains($0) ? $0 : nil },
                                 positions: positions,
                                 time: ClaudeReceiptExtractor.cleanTime(raw.time),
                                 address: ClaudeReceiptExtractor.cleanText(raw.address, max: 200),
                                 paymentMethod: raw.paymentMethod.flatMap { ["cash", "card", "other"].contains($0) ? $0 : nil },
                                 receiptNumber: ClaudeReceiptExtractor.cleanText(raw.receiptNumber, max: 60),
                                 vatCents: ClaudeReceiptExtractor.cleanCents(raw.vatCents),
                                 discountCents: ClaudeReceiptExtractor.cleanCents(raw.discountCents),
                                 depositCents: ClaudeReceiptExtractor.cleanCents(raw.depositCents))
    }
}
