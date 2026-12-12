import Foundation

struct BridgeCall {
    let id: String
    let operation: String
    let payload: Any
}

enum BridgeValidation {
    static let operations: Set<String> = ["loadState", "saveState", "replaceState", "importBackup", "exportBackup", "loadAccountConfig", "saveAccountConfig", "loadSyncState", "saveSyncState", "loadSyncJournal", "beginSyncJournal", "confirmSyncJournal", "clearSyncJournal", "discardSyncJournal", "github",
                                    "receipt.keyStatus", "receipt.setKey", "receipt.pickImage", "receipt.extract", "receipt.queue", "receipt.pairing",
                                    "receipt.scan", "receipt.status", "receipt.inbox", "receipt.dismiss"]

    static func parse(_ body: Any, expectedNonce: String) throws -> BridgeCall {
        guard let object = body as? [String: Any],
              let nonce = object["nonce"] as? String, nonce == expectedNonce,
              let id = object["id"] as? String, UUID(uuidString: id) != nil,
              let operation = object["operation"] as? String,
              operations.contains(operation) else {
            throw NativeError.invalid("Ungültiger Bridge-Aufruf")
        }
        let payload = object["payload"] ?? NSNull()
        switch operation {
        case "loadState", "importBackup", "loadAccountConfig", "loadSyncState", "loadSyncJournal", "clearSyncJournal", "discardSyncJournal",
             "receipt.keyStatus", "receipt.setKey", "receipt.pickImage", "receipt.queue", "receipt.pairing",
             "receipt.scan", "receipt.status", "receipt.inbox":
            guard payload is NSNull else { throw NativeError.invalid("Payload muss null sein") }
        case "saveState", "replaceState", "exportBackup":
            guard let value = payload as? [String: Any],
                  value.count == 1, value["data"] is [String: Any] else {
                throw NativeError.invalid("Desktop-Daten fehlen")
            }
        case "saveAccountConfig", "saveSyncState":
            let key = operation == "saveAccountConfig" ? "config" : "state"
            guard let value = payload as? [String: Any], value.count == 1,
                  value[key] is [String: Any] else { throw NativeError.invalid("Ungültiger \(key)-Payload") }
        case "beginSyncJournal":
            guard let value = payload as? [String: Any], value.count == 1, value["journal"] is [String: Any] else {
                throw NativeError.invalid("Ungültiger Journal-Payload")
            }
            try limitedJournal(value)
        case "confirmSyncJournal":
            guard let value = payload as? [String: Any], Set(value.keys) == ["file", "sha"],
                  let file = value["file"] as? String, let sha = value["sha"] as? String,
                  file.utf8.count <= 16, sha.utf8.count <= 64 else { throw NativeError.invalid("Ungültige Journal-Bestätigung") }
        case "github":
            guard let value = payload as? [String: Any], value["action"] is String else {
                throw NativeError.invalid("GitHub-Aktion fehlt")
            }
        case "receipt.extract":
            // Der Verweis ist nur ein Dateiname im Ordner "receipts/" - kein Pfad.
            guard let value = payload as? [String: Any], value.count == 1,
                  let imageRef = value["imageRef"] as? String, !imageRef.isEmpty, imageRef.utf8.count <= 200,
                  !imageRef.contains("/"), !imageRef.contains("..") else {
                throw NativeError.invalid("Ungültiger Beleg-Verweis")
            }
        case "receipt.dismiss":
            guard let value = payload as? [String: Any], value.count == 1,
                  let imageRef = value["imageRef"] as? String, !imageRef.isEmpty, imageRef.utf8.count <= 200,
                  !imageRef.contains("/"), !imageRef.contains(".."), imageRef.hasSuffix(".jpg") else {
                throw NativeError.invalid("Ungültiger Beleg-Verweis")
            }
        default: throw NativeError.invalid("Unbekannte Operation")
        }
        return BridgeCall(id: id, operation: operation, payload: payload)
    }

    private static func limitedJournal(_ value: Any) throws {
        var elements = 0, bytes = 0
        func visit(_ value: Any, depth: Int) throws {
            elements += 1
            guard depth <= 32, elements <= 100_000 else { throw NativeError.invalid("Journal-Payload zu tief oder zu umfangreich") }
            if let object = value as? [String: Any] {
                for (key, child) in object { bytes += key.utf8.count + 8; try visit(child, depth: depth + 1) }
            } else if let list = value as? [Any] {
                for child in list { try visit(child, depth: depth + 1) }
            } else if let string = value as? String { bytes += string.utf8.count + 8 }
            else { bytes += 32 }
            guard bytes <= 4 * 1024 * 1024 else { throw NativeError.invalid("Journal-Payload zu groß") }
        }
        try visit(value, depth: 0)
    }

    static func validFrame(isMainFrame: Bool, scheme: String?, host: String?, port: Int?, expectedPort: UInt16) -> Bool {
        isMainFrame && scheme == "http" && host == "127.0.0.1" && port == Int(expectedPort)
    }
}
