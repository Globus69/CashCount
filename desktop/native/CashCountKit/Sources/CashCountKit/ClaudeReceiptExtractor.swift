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

        public init(endpoint: URL = URL(string: "https://api.anthropic.com/v1/messages")!,
                    model: String = ClaudeReceiptExtractor.defaultModel,
                    apiVersion: String = "2026-10-21",
                    maxTokens: Int = 4096) {
            self.endpoint = endpoint
            self.model = model
            self.apiVersion = apiVersion
            self.maxTokens = maxTokens
        }
    }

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
    - Ist ein Produktname nur schwer lesbar, nimmst du die lesbare Variante und senkst die "confidence".
    - Nicht lesbare Angaben (Datum, Summe) lässt du weg, statt sie zu raten.
    - Antworte ausschliesslich mit JSON: kein Text davor oder danach, keine Markdown-Fences.

    Die Antwort hat genau diese Form (die Werte sind nur ein Beispiel):
    {"store":"Markt","date":"2026-01-31","totalCents":1250,"currency":"EUR","direction":"expense",
     "positions":[{"product":"Produktname","originalName":"Originalname","amountCents":500,"quantity":2,"language":"en","confidence":0.8}]}

    - "store" ist der Laden, "date" der Tag als YYYY-MM-DD, "totalCents" die Belegsumme in Cent.
    - "direction" gehoert immer dazu: "expense" (Eingangsrechnung - der Kunde schuldet dem Laden)
      oder "income" (Ausgangsrechnung - das Geschaeft stellt dem Kunden eine Rechnung).
    - Jede lesbare Position auf dem Beleg gehoert in "positions" - die letzte genauso wie die erste,
      und es sind so viele, wie auf dem Beleg stehen. Die Werte im Beispiel sind NICHT die des Belegs.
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
    }

    private struct RawExtraction: Decodable {
        var store: String
        var date: String?
        var totalCents: Int?
        var currency: String?
        var direction: String?
        var positions: [RawPosition]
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
            let fallback = try makeRequest(image: image, key: clean, structured: false)
            let (fallbackData, fallbackResponse) = try await transport.send(fallback)
            return try parse(fallbackData, status: fallbackResponse.statusCode, response: fallbackResponse)
        }
        return try parse(data, status: response.statusCode, response: response)
    }

    private func makeRequest(image: ReceiptImage, key: String, structured: Bool) throws -> URLRequest {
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
                    ["type": "text", "text": ClaudeReceiptExtractor.prompt],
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

    private func mentionsFormat(_ data: Data) -> Bool {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let error = object["error"] as? [String: Any],
              let message = error["message"] as? String else { return false }
        let text = message.lowercased()
        return text.contains("format") || text.contains("output_config")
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
        var text: String?
        for block in content {
            guard let block = block as? [String: Any] else { continue }
            if (block["type"] as? String) == "thinking" { continue }
            if let value = block["text"] as? String, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                text = value
                break
            }
            if let input = block["input"], JSONSerialization.isValidJSONObject(input),
               let data = try? JSONSerialization.data(withJSONObject: input),
               let value = String(data: data, encoding: .utf8) {
                text = value
                break
            }
        }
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
                              categoryHint: position.categoryHint)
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
                                 positions: positions)
    }
}
