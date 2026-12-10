import Foundation
import CoreFoundation

private final class GitHubRedirectBlocker: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct GitHubTransportError: Error {
    let code: String
    let message: String
    init(_ code: String, _ message: String) { self.code = code; self.message = message }
}

final class GitHubTransport {
    private let session: URLSession
    private let lock = NSLock()
    private var repo: String?
    private var token: String?
    private var generation = 0
    private let redirectBlocker = GitHubRedirectBlocker()
    private static let files: Set<String> = ["cashcount-data.json", "cashcount-budget-desktop.json"]

    init(session: URLSession? = nil) {
        self.session = session ?? URLSession(configuration: .ephemeral, delegate: redirectBlocker, delegateQueue: nil)
    }

    func perform(action: String, payload: [String: Any], completion: @escaping (Result<[String: Any], Error>) -> Void) {
        switch action {
        case "configure":
            lock.lock(); generation += 1; let requestedGeneration = generation; repo = nil; token = nil; lock.unlock()
            guard let repo = payload["repo"] as? String, Self.validRepo(repo),
                  let token = payload["token"] as? String, !token.isEmpty, token.count <= 4096,
                  !token.contains("\n"), !token.contains("\r") else {
                completion(.failure(GitHubTransportError("GITHUB_CONFIG", "Ungültiges Repository oder Token"))); return
            }
            guard let url = URL(string: "https://api.github.com/repos/\(repo)"), url.scheme == "https", url.host == "api.github.com" else {
                completion(.failure(GitHubTransportError("GITHUB_CONFIG", "Ungültige GitHub-Adresse"))); return
            }
            requestAsync(request(url, token: token, method: "GET")) { result in
                switch result {
                case .failure(let error): completion(.failure(error))
                case .success(let (status, body, response)):
                    guard status == 200 else { completion(.failure(self.statusError(status, response))); return }
                    guard let privateValue = body["private"] as? NSNumber,
                          CFGetTypeID(privateValue) == CFBooleanGetTypeID(), privateValue.boolValue else {
                        completion(.failure(GitHubTransportError("GITHUB_FORBIDDEN", "Repository ist nicht nachweislich privat"))); return
                    }
                    self.lock.lock()
                    let current = self.generation == requestedGeneration
                    if current { self.repo = repo; self.token = token }
                    self.lock.unlock()
                    if current { completion(.success(["repo": repo, "configured": true])) }
                    else { completion(.failure(GitHubTransportError("GITHUB_CONFIG", "Konfiguration wurde geändert"))) }
                }
            }
        case "getConfig":
            lock.lock(); let repo = self.repo; let configured = self.token != nil && repo != nil; lock.unlock()
            completion(.success(["repo": repo ?? NSNull(), "configured": configured]))
        case "read", "write":
            guard let file = payload["file"] as? String, Self.files.contains(file) else {
                completion(.failure(GitHubTransportError("GITHUB_CONFIG", "Ungültiger Sync-Dateiname"))); return
            }
            lock.lock(); let repo = self.repo; let token = self.token; let requestedGeneration = generation; lock.unlock()
            guard let repo, let token else {
                completion(.failure(GitHubTransportError("GITHUB_CONFIG", "GitHub ist nicht konfiguriert"))); return
            }
            guard let url = URL(string: "https://api.github.com/repos/\(repo)/contents/\(file)"),
                  url.scheme == "https", url.host == "api.github.com" else {
                completion(.failure(GitHubTransportError("GITHUB_CONFIG", "Ungültige GitHub-Adresse"))); return
            }
            if action == "read" { read(url: url, token: token, completion: completion) }
            else {
                guard let content = payload["content"] as? String, content.utf8.count <= 32 * 1024 * 1024,
                      payload.keys.contains("expectedSha"),
                      payload["expectedSha"] is NSNull || payload["expectedSha"] is String else {
                    completion(.failure(GitHubTransportError("GITHUB_FORMAT", "Ungültiger Dateiinhalt oder SHA"))); return
                }
                let expectedSha = payload["expectedSha"] as? String
                guard expectedSha == nil || Self.validSHA(expectedSha!) else {
                    completion(.failure(GitHubTransportError("GITHUB_FORMAT", "Ungültiger SHA"))); return
                }
                verifyPrivateAndWrite(repo: repo, generation: requestedGeneration, url: url, file: file,
                                      content: content, sha: expectedSha, token: token, completion: completion)
            }
        default:
            completion(.failure(GitHubTransportError("GITHUB_CONFIG", "Unbekannte GitHub-Aktion")))
        }
    }

