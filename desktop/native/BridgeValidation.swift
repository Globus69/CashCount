import Foundation

struct BridgeCall {
    let id: String
    let operation: String
    let payload: Any
}

enum BridgeValidation {
    static let operations: Set<String> = ["loadState", "saveState", "replaceState", "importBackup", "exportBackup", "loadAccountConfig", "saveAccountConfig", "loadSyncState", "saveSyncState", "github"]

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
        case "loadState", "importBackup", "loadAccountConfig", "loadSyncState":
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
        case "github":
            guard let value = payload as? [String: Any], value["action"] is String else {
                throw NativeError.invalid("GitHub-Aktion fehlt")
            }
        default: throw NativeError.invalid("Unbekannte Operation")
        }
        return BridgeCall(id: id, operation: operation, payload: payload)
    }

    static func validFrame(isMainFrame: Bool, scheme: String?, host: String?, port: Int?, expectedPort: UInt16) -> Bool {
        isMainFrame && scheme == "http" && host == "127.0.0.1" && port == Int(expectedPort)
    }
}
