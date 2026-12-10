import Foundation

final class FakeGitHubProtocol: URLProtocol {
    static var responseStatus = 200
    static var responseBody: [String: Any] = [:]
    static var headers: [String: String] = [:]
    static var lastRequest: URLRequest?
    static var lastBody: Data?
    static var requests: [URLRequest] = []
    static var metadataStatus: Int?
    static var metadataBody: [String: Any]?
    static var rawBody: Data?
    static var pauseNextMetadata = false
    static let metadataEntered = DispatchSemaphore(value: 0)
    static let releaseMetadata = DispatchSemaphore(value: 0)
    static var outage = false
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.lastRequest = request
        Self.requests.append(request)
        if let body = request.httpBody { Self.lastBody = body }
        else if let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var bytes = Data(); var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count <= 0 { break }
                bytes.append(contentsOf: buffer.prefix(count))
            }
            Self.lastBody = bytes
        } else { Self.lastBody = nil }
        if Self.outage {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        if request.value(forHTTPHeaderField: "Accept") == "application/vnd.github.raw", let raw = Self.rawBody {
            let rawResponse = HTTPURLResponse(url: request.url!, statusCode: Self.responseStatus, httpVersion: nil,
                                              headerFields: ["Content-Type": "text/plain; charset=utf-8"])!
            client?.urlProtocol(self, didReceive: rawResponse, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: raw)
            client?.urlProtocolDidFinishLoading(self)
            return
        }
        let isMetadata = request.url?.path == "/repos/owner/repo" && request.httpMethod == "GET"
        if isMetadata && Self.pauseNextMetadata {
            Self.pauseNextMetadata = false
            Self.metadataEntered.signal()
            DispatchQueue.global().async {
                _ = Self.releaseMetadata.wait(timeout: .now() + 5)
                self.respond(isMetadata: isMetadata)
            }
            return
        }
        respond(isMetadata: isMetadata)
    }
    private func respond(isMetadata: Bool) {
        let status = isMetadata ? (Self.metadataStatus ?? Self.responseStatus) : Self.responseStatus
        let object = isMetadata ? (Self.metadataBody ?? Self.responseBody) : Self.responseBody
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: Self.headers)!
        let body = try! JSONSerialization.data(withJSONObject: object)
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
@main struct GitHubTransportTests {
static func main() throws {
func check(_ value: Bool, _ label: String) { if !value { fatalError(label) }; print("PASS: \(label)") }
let config = URLSessionConfiguration.ephemeral
config.protocolClasses = [FakeGitHubProtocol.self]
let transport = GitHubTransport(session: URLSession(configuration: config))
func call(_ action: String, _ payload: [String: Any] = [:]) -> Result<[String: Any], Error> {
    let semaphore = DispatchSemaphore(value: 0)
    var result: Result<[String: Any], Error>!
    transport.perform(action: action, payload: payload) { value in result = value; semaphore.signal() }
    check(semaphore.wait(timeout: .now() + 5) == .success, "Antwort rechtzeitig: \(action)")
    return result
}
func code(_ result: Result<[String: Any], Error>) -> String? {
    if case .failure(let error) = result { return (error as? GitHubTransportError)?.code }
    return nil
}
let token = "synthetic-test-token"
check(code(call("read", ["file": "cashcount-data.json"])) == "GITHUB_CONFIG", "ohne Konfiguration kein Zugriff")
check(code(call("configure", ["repo": "owner/../bad", "token": token])) == "GITHUB_CONFIG", "Repo-Pfad abgewiesen")
FakeGitHubProtocol.responseStatus = 200
FakeGitHubProtocol.responseBody = ["private": false]
check(code(call("configure", ["repo": "owner/public", "token": token])) == "GITHUB_FORBIDDEN", "öffentliches Repository gesperrt")
check(try call("getConfig").get()["configured"] as? Bool == false, "public nicht konfiguriert")
FakeGitHubProtocol.responseBody = ["name": "repo"]
check(code(call("configure", ["repo": "owner/unknown", "token": token])) == "GITHUB_FORBIDDEN", "fehlende private-Eigenschaft gesperrt")
FakeGitHubProtocol.responseBody = ["private": 1]
check(code(call("configure", ["repo": "owner/numeric", "token": token])) == "GITHUB_FORBIDDEN", "numerischer private-Wert gesperrt")
FakeGitHubProtocol.responseStatus = 403
check(code(call("configure", ["repo": "owner/forbidden", "token": token])) == "GITHUB_FORBIDDEN", "Metadaten-403 gesperrt")
FakeGitHubProtocol.responseStatus = 404
check(code(call("configure", ["repo": "owner/missing", "token": token])) == "GITHUB_NOT_FOUND", "fehlendes Repository gesperrt")
FakeGitHubProtocol.responseStatus = 200
FakeGitHubProtocol.responseBody = ["private": true]
check(code(call("configure", ["repo": "owner/repo", "token": token])) == nil, "gültige Konfiguration")
check(FakeGitHubProtocol.lastRequest?.url?.absoluteString == "https://api.github.com/repos/owner/repo", "Metadaten über feste HTTPS-Origin")
let info = try call("getConfig").get()
check(info["repo"] as? String == "owner/repo" && info["configured"] as? Bool == true, "Konfiguration ohne Token")
check(!String(describing: info).contains(token), "kein Tokenexport")
FakeGitHubProtocol.responseBody = ["private": false]
check(code(call("configure", ["repo": "owner/public", "token": token])) == "GITHUB_FORBIDDEN", "Konfigurationswechsel setzt Freigabe zurück")
check(try call("getConfig").get()["configured"] as? Bool == false, "keine alte Freigabe nach Wechsel")
check(code(call("write", ["file": "cashcount-data.json", "content": "{}", "expectedSha": NSNull()])) == "GITHUB_CONFIG", "kein Write nach gescheitertem Wechsel")
FakeGitHubProtocol.responseBody = ["private": true]
check(code(call("configure", ["repo": "owner/repo", "token": token])) == nil, "erneut privat konfiguriert")
check(code(call("read", ["file": "../secret.json"])) == "GITHUB_CONFIG", "Datei-Allowlist")
let file = "cashcount-data.json"
let first = ["file": file]
let oldSHA = String(repeating: "a", count: 40)
let newSHA = String(repeating: "b", count: 40)
FakeGitHubProtocol.responseStatus = 200
FakeGitHubProtocol.responseBody = ["sha": oldSHA, "encoding": "base64", "content": Data("{\"synthetic\":true}".utf8).base64EncodedString()]
let read = try call("read", first).get()
check(read["sha"] as? String == oldSHA && read["content"] as? String == "{\"synthetic\":true}", "200 Base64 gelesen")
check(FakeGitHubProtocol.lastRequest?.url?.absoluteString == "https://api.github.com/repos/owner/repo/contents/cashcount-data.json", "feste HTTPS-Origin")
check(FakeGitHubProtocol.lastRequest?.value(forHTTPHeaderField: "Authorization") == "Bearer \(token)", "Token nur im HTTP-Header")
// Dateien groesser als 1 MB liefert GitHub ohne base64-Kodierung. Der Host liest
// den Rohinhalt ueber dieselbe Contents-Adresse (anderer Accept-Header).
FakeGitHubProtocol.responseStatus = 200
FakeGitHubProtocol.responseBody = ["sha": oldSHA, "encoding": "none", "content": ""]
FakeGitHubProtocol.rawBody = Data("{\"synthetic\":true}".utf8)
let rawRead = try call("read", first).get()
check(rawRead["sha"] as? String == oldSHA && rawRead["content"] as? String == "{\"synthetic\":true}",
      "Rohinhalt ohne base64 gelesen")
let rawRequests = FakeGitHubProtocol.requests.filter { $0.value(forHTTPHeaderField: "Accept") == "application/vnd.github.raw" }
check(rawRequests.count == 1 &&
      rawRequests[0].url?.absoluteString == "https://api.github.com/repos/owner/repo/contents/cashcount-data.json",
      "Rohinhalt ueber dieselbe Contents-Adresse")
FakeGitHubProtocol.rawBody = nil
FakeGitHubProtocol.responseStatus = 404
check(try call("read", first).get()["missing"] as? Bool == true, "404 Datei fehlt")
for (status, header, expected) in [(401, [:], "GITHUB_AUTH"), (403, [:], "GITHUB_FORBIDDEN"), (403, ["X-RateLimit-Remaining": "0"], "GITHUB_RATE_LIMIT"), (429, [:], "GITHUB_RATE_LIMIT")] {
    FakeGitHubProtocol.responseStatus = status; FakeGitHubProtocol.headers = header
    check(code(call("read", first)) == expected, "HTTP \(status) zu \(expected)")
}
FakeGitHubProtocol.headers = [:]
FakeGitHubProtocol.outage = true
check(code(call("read", first)) == "GITHUB_NETWORK", "Netzausfall")
FakeGitHubProtocol.outage = false
FakeGitHubProtocol.metadataStatus = 200
FakeGitHubProtocol.metadataBody = ["private": true]
FakeGitHubProtocol.responseStatus = 201
FakeGitHubProtocol.responseBody = ["content": ["sha": newSHA]]
let create = try call("write", ["file": file, "content": "{}", "expectedSha": NSNull()]).get()
check(create["sha"] as? String == newSHA, "201 neue Datei")
check(FakeGitHubProtocol.requests.suffix(2).map { $0.httpMethod ?? "" } == ["GET", "PUT"], "Privatprüfung unmittelbar vor Anlage")
let createBody = try JSONSerialization.jsonObject(with: FakeGitHubProtocol.lastBody!) as! [String: Any]
check(createBody["sha"] == nil, "Neuanlage ohne SHA")
FakeGitHubProtocol.responseStatus = 200
let update = try call("write", ["file": file, "content": "{}", "expectedSha": oldSHA]).get()
check(update["sha"] as? String == newSHA, "200 Update")
check(FakeGitHubProtocol.requests.suffix(2).map { $0.httpMethod ?? "" } == ["GET", "PUT"], "Privatprüfung unmittelbar vor Update")
let updateBody = try JSONSerialization.jsonObject(with: FakeGitHubProtocol.lastBody!) as! [String: Any]
check(updateBody["sha"] as? String == oldSHA, "Update mit CAS-SHA")
FakeGitHubProtocol.responseStatus = 409
check(code(call("write", ["file": file, "content": "{}", "expectedSha": oldSHA])) == "GITHUB_CONFLICT", "409 SHA-Konflikt")
check(code(call("write", ["file": file, "content": "{}", "expectedSha": "bad"])) == "GITHUB_FORMAT", "ungültiger SHA lokal abgewiesen")
FakeGitHubProtocol.responseStatus = 200
FakeGitHubProtocol.responseBody = ["content": ["sha": newSHA]]
for (status, body, expected) in [(200, ["private": false] as [String: Any], "GITHUB_FORBIDDEN"),
                                 (404, [:], "GITHUB_NOT_FOUND"), (401, [:], "GITHUB_AUTH"),
                                 (403, [:], "GITHUB_FORBIDDEN"), (429, [:], "GITHUB_RATE_LIMIT")] {
    FakeGitHubProtocol.metadataStatus = status
    FakeGitHubProtocol.metadataBody = body
    let before = FakeGitHubProtocol.requests.filter { $0.httpMethod == "PUT" }.count
    check(code(call("write", ["file": file, "content": "{}", "expectedSha": oldSHA])) == expected,
          "Metadaten \(status) verhindert Content-Write")
    check(FakeGitHubProtocol.requests.filter { $0.httpMethod == "PUT" }.count == before, "kein PUT nach Metadatenfehler \(status)")
    check(try call("getConfig").get()["configured"] as? Bool == false, "keine alte Freigabe nach Metadatenfehler \(status)")
    FakeGitHubProtocol.metadataStatus = 200
    FakeGitHubProtocol.metadataBody = ["private": true]
    check(code(call("configure", ["repo": "owner/repo", "token": token])) == nil, "nach Metadatenfehler erneut konfiguriert")
}
FakeGitHubProtocol.metadataStatus = 200
FakeGitHubProtocol.metadataBody = ["private": true]
let budgetFile = "cashcount-budget-desktop.json"
let beforeBudget = FakeGitHubProtocol.requests.count
check(try call("write", ["file": budgetFile, "content": "{}", "expectedSha": NSNull()]).get()["sha"] as? String == newSHA,
      "private Budgetdatei geschrieben")
let budgetRequests = Array(FakeGitHubProtocol.requests.dropFirst(beforeBudget))
check(budgetRequests.count == 2 && budgetRequests[0].url?.absoluteString == "https://api.github.com/repos/owner/repo" &&
      budgetRequests[1].url?.absoluteString == "https://api.github.com/repos/owner/repo/contents/\(budgetFile)",
      "separate Privatprüfung vor Budgetdatei")
FakeGitHubProtocol.pauseNextMetadata = true
let staleDone = DispatchSemaphore(value: 0)
var staleResult: Result<[String: Any], Error>?
let putBeforeRace = FakeGitHubProtocol.requests.filter { $0.httpMethod == "PUT" }.count
transport.perform(action: "write", payload: ["file": file, "content": "{}", "expectedSha": oldSHA]) { value in
    staleResult = value
    staleDone.signal()
}
check(FakeGitHubProtocol.metadataEntered.wait(timeout: .now() + 5) == .success, "alte Metadatenprüfung angehalten")
let replacementToken = "synthetic-replacement-token"
check(code(call("configure", ["repo": "owner/repo", "token": replacementToken])) == nil, "neue Token-Generation konfiguriert")
FakeGitHubProtocol.releaseMetadata.signal()
check(staleDone.wait(timeout: .now() + 5) == .success, "alter Write beendet")
check(staleResult.flatMap(code) == "GITHUB_CONFIG", "alter Write nach Tokenwechsel abgewiesen")
check(FakeGitHubProtocol.requests.filter { $0.httpMethod == "PUT" }.count == putBeforeRace, "kein PUT aus alter Generation")
check(try call("getConfig").get()["configured"] as? Bool == true, "neue Konfiguration bleibt aktiv")
print("Alle GitHub-Transporttests bestanden")
}
}
