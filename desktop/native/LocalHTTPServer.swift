import Foundation
import Network

final class LocalHTTPServer {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "de.sws.cashcount.budget.http")
    private let resourceDirectory: URL
    /// Zusaetzliche Ziele fuer connect-src (z. B. die GitHub-API der PWA).
    private let connectSources: [String]
    private let ready = DispatchSemaphore(value: 0)
    private var startError: Error?
    private(set) var port: UInt16 = 0

    /// - Parameters:
    ///   - resourceDirectory: das Verzeichnis, das ausgeliefert wird.
    ///   - port: ein fester Port. Er ist wichtig fuer die iOS-Huelle: nur bei
    ///     gleichem Port bleibt der Ursprung gleich und damit der IndexedDB-
    ///     Bestand der PWA ueber den Start hinaus erhalten.
    ///   - connectSources: weitere Ziele fuer connect-src. Leer heisst: die
    ///     Oberflaeche darf nur sich selbst ansprechen.
    init(resourceDirectory: URL, port: UInt16? = nil, connectSources: [String] = []) throws {
        self.resourceDirectory = resourceDirectory.standardizedFileURL
        self.connectSources = connectSources
        let parameters = NWParameters.tcp
        let gewaehlt = port.flatMap { NWEndpoint.Port(rawValue: $0) } ?? .any
        parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(IPv4Address("127.0.0.1")!), port: gewaehlt)
        listener = try NWListener(using: parameters, on: .any)
    }

    func start() throws -> URL {
        listener.stateUpdateHandler = { [weak self] state in
            guard let self else { return }
            switch state {
            case .ready:
                self.port = self.listener.port?.rawValue ?? 0
                self.ready.signal()
            case .failed(let error):
                self.startError = error
                self.ready.signal()
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in self?.serve(connection) }
        listener.start(queue: queue)
        guard ready.wait(timeout: .now() + 5) == .success, port != 0 else {
            listener.cancel()
            throw startError ?? NativeError.io("Lokaler HTTP-Server konnte nicht starten")
        }
        return URL(string: "http://127.0.0.1:\(port)/index.html")!
    }

    func stop() { listener.cancel() }

    private func serve(_ connection: NWConnection) {
        connection.start(queue: queue)
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] data, _, _, _ in
            guard let self else { connection.cancel(); return }
            let response = self.response(for: data ?? Data())
            connection.send(content: response, completion: .contentProcessed { _ in connection.cancel() })
        }
    }

    private func response(for request: Data) -> Data {
        guard let header = String(data: request, encoding: .utf8),
              let firstLine = header.components(separatedBy: "\r\n").first,
              firstLine.hasPrefix("GET "),
              let target = firstLine.split(separator: " ").dropFirst().first,
              target.first == "/", !target.contains("?"), !target.contains("#") else {
            return message(400, "Bad Request")
        }
        let rawPath = String(target.dropFirst())
        guard let decoded = rawPath.removingPercentEncoding,
              !decoded.isEmpty, !decoded.hasPrefix("/"), !decoded.contains("\\"),
              decoded.split(separator: "/").allSatisfy({ $0 != ".." && $0 != "." && !$0.isEmpty }),
              decoded.unicodeScalars.allSatisfy({ $0.value >= 32 }) else {
            return message(403, "Forbidden")
        }
        let file = resourceDirectory.appendingPathComponent(decoded).standardizedFileURL
        guard file.path.hasPrefix(resourceDirectory.path + "/"),
              file.resolvingSymlinksInPath().path.hasPrefix(resourceDirectory.resolvingSymlinksInPath().path + "/"),
              let attrs = try? FileManager.default.attributesOfItem(atPath: file.path),
              attrs[.type] as? FileAttributeType == .typeRegular,
              (attrs[.size] as? NSNumber)?.intValue ?? Int.max <= 8 * 1024 * 1024,
              let bytes = try? Data(contentsOf: file) else {
            return message(404, "Not Found")
        }
        let mime: String
        switch file.pathExtension.lowercased() {
        case "html": mime = "text/html; charset=utf-8"
        case "mjs", "js": mime = "text/javascript; charset=utf-8"
        case "css": mime = "text/css; charset=utf-8"
        case "json": mime = "application/json; charset=utf-8"
        case "webmanifest": mime = "application/manifest+json"
        case "txt": mime = "text/plain; charset=utf-8"
        case "svg": mime = "image/svg+xml"
        case "png": mime = "image/png"
        case "jpg", "jpeg": mime = "image/jpeg"
        case "webp": mime = "image/webp"
        case "ico": mime = "image/x-icon"
        default: return message(403, "Forbidden")
        }
        return packet(200, "OK", mime, bytes)
    }

    private func message(_ status: Int, _ reason: String) -> Data {
        packet(status, reason, "text/plain; charset=utf-8", Data(reason.utf8))
    }

    private func packet(_ status: Int, _ reason: String, _ mime: String, _ body: Data) -> Data {
        // connect-src nennt nur, was die Oberflaeche wirklich braucht: sich
        // selbst und - auf Wunsch - die GitHub-API fuer den Geraeteabgleich.
        let connect = (["'self'"] + connectSources).joined(separator: " ")
        let headers = "HTTP/1.1 \(status) \(reason)\r\nContent-Type: \(mime)\r\nContent-Length: \(body.count)\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'self'; connect-src \(connect); script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'\r\n\r\n"
        var result = Data(headers.utf8)
        result.append(body)
        return result
    }
}
