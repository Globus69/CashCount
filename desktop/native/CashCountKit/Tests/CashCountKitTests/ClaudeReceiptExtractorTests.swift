import XCTest
@testable import CashCountKit

/// Die Auswertung mit gemockter API-Antwort: der Aufruf laeuft in Swift, die
/// Antwort wird nicht interpretiert, sondern geprueft.
final class ClaudeReceiptExtractorTests: XCTestCase {

    final class MockTransport: ReceiptTransport {
        var responses: [(Data, HTTPURLResponse)] = []
        var requests: [URLRequest] = []
        var failure: Error?

        func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
            requests.append(request)
            if let failure { throw failure }
            guard !responses.isEmpty else {
                throw ReceiptExtractionError.invalidResponse("keine Antwort hinterlegt")
            }
            return responses.removeFirst()
        }
    }

    private func response(_ json: String, status: Int = 200, headers: [String: String] = [:]) -> (Data, HTTPURLResponse) {
        let url = URL(string: "https://api.anthropic.com/v1/messages")!
        let http = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        return (Data(json.utf8), http)
    }

    private func extractor(_ transport: MockTransport, key: String = "sk-test") -> ClaudeReceiptExtractor {
        ClaudeReceiptExtractor(keyProvider: { key }, transport: transport)
    }

    private let image = ReceiptImage(data: Data([0xFF, 0xD8, 0xFF, 0x00]), mediaType: "image/jpeg", fileName: "beleg.jpg")

    func testLiestDiePositionenEinesBelegs() async throws {
        let inner = """
        {"store":"Lidl","date":"2026-03-10","totalCents":158,"currency":"EUR","positions":[{"product":"Milch","originalName":"Qumesht 1L","amountCents":129,"quantity":1,"language":"sq","confidence":0.92},{"product":"Brot","amountCents":29,"confidence":0.8}]}
        """
        let payload = "{\"content\":[{\"type\":\"text\",\"text\":\"" + inner.replacingOccurrences(of: "\"", with: "\\\"") + "\"}]}"
        let transport = MockTransport()
        transport.responses = [response(payload)]
        let result = try await extractor(transport).extract(image)
        XCTAssertEqual(result.store, "Lidl")
        XCTAssertEqual(result.date, "2026-03-10")
        XCTAssertEqual(result.totalCents, 158)
        XCTAssertEqual(result.positions.count, 2)
        XCTAssertEqual(result.positions[0].product, "Milch")
        XCTAssertEqual(result.positions[0].originalName, "Qumesht 1L")
        XCTAssertEqual(result.positions[0].amountCents, 129)
        XCTAssertEqual(result.positions[0].language, "sq")
        XCTAssertEqual(result.positions[0].confidence, 0.92)
        XCTAssertEqual(result.positionsTotalCents, 158)
    }

    func testSchicktDasBildUndDieStrukturAusgabe() async throws {
        let transport = MockTransport()
        transport.responses = [response("{\"content\":[{\"type\":\"text\",\"text\":\"{\\\"store\\\":\\\"Lidl\\\",\\\"positions\\\":[{\\\"product\\\":\\\"Milch\\\",\\\"amountCents\\\":129}]}\"}]}")]
        _ = try await extractor(transport).extract(image)
        let request = try XCTUnwrap(transport.requests.first)
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "x-api-key"), "sk-test")
        XCTAssertNotNil(request.value(forHTTPHeaderField: "anthropic-version"))
        let body = try XCTUnwrap(request.httpBody)
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        let outputConfig = try XCTUnwrap(json["output_config"] as? [String: Any])
        let format = try XCTUnwrap(outputConfig["format"] as? [String: Any])
        XCTAssertEqual(format["type"] as? String, "json_schema")
        XCTAssertNotNil(format["schema"])
        XCTAssertEqual(json["model"] as? String, ClaudeReceiptExtractor.defaultModel)
    }

    func testLiestEineAntwortMitMarkdownFences() async throws {
        let inner = #"""
        ```json
        {"store":"Lidl","totalCents":158,"positions":[{"product":"Milch","amountCents":129}]}
        ```
        """#
        let object: [String: Any] = ["content": [["type": "text", "text": inner]]]
        let payload = String(data: try JSONSerialization.data(withJSONObject: object), encoding: .utf8)!
        let transport = MockTransport()
        transport.responses = [response(payload)]
        let result = try await extractor(transport).extract(image)
        XCTAssertEqual(result.store, "Lidl")
        XCTAssertEqual(result.totalCents, 158)
        XCTAssertEqual(result.positions.count, 1)
    }

    func testLiestEinenVorgesetztenSatzVorDemJson() async throws {
        let inner = "Hier ist das Ergebnis: {\"store\":\"Lidl\",\"totalCents\":158,\"positions\":[{\"product\":\"Milch\",\"amountCents\":129}]}"
        let object: [String: Any] = ["content": [["type": "text", "text": inner]]]
        let payload = String(data: try JSONSerialization.data(withJSONObject: object), encoding: .utf8)!
        let transport = MockTransport()
        transport.responses = [response(payload)]
        let result = try await extractor(transport).extract(image)
        XCTAssertEqual(result.store, "Lidl")
        XCTAssertEqual(result.positions.first?.product, "Milch")
    }

    func testDasModellIstEinstellbar() async throws {
        let inner = #"{"store":"Lidl","positions":[{"product":"Milch","amountCents":129}]}"#
        let object: [String: Any] = ["content": [["type": "text", "text": inner]]]
        let payload = String(data: try JSONSerialization.data(withJSONObject: object), encoding: .utf8)!
        let transport = MockTransport()
        transport.responses = [response(payload)]
        let extractor = ClaudeReceiptExtractor(keyProvider: { "sk-test" }, transport: transport,
                                              configuration: ClaudeReceiptExtractor.Configuration(model: "claude-haiku-5-5"))
        _ = try await extractor.extract(image)
        let request = try XCTUnwrap(transport.requests.first)
        let body = try XCTUnwrap(request.httpBody)
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        XCTAssertEqual(json["model"] as? String, "claude-haiku-5-5")
    }

    func testDasSchemaErlaubtKeineZusatzfelder() throws {
        // Ohne additionalProperties: false weist die API das Schema zurueck.
        let schema = ClaudeReceiptExtractor.schema
        XCTAssertEqual(schema["additionalProperties"] as? Bool, false)
        let required = schema["required"] as? [String] ?? []
        XCTAssertTrue(required.contains("direction"), "die Buchungsart gehoert immer dazu")
        let properties = schema["properties"] as? [String: Any] ?? [:]
        let positions = properties["positions"] as? [String: Any] ?? [:]
        let items = positions["items"] as? [String: Any] ?? [:]
        XCTAssertEqual(items["additionalProperties"] as? Bool, false)
    }

    func testOhneKeyWirdNichtGefragt() async {
        let transport = MockTransport()
        let extractor = ClaudeReceiptExtractor(keyProvider: { throw ReceiptKeychainError.empty }, transport: transport)
        do {
            _ = try await extractor.extract(image)
            XCTFail("ohne Key darf keine Anfrage laufen")
        } catch let error as ReceiptExtractionError {
            XCTAssertEqual(error.queueReason, "kein Key")
            XCTAssertFalse(error.isRetryable)
        } catch {
            XCTFail("unerwarteter Fehler: \(error)")
        }
        XCTAssertTrue(transport.requests.isEmpty)
    }

    func testAbgelehnterKeyWirdGemeldet() async {
        let transport = MockTransport()
        transport.responses = [response("{\"error\":{\"message\":\"invalid x-api-key\"}}", status: 401)]
        do {
            _ = try await extractor(transport).extract(image)
            XCTFail("401 muss ein Fehler sein")
        } catch let error as ReceiptExtractionError {
            XCTAssertEqual(error.queueReason, "Key abgelehnt")
        } catch {
            XCTFail("unerwarteter Fehler: \(error)")
        }
    }

    func testLimitWirdGemeldet() async {
        let transport = MockTransport()
        transport.responses = [response("{\"error\":{\"message\":\"rate limit\"}}", status: 429, headers: ["retry-after": "30"])]
        do {
            _ = try await extractor(transport).extract(image)
            XCTFail("429 muss ein Fehler sein")
        } catch let error as ReceiptExtractionError {
            XCTAssertEqual(error.queueReason, "Limit")
            XCTAssertTrue(error.isRetryable)
            if case .rateLimited(let retryAfter) = error {
                XCTAssertEqual(retryAfter, 30)
            } else {
                XCTFail("falscher Fehler: \(error)")
            }
        } catch {
            XCTFail("unerwarteter Fehler: \(error)")
        }
    }

    func testOfflineBleibtInDerWarteschlange() async {
        let transport = MockTransport()
        transport.failure = URLError(.notConnectedToInternet)
        do {
            _ = try await extractor(transport).extract(image)
            XCTFail("offline muss ein Fehler sein")
        } catch let error as ReceiptExtractionError {
            XCTAssertEqual(error.queueReason, "offline")
            XCTAssertTrue(error.isRetryable)
        } catch {
            XCTFail("unerwarteter Fehler: \(error)")
        }
    }

    func testUnbrauchbareAntwortWirdGemeldet() async {
        let transport = MockTransport()
        transport.responses = [response("{\"content\":[{\"type\":\"text\",\"text\":\"kein json\"}]}")]
        do {
            _ = try await extractor(transport).extract(image)
            XCTFail("eine unbrauchbare Antwort muss ein Fehler sein")
        } catch let error as ReceiptExtractionError {
            XCTAssertEqual(error.queueReason, "Antwort unbrauchbar")
            XCTAssertFalse(error.isRetryable)
        } catch {
            XCTFail("unerwarteter Fehler: \(error)")
        }
    }

    func testFehlendesGuthabenBleibtInDerWarteschlange() async {
        let transport = MockTransport()
        let body = #"{"error":{"message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}"#
        transport.responses = [response(body, status: 400)]
        do {
            _ = try await extractor(transport).extract(image)
            XCTFail("400 muss ein Fehler sein")
        } catch let error as ReceiptExtractionError {
            XCTAssertEqual(error.queueReason, "kein Guthaben")
            XCTAssertTrue(error.staysQueued)
            XCTAssertFalse(error.isRetryable, "fehlendes Guthaben bleibt liegen, bis der Nutzer auflaedt")
        } catch {
            XCTFail("unerwarteter Fehler: \(error)")
        }
    }

    func testUnbekanntesModellBleibtInDerWarteschlange() async {
        let transport = MockTransport()
        let body = #"{"error":{"message":"model: claude-sonnet-4-5 not found"}}"#
        transport.responses = [response(body, status: 404)]
        do {
            _ = try await extractor(transport).extract(image)
            XCTFail("404 muss ein Fehler sein")
        } catch let error as ReceiptExtractionError {
            XCTAssertEqual(error.queueReason, "Modell unbekannt")
            XCTAssertTrue(error.staysQueued)
            XCTAssertFalse(error.isRetryable)
        } catch {
            XCTFail("unerwarteter Fehler: \(error)")
        }
    }

    func testServerfehlerIstErneutVersuchbar() async {
        let transport = MockTransport()
        let body = #"{"error":{"message":"overloaded"}}"#
        transport.responses = [response(body, status: 529)]
        do {
            _ = try await extractor(transport).extract(image)
            XCTFail("529 muss ein Fehler sein")
        } catch let error as ReceiptExtractionError {
            XCTAssertEqual(error.queueReason, "Fehler")
            XCTAssertTrue(error.isRetryable)
            XCTAssertTrue(error.staysQueued)
        } catch {
            XCTFail("unerwarteter Fehler: \(error)")
        }
    }

    func testOhnePositionenWirdGemeldet() async {
        let transport = MockTransport()
        transport.responses = [response("{\"content\":[{\"type\":\"text\",\"text\":\"{\\\"store\\\":\\\"Lidl\\\",\\\"positions\\\":[]}\"}]}")]
        do {
            _ = try await extractor(transport).extract(image)
            XCTFail("ohne Positionen muss ein Fehler sein")
        } catch let error as ReceiptExtractionError {
            XCTAssertEqual(error.queueReason, "Antwort unbrauchbar")
        } catch {
            XCTFail("unerwarteter Fehler: \(error)")
        }
    }

    func testErkenntDieBuchungsart() async throws {
        let inner = #"{"store":"Kunden GmbH","totalCents":5000,"currency":"EUR","direction":"income","positions":[{"product":"Beratung","amountCents":5000}]}"#
        let object: [String: Any] = ["content": [["type": "text", "text": inner]]]
        let payload = String(data: try JSONSerialization.data(withJSONObject: object), encoding: .utf8)!
        let transport = MockTransport()
        transport.responses = [response(payload)]
        let result = try await extractor(transport).extract(image)
        XCTAssertEqual(result.direction, "income")
    }

    func testUnbekannteBuchungsartWirdVerworfen() async throws {
        let inner = #"{"store":"Lidl","totalCents":129,"direction":"beides","positions":[{"product":"Milch","amountCents":129}]}"#
        let object: [String: Any] = ["content": [["type": "text", "text": inner]]]
        let payload = String(data: try JSONSerialization.data(withJSONObject: object), encoding: .utf8)!
        let transport = MockTransport()
        transport.responses = [response(payload)]
        let result = try await extractor(transport).extract(image)
        XCTAssertNil(result.direction)
    }

    private func extractRaw(_ inner: String) async throws -> ReceiptExtraction {
        let object: [String: Any] = ["content": [["type": "text", "text": inner]]]
        let payload = String(data: try JSONSerialization.data(withJSONObject: object), encoding: .utf8)!
        let transport = MockTransport()
        transport.responses = [response(payload)]
        return try await extractor(transport).extract(image)
    }

    func testLiestDieBelegdetails() async throws {
        let result = try await extractRaw(#"{"store":"Rewe","time":" 14:32 ","address":"  Hauptstr. 1, 12345 Musterstadt ","paymentMethod":"card","receiptNumber":"0123/45","vatCents":200,"discountCents":50,"depositCents":25,"positions":[{"product":"Milch","amountCents":129,"quantity":1.5,"unit":"kg","vatRatePercent":7,"discountCents":10},{"product":"Pfand","amountCents":25,"isDeposit":true}]}"#)
        XCTAssertEqual(result.time, "14:32")
        XCTAssertEqual(result.address, "Hauptstr. 1, 12345 Musterstadt")
        XCTAssertEqual(result.paymentMethod, "card")
        XCTAssertEqual(result.receiptNumber, "0123/45")
        XCTAssertEqual(result.vatCents, 200)
        XCTAssertEqual(result.discountCents, 50)
        XCTAssertEqual(result.depositCents, 25)
        XCTAssertEqual(result.positions[0].unit, "kg")
        XCTAssertEqual(result.positions[0].vatRatePercent, 7)
        XCTAssertEqual(result.positions[0].discountCents, 10)
        XCTAssertNil(result.positions[0].isDeposit)
        XCTAssertEqual(result.positions[1].isDeposit, true)
    }

    func testUngueltigeBelegdetailsWerdenVerworfen() async throws {
        let result = try await extractRaw(#"{"store":"Rewe","time":"25:99","address":"   ","paymentMethod":"bitcoin","receiptNumber":"","vatCents":-5,"discountCents":-1,"depositCents":-2,"positions":[{"product":"Milch","amountCents":129,"unit":"bunch","vatRatePercent":150,"discountCents":-3,"isDeposit":false}]}"#)
        XCTAssertNil(result.time)
        XCTAssertNil(result.address)
        XCTAssertNil(result.paymentMethod)
        XCTAssertNil(result.receiptNumber)
        XCTAssertNil(result.vatCents)
        XCTAssertNil(result.discountCents)
        XCTAssertNil(result.depositCents)
        let position = result.positions[0]
        XCTAssertNil(position.unit)
        XCTAssertNil(position.vatRatePercent)
        XCTAssertNil(position.discountCents)
        XCTAssertNil(position.isDeposit)
    }

    func testLangeTexteWerdenGekuerzt() async throws {
        let long = String(repeating: "a", count: 300)
        let result = try await extractRaw("{\"store\":\"Rewe\",\"address\":\"\(long)\",\"receiptNumber\":\"\(long)\",\"positions\":[{\"product\":\"Milch\",\"amountCents\":129}]}")
        XCTAssertEqual(result.address?.count, 200)
        XCTAssertEqual(result.receiptNumber?.count, 60)
    }

    func testLiestDieGeschaeftsart() async throws {
        let result = try await extractRaw(#"{"store":"Edeka","storeType":"supermarket","direction":"expense","positions":[{"product":"Milch","amountCents":129}]}"#)
        XCTAssertEqual(result.storeType, "supermarket")
    }

    func testUnbekannteGeschaeftsartWirdVerworfen() async throws {
        let result = try await extractRaw(#"{"store":"Edeka","storeType":"spaetkauf","direction":"expense","positions":[{"product":"Milch","amountCents":129}]}"#)
        XCTAssertNil(result.storeType)
    }

    func testFehlendeGeschaeftsartBleibtNil() async throws {
        let result = try await extractRaw(#"{"store":"Edeka","direction":"expense","positions":[{"product":"Milch","amountCents":129}]}"#)
        XCTAssertNil(result.storeType)
    }

    func testSchemaEnumEntsprichtDerVertragsliste() throws {
        let expected = ["supermarket", "discounter", "bakery", "butcher", "market", "drugstore", "pharmacy",
                        "restaurant", "cafe", "fastfood", "bar", "gasstation", "kiosk", "clothing", "electronics",
                        "hardware", "furniture", "books", "online", "transport", "health", "services", "other"]
        XCTAssertEqual(expected.count, 23)
        XCTAssertEqual(ClaudeReceiptExtractor.storeTypes, expected)
        let properties = ClaudeReceiptExtractor.schema["properties"] as? [String: Any] ?? [:]
        let storeType = properties["storeType"] as? [String: Any] ?? [:]
        XCTAssertEqual(storeType["enum"] as? [String], expected)
        let required = ClaudeReceiptExtractor.schema["required"] as? [String] ?? []
        XCTAssertFalse(required.contains("storeType"))
        XCTAssertEqual(required, ["store", "positions", "direction"])
        XCTAssertTrue(ClaudeReceiptExtractor.prompt.contains("storeType"))
        XCTAssertTrue(ClaudeReceiptExtractor.prompt.contains("gasstation (Tankstelle)"))
    }

    func testDasSchemaEnthaeltDieBelegdetails() throws {
        let schema = ClaudeReceiptExtractor.schema
        let properties = schema["properties"] as? [String: Any] ?? [:]
        for key in ["time", "address", "paymentMethod", "receiptNumber", "vatCents", "discountCents", "depositCents"] {
            XCTAssertNotNil(properties[key], key)
        }
        let method = properties["paymentMethod"] as? [String: Any] ?? [:]
        XCTAssertEqual(method["enum"] as? [String], ["cash", "card", "other"])
        XCTAssertEqual(schema["required"] as? [String], ["store", "positions", "direction"])
        let items = (properties["positions"] as? [String: Any])?["items"] as? [String: Any] ?? [:]
        let itemProps = items["properties"] as? [String: Any] ?? [:]
        for key in ["unit", "vatRatePercent", "discountCents", "isDeposit"] { XCTAssertNotNil(itemProps[key], key) }
        let unit = itemProps["unit"] as? [String: Any] ?? [:]
        XCTAssertEqual(unit["enum"] as? [String], ["piece", "kg", "g", "l", "ml"])
        XCTAssertEqual(items["required"] as? [String], ["product", "originalName", "amountCents"])
        XCTAssertEqual(items["additionalProperties"] as? Bool, false)
        XCTAssertTrue(ClaudeReceiptExtractor.prompt.contains("isDeposit"))
    }

    func testSchemaPositionHasCoicopEnum() throws {
        let properties = ClaudeReceiptExtractor.schema["properties"] as? [String: Any] ?? [:]
        let items = (properties["positions"] as? [String: Any])?["items"] as? [String: Any] ?? [:]
        let itemProps = items["properties"] as? [String: Any] ?? [:]
        let coicop = itemProps["coicop"] as? [String: Any] ?? [:]
        let values = coicop["enum"] as? [String] ?? []
        XCTAssertEqual(values.count, 13)
        XCTAssertEqual(values.first, "01")
        XCTAssertEqual(values.last, "13")
        XCTAssertEqual(values, (1...13).map { String(format: "%02d", $0) })
        XCTAssertEqual(items["required"] as? [String], ["product", "originalName", "amountCents"])
        XCTAssertTrue(ClaudeReceiptExtractor.prompt.contains("coicop"))
    }

    func testDecodesPositionCoicop() async throws {
        let result = try await extractRaw(#"{"store":"Lidl","direction":"expense","positions":[{"product":"Duschgel","amountCents":129,"coicop":"13"},{"product":"Milch","amountCents":99,"coicop":"99"},{"product":"Brot","amountCents":150}]}"#)
        XCTAssertEqual(result.positions[0].coicop, "13")
        XCTAssertNil(result.positions[1].coicop)
        XCTAssertNil(result.positions[2].coicop)
    }

    func testDasSchemaVerlangtOriginalName() throws {
        let properties = ClaudeReceiptExtractor.schema["properties"] as? [String: Any] ?? [:]
        let positions = properties["positions"] as? [String: Any] ?? [:]
        let items = positions["items"] as? [String: Any] ?? [:]
        let required = items["required"] as? [String] ?? []
        XCTAssertTrue(required.contains("originalName"), "der Originaltext gehoert zu jeder Position")
        XCTAssertTrue(required.contains("product"))
        XCTAssertTrue(required.contains("amountCents"))
    }

    func testDerPromptVerlangtOriginalNameFuerJedePosition() {
        let prompt = ClaudeReceiptExtractor.prompt
        XCTAssertFalse(prompt.contains("laesst du \"originalName\" weg"))
        XCTAssertTrue(prompt.contains("\"originalName\" gehoert zu JEDER Position"))
    }

    func testAntwortOhneOriginalNameWirdTrotzdemGelesen() async throws {
        let inner = #"{"store":"Lidl","totalCents":129,"direction":"expense","positions":[{"product":"Bio-Vollmilch 3,8 %","amountCents":129}]}"#
        let object: [String: Any] = ["content": [["type": "text", "text": inner]]]
        let payload = String(data: try JSONSerialization.data(withJSONObject: object), encoding: .utf8)!
        let transport = MockTransport()
        transport.responses = [response(payload)]
        let result = try await extractor(transport).extract(image)
        XCTAssertEqual(result.positions.count, 1)
        XCTAssertNil(result.positions[0].originalName)
    }

    func testOriginalNameBleibtBeiDeutschemProduktErhalten() async throws {
        let inner = #"{"store":"Rewe","direction":"expense","positions":[{"product":"Bio-Vollmilch 3,8 %","originalName":"BIO VOLLM. 3,8%","amountCents":129},{"product":"Bio-Vollmilch 3,8 %","originalName":"BIO VOLLM. 3,8%","amountCents":129}]}"#
        let object: [String: Any] = ["content": [["type": "text", "text": inner]]]
        let payload = String(data: try JSONSerialization.data(withJSONObject: object), encoding: .utf8)!
        let transport = MockTransport()
        transport.responses = [response(payload)]
        let result = try await extractor(transport).extract(image)
        XCTAssertEqual(result.positions.count, 2)
        XCTAssertEqual(result.positions[0].originalName, "BIO VOLLM. 3,8%")
    }

    // MARK: - B0.2: Abbruch, Rueckfall, Nachforderung

    private func textPayload(_ inner: String, stopReason: String? = nil) throws -> String {
        var object: [String: Any] = ["content": [["type": "text", "text": inner]]]
        if let stopReason { object["stop_reason"] = stopReason }
        return String(data: try JSONSerialization.data(withJSONObject: object), encoding: .utf8)!
    }

    private final class Lines { var items: [String] = [] }

    private func bodyJSON(_ request: URLRequest) throws -> [String: Any] {
        let body = try XCTUnwrap(request.httpBody)
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: body) as? [String: Any])
    }

    func testMaxTokensStandardIst16000() throws {
        XCTAssertEqual(ClaudeReceiptExtractor.Configuration().maxTokens, 16000)
    }

    func testMaxTokensAbbruchGibtVerstaendlichenFehler() async throws {
        let transport = MockTransport()
        transport.responses = [response(try textPayload(#"{"store":"Lidl","positions":[{"product":"Mil"#, stopReason: "max_tokens"))]
        do {
            _ = try await extractor(transport).extract(image)
            XCTFail("eine abgeschnittene Antwort muss ein Fehler sein")
        } catch let error as ReceiptExtractionError {
            guard case .invalidResponse(let detail) = error else { return XCTFail("falscher Fehler: \(error)") }
            XCTAssertEqual(detail, "die Antwort wurde abgeschnitten (max_tokens)")
        }
    }

    func testRefusalGibtVerstaendlichenFehler() async throws {
        let transport = MockTransport()
        transport.responses = [response(try textPayload("", stopReason: "refusal"))]
        do {
            _ = try await extractor(transport).extract(image)
            XCTFail("eine Verweigerung muss ein Fehler sein")
        } catch let error as ReceiptExtractionError {
            guard case .invalidResponse(let detail) = error else { return XCTFail("falscher Fehler: \(error)") }
            XCTAssertTrue(detail.contains("refusal"))
        }
    }

    func testRueckfallBei400OutputConfigUndNachforderungFuelltOriginalName() async throws {
        let transport = MockTransport()
        let first = #"{"store":"Lidl","direction":"expense","positions":[{"product":"Milch","amountCents":129},{"product":"Brot","amountCents":99}]}"#
        transport.responses = [
            response(#"{"error":{"message":"output_config: Extra inputs are not permitted"}}"#, status: 400),
            response(try textPayload(first)),
            response(try textPayload(#"{"originalNames":["QUMESHT 1L","BUKE"]}"#)),
        ]
        let lines = Lines()
        let ex = ClaudeReceiptExtractor(keyProvider: { "sk-test" }, transport: transport,
                                        configuration: .init(onDiagnostic: { lines.items.append($0) }))
        let result = try await ex.extract(image)
        XCTAssertEqual(transport.requests.count, 3)
        XCTAssertNotNil(try bodyJSON(transport.requests[0])["output_config"])
        XCTAssertNil(try bodyJSON(transport.requests[1])["output_config"], "der Rueckfall sendet kein Schema")
        XCTAssertNil(try bodyJSON(transport.requests[2])["output_config"], "die Nachforderung sendet kein Schema")
        XCTAssertEqual(result.positions.map { $0.originalName }, ["QUMESHT 1L", "BUKE"])
        XCTAssertTrue(lines.items.contains { $0.hasPrefix("Rueckfall ohne Schema: output_config") })
        XCTAssertTrue(lines.items.contains("Originaltext 2/2 Positionen"))
    }

    func testKeinRueckfallBei400ZumBildformat() async throws {
        let transport = MockTransport()
        transport.responses = [response(#"{"error":{"message":"Image format is not supported: image/heic"}}"#, status: 400)]
        do {
            _ = try await extractor(transport).extract(image)
            XCTFail("400 muss ein Fehler sein")
        } catch let error as ReceiptExtractionError {
            guard case .apiError(let status, _) = error else { return XCTFail("falscher Fehler: \(error)") }
            XCTAssertEqual(status, 400)
        }
        XCTAssertEqual(transport.requests.count, 1, "kein Rueckfall bei Bildformat-Fehlern")
    }

    func testNachforderungMitFalscherAnzahlAendertNichts() async throws {
        let transport = MockTransport()
        let first = #"{"store":"Lidl","direction":"expense","positions":[{"product":"Milch","amountCents":129},{"product":"Brot","amountCents":99}]}"#
        transport.responses = [
            response(#"{"error":{"message":"json_schema is not supported"}}"#, status: 400),
            response(try textPayload(first)),
            response(try textPayload(#"{"originalNames":["NUR EINER"]}"#)),
        ]
        let result = try await extractor(transport).extract(image)
        XCTAssertEqual(transport.requests.count, 3)
        XCTAssertNil(result.positions[0].originalName)
        XCTAssertNil(result.positions[1].originalName)
    }

    func testScheiterndeNachforderungLiefertDasHauptergebnis() async throws {
        let transport = MockTransport()
        let first = #"{"store":"Lidl","positions":[{"product":"Milch","amountCents":129}]}"#
        transport.responses = [
            response(#"{"error":{"message":"output_config not supported"}}"#, status: 400),
            response(try textPayload(first)),
            response(#"{"error":{"message":"overloaded"}}"#, status: 529),
        ]
        let result = try await extractor(transport).extract(image)
        XCTAssertEqual(result.positions.count, 1)
        XCTAssertNil(result.positions[0].originalName)
    }

    func testStrukturierterWegMeldetDiagnoseOhneNachforderung() async throws {
        let transport = MockTransport()
        transport.responses = [response(try textPayload(#"{"store":"Lidl","positions":[{"product":"Milch","originalName":"MILCH","amountCents":129}]}"#))]
        let lines = Lines()
        let ex = ClaudeReceiptExtractor(keyProvider: { "sk-test" }, transport: transport,
                                        configuration: .init(onDiagnostic: { lines.items.append($0) }))
        _ = try await ex.extract(image)
        XCTAssertEqual(transport.requests.count, 1)
        XCTAssertEqual(lines.items, ["strukturiert", "Originaltext 1/1 Positionen"])
    }
}