    private static func validRepo(_ repo: String) -> Bool {
        let parts = repo.split(separator: "/", omittingEmptySubsequences: false)
        return parts.count == 2 && parts.allSatisfy {
            $0.range(of: "^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$", options: .regularExpression) != nil &&
            $0 != "." && $0 != ".."
        }
    }
    private static func validSHA(_ sha: String) -> Bool {
        sha.range(of: "^[0-9a-fA-F]{40}$", options: .regularExpression) != nil
    }
    private func request(_ url: URL, token: String, method: String) -> URLRequest {
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        req.httpMethod = method
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("CashCount-Desktop", forHTTPHeaderField: "User-Agent")
        req.setValue("2022-11-28", forHTTPHeaderField: "X-GitHub-Api-Version")
        return req
    }
    private func requestAsync(_ req: URLRequest, completion: @escaping (Result<(Int, [String: Any], HTTPURLResponse), Error>) -> Void) {
        session.dataTask(with: req) { data, response, error in
            if error != nil {
                completion(.failure(GitHubTransportError("GITHUB_NETWORK", "GitHub ist nicht erreichbar"))); return
            }
            guard let response = response as? HTTPURLResponse else {
                completion(.failure(GitHubTransportError("GITHUB_NETWORK", "Keine GitHub-Antwort"))); return
            }
            guard response.url?.scheme == "https", response.url?.host == "api.github.com", response.url == req.url else {
                completion(.failure(GitHubTransportError("GITHUB_NETWORK", "GitHub-Umleitung abgewiesen"))); return
            }
            let object = (data.flatMap { try? JSONSerialization.jsonObject(with: $0) }) as? [String: Any] ?? [:]
            completion(.success((response.statusCode, object, response)))
        }.resume()
    }
    private func statusError(_ status: Int, _ response: HTTPURLResponse) -> GitHubTransportError {
        switch status {
        case 401: return .init("GITHUB_AUTH", "GitHub-Anmeldung fehlgeschlagen")
        case 403:
            if response.value(forHTTPHeaderField: "X-RateLimit-Remaining") == "0" { return .init("GITHUB_RATE_LIMIT", "GitHub-Ratenlimit erreicht") }
            return .init("GITHUB_FORBIDDEN", "GitHub-Zugriff verweigert")
        case 429: return .init("GITHUB_RATE_LIMIT", "GitHub-Ratenlimit erreicht")
        case 404: return .init("GITHUB_NOT_FOUND", "Repository oder Datei nicht gefunden")
        case 409, 422: return .init("GITHUB_CONFLICT", "GitHub-Datei hat sich geändert")
        default: return .init("GITHUB_HTTP", "GitHub-Anfrage fehlgeschlagen (HTTP \(status))")
        }
    }
    private func read(url: URL, token: String, completion: @escaping (Result<[String: Any], Error>) -> Void) {
        requestAsync(request(url, token: token, method: "GET")) { result in
            switch result {
            case .failure(let error): completion(.failure(error))
            case .success(let (status, body, response)):
                if status == 404 { completion(.success(["missing": true])); return }
                guard status == 200 else { completion(.failure(self.statusError(status, response))); return }
                guard let sha = body["sha"] as? String, Self.validSHA(sha) else {
                    completion(.failure(GitHubTransportError("GITHUB_FORMAT", "GitHub-Datei ist ungültig"))); return
                }
                // GitHub liefert Dateien groesser als 1 MB nicht base64-kodiert.
                // Der Rohinhalt kommt aus derselben Contents-Adresse; JavaScript
                // bestimmt weiterhin nur den Dateinamen, nie eine URL.
                if body["encoding"] as? String != "base64" {
                    self.readRaw(url: url, token: token, sha: sha, completion: completion); return
                }
                guard let encoded = body["content"] as? String,
                      let bytes = Data(base64Encoded: encoded, options: .ignoreUnknownCharacters),
                      bytes.count <= 32 * 1024 * 1024, let content = String(data: bytes, encoding: .utf8) else {
                    completion(.failure(GitHubTransportError("GITHUB_FORMAT", "GitHub-Datei ist ungültig"))); return
                }
                completion(.success(["sha": sha, "content": content]))
            }
        }
    }
    private func readRaw(url: URL, token: String, sha: String, completion: @escaping (Result<[String: Any], Error>) -> Void) {
        var req = request(url, token: token, method: "GET")
        req.setValue("application/vnd.github.raw", forHTTPHeaderField: "Accept")
        session.dataTask(with: req) { data, response, error in
            if error != nil {
                completion(.failure(GitHubTransportError("GITHUB_NETWORK", "GitHub ist nicht erreichbar"))); return
            }
            guard let response = response as? HTTPURLResponse else {
                completion(.failure(GitHubTransportError("GITHUB_NETWORK", "Keine GitHub-Antwort"))); return
            }
            guard response.url?.scheme == "https", response.url?.host == "api.github.com", response.url == req.url else {
                completion(.failure(GitHubTransportError("GITHUB_NETWORK", "GitHub-Umleitung abgewiesen"))); return
            }
            guard response.statusCode == 200, let data = data, data.count <= 32 * 1024 * 1024,
                  let content = String(data: data, encoding: .utf8) else {
                completion(.failure(GitHubTransportError("GITHUB_FORMAT", "GitHub-Datei ist ungültig"))); return
            }
            completion(.success(["sha": sha, "content": content]))
        }.resume()
    }
    private func verifyPrivateAndWrite(repo: String, generation requestedGeneration: Int, url: URL,
                                       file: String, content: String, sha: String?, token: String,
                                       completion: @escaping (Result<[String: Any], Error>) -> Void) {
        guard let metadataURL = URL(string: "https://api.github.com/repos/\(repo)"),
              metadataURL.scheme == "https", metadataURL.host == "api.github.com" else {
            completion(.failure(GitHubTransportError("GITHUB_CONFIG", "Ungültige GitHub-Adresse"))); return
        }
        requestAsync(request(metadataURL, token: token, method: "GET")) { result in
            let failure: GitHubTransportError?
            switch result {
            case .failure(let error):
                failure = error as? GitHubTransportError ?? GitHubTransportError("GITHUB_NETWORK", "GitHub ist nicht erreichbar")
            case .success(let (status, body, response)):
                if status != 200 {
                    failure = self.statusError(status, response)
                } else if let privateValue = body["private"] as? NSNumber,
                          CFGetTypeID(privateValue) == CFBooleanGetTypeID(), privateValue.boolValue {
                    failure = nil
                } else {
                    failure = GitHubTransportError("GITHUB_FORBIDDEN", "Repository ist nicht nachweislich privat")
                }
            }
            self.lock.lock()
            guard self.generation == requestedGeneration, self.repo == repo, self.token == token else {
                self.lock.unlock()
                completion(.failure(GitHubTransportError("GITHUB_CONFIG", "Konfiguration wurde geändert")))
                return
            }
            if let failure {
                self.generation += 1
                self.repo = nil
                self.token = nil
                self.lock.unlock()
                completion(.failure(failure))
                return
            }
            // Generation check and PUT dispatch form one critical section.
            self.write(url: url, file: file, content: content, sha: sha, token: token, completion: completion)
            self.lock.unlock()
        }
    }
    private func write(url: URL, file: String, content: String, sha: String?, token: String, completion: @escaping (Result<[String: Any], Error>) -> Void) {
        var req = request(url, token: token, method: "PUT")
        var body: [String: Any] = ["message": "Update CashCount \(file)", "content": Data(content.utf8).base64EncodedString()]
        if let sha { body["sha"] = sha }
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        requestAsync(req) { result in
            switch result {
            case .failure(let error): completion(.failure(error))
            case .success(let (status, body, response)):
                guard status == 200 || status == 201 else { completion(.failure(self.statusError(status, response))); return }
                guard let item = body["content"] as? [String: Any], let savedSHA = item["sha"] as? String,
                      Self.validSHA(savedSHA) else {
                    completion(.failure(GitHubTransportError("GITHUB_FORMAT", "GitHub-Schreibantwort ist ungültig"))); return
                }
                completion(.success(["sha": savedSHA]))
            }
        }
    }
}
