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
}
