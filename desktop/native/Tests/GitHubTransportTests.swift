import Foundation

final class FakeGitHubProtocol: URLProtocol {
    static var responseStatus = 200
    static var responseBody: [String: Any] = [:]
    static var headers: [String: String] = [:]
    static var lastRequest: URLRequest?
    static var lastBody: Data?
    static var outage = false
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.lastRequest = request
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
        let response = HTTPURLResponse(url: request.url!, statusCode: Self.responseStatus, httpVersion: nil, headerFields: Self.headers)!
        let body = try! JSONSerialization.data(withJSONObject: Self.responseBody)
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
FakeGitHubProtocol.responseStatus = 201
FakeGitHubProtocol.responseBody = ["content": ["sha": newSHA]]
let create = try call("write", ["file": file, "content": "{}", "expectedSha": NSNull()]).get()
check(create["sha"] as? String == newSHA, "201 neue Datei")
let createBody = try JSONSerialization.jsonObject(with: FakeGitHubProtocol.lastBody!) as! [String: Any]
check(createBody["sha"] == nil, "Neuanlage ohne SHA")
FakeGitHubProtocol.responseStatus = 200
let update = try call("write", ["file": file, "content": "{}", "expectedSha": oldSHA]).get()
check(update["sha"] as? String == newSHA, "200 Update")
let updateBody = try JSONSerialization.jsonObject(with: FakeGitHubProtocol.lastBody!) as! [String: Any]
check(updateBody["sha"] as? String == oldSHA, "Update mit CAS-SHA")
FakeGitHubProtocol.responseStatus = 409
check(code(call("write", ["file": file, "content": "{}", "expectedSha": oldSHA])) == "GITHUB_CONFLICT", "409 SHA-Konflikt")
check(code(call("write", ["file": file, "content": "{}", "expectedSha": "bad"])) == "GITHUB_FORMAT", "ungültiger SHA lokal abgewiesen")
print("Alle GitHub-Transporttests bestanden")
}
}
