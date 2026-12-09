import Foundation
import Darwin

enum NativeError: Error {
    case invalid(String)
    case io(String)
    case cancelled
    case unavailable
    case transport(String, String)

    var code: String {
        switch self {
        case .invalid: return "INVALID_DATA"
        case .io: return "STORAGE_ERROR"
        case .cancelled: return "USER_CANCELLED"
        case .unavailable: return "GITHUB_UNAVAILABLE"
        case .transport(let code, _): return code
        }
    }
    var message: String {
        switch self {
        case .invalid(let value), .io(let value): return value
        case .cancelled: return "Dateiauswahl abgebrochen"
        case .unavailable: return "GitHub-Synchronisierung ist noch nicht verfügbar"
        case .transport(_, let message): return message
        }
    }
}

enum NativeJSON {
    static let maximumBytes = 32 * 1024 * 1024
    private static let safeInteger = 9_007_199_254_740_991 as Int64
    private static let rootArrays = ["goals", "refunds"]
    private static let groups: [String: [String]] = [
        "ledger": ["accounts", "categories", "transactions", "transfers", "recurring"],
        "budget": ["months", "templates", "carryovers"],
        "plans": ["events", "links"],
        "envelopes": ["buckets", "allocations"]
    ]

    static func parse(_ bytes: Data) throws -> [String: Any] {
        guard bytes.count <= maximumBytes else { throw NativeError.invalid("JSON-Datei zu groß") }
        let value = try JSONSerialization.jsonObject(with: bytes, options: [.fragmentsAllowed])
        guard let root = value as? [String: Any] else { throw NativeError.invalid("JSON-Wurzel muss ein Objekt sein") }
        try validate(root)
        return root
    }

    static func encode(_ root: [String: Any]) throws -> Data {
        try validate(root)
        let bytes = try JSONSerialization.data(withJSONObject: root, options: [.sortedKeys])
        guard bytes.count <= maximumBytes else { throw NativeError.invalid("JSON-Datei zu groß") }
        return bytes
    }

    static func validate(_ root: [String: Any]) throws {
        guard let version = root["budgetDesktopVersion"] as? NSNumber,
              CFGetTypeID(version) != CFBooleanGetTypeID(), version.intValue == 1,
              version.doubleValue == 1 else {
            throw NativeError.invalid("Unbekannte Desktop-Datenversion")
        }
        for key in rootArrays {
            guard root[key] is [Any] else { throw NativeError.invalid("Fehlender Bereich: \(key)") }
        }
        for (group, arrays) in groups {
            guard let object = root[group] as? [String: Any] else { throw NativeError.invalid("Fehlender Bereich: \(group)") }
            for key in arrays where !(object[key] is [Any]) {
                throw NativeError.invalid("Fehlende Liste: \(group).\(key)")
            }
            if group == "ledger" && !(object["settings"] is [String: Any]) {
                throw NativeError.invalid("Fehlende Ledger-Einstellungen")
            }
            if group == "envelopes" && object["settings"] == nil {
                throw NativeError.invalid("Fehlende Umschlag-Einstellungen")
            }
        }
        try walk(root, depth: 0, path: "")
    }

    private static func walk(_ value: Any, depth: Int, path: String) throws {
        guard depth <= 40 else { throw NativeError.invalid("JSON zu tief verschachtelt") }
        if let object = value as? [String: Any] {
            for (key, child) in object {
                let name = key.lowercased().filter { $0.isLetter || $0.isNumber }
                if ["token", "password", "passwd", "secret", "credential", "apikey", "accesskey", "authorization", "privatekey"].contains(where: name.contains) {
                    throw NativeError.invalid("Zugangsdaten dürfen nicht im Desktop-Root stehen")
                }
                if key.hasSuffix("Cents") {
                    if child is NSNull && key == "limitCents" &&
                        (path == "budget.months[]" || path == "budget.templates[]") { continue }
                    guard let number = child as? NSNumber,
                          CFGetTypeID(number) != CFBooleanGetTypeID(),
                          number.doubleValue.isFinite,
                          floor(number.doubleValue) == number.doubleValue,
                          abs(number.doubleValue) <= Double(safeInteger) else {
                        throw NativeError.invalid("Ungültiger Centbetrag")
                    }
                }
                try walk(child, depth: depth + 1, path: path.isEmpty ? key : "\(path).\(key)")
            }
        } else if let list = value as? [Any] {
            for child in list { try walk(child, depth: depth + 1, path: "\(path)[]") }
        } else if let number = value as? NSNumber {
            guard number.doubleValue.isFinite else { throw NativeError.invalid("Ungültige Zahl") }
        }
    }

    static func backupRoot(from bytes: Data) throws -> [String: Any] {
        guard bytes.count <= maximumBytes else { throw NativeError.invalid("Backup-Datei zu groß") }
        let object = try JSONSerialization.jsonObject(with: bytes)
        guard let backup = object as? [String: Any],
              let meta = backup["meta"] as? [String: Any],
              let app = meta["app"] as? String,
              let version = meta["version"] as? NSNumber,
              CFGetTypeID(version) != CFBooleanGetTypeID() else {
            throw NativeError.invalid("Unbekanntes Backupformat")
        }
        if app == "CashCountDesktop" && version.intValue == 1 && version.doubleValue == 1,
           let root = backup["data"] as? [String: Any] {
            try validate(root)
            return root
        }
        if app == "CashCount" && version.intValue == 2 && version.doubleValue == 2 {
            guard backup["settings"] is [String: Any],
                  ["accounts", "categories", "transactions", "transfers", "recurring"].allSatisfy({ backup[$0] is [Any] }) else {
                throw NativeError.invalid("Unvollständiges mobiles Backup")
            }
            // Mobile v2 may retain pre-account transactions and rules. Resolve only
            // absent IDs in this imported copy, using the existing default account.
            guard let settings = backup["settings"] as? [String: Any],
                  let accounts = backup["accounts"] as? [[String: Any]],
                  let transactions = backup["transactions"] as? [[String: Any]],
                  let recurring = backup["recurring"] as? [[String: Any]] else {
                throw NativeError.invalid("Unvollständiges mobiles Backup")
            }
            let needsDefault = (transactions + recurring).contains { $0["accountId"] == nil }
            var defaultAccountId: String?
            if needsDefault {
                guard let id = settings["defaultAccountId"] as? String, !id.isEmpty,
                      accounts.contains(where: { $0["id"] as? String == id }) else {
                    throw NativeError.invalid("Alte Buchungen oder Regeln benötigen ein gültiges Standardkonto")
                }
                defaultAccountId = id
            }
            func resolved(_ rows: [[String: Any]]) -> [[String: Any]] {
                rows.map { row in
                    guard row["accountId"] == nil else { return row }
                    var copy = row
                    copy["accountId"] = defaultAccountId!
                    return copy
                }
            }
            let root: [String: Any] = [
                "budgetDesktopVersion": 1,
                "ledger": ["settings": settings, "accounts": accounts,
                           "categories": backup["categories"]!, "transactions": resolved(transactions),
                           "transfers": backup["transfers"]!, "recurring": resolved(recurring)],
                "budget": ["months": [], "templates": [], "carryovers": []],
                "plans": ["events": [], "links": []], "goals": [],
                "envelopes": ["settings": NSNull(), "buckets": [], "allocations": []], "refunds": []
            ]
            try validate(root)
            return root
        }
        throw NativeError.invalid("Unbekanntes Backupformat")
    }

    static func exportBackup(_ root: [String: Any]) throws -> Data {
        _ = try encode(root)
        let backup: [String: Any] = [
            "meta": ["app": "CashCountDesktop", "version": 1,
                     "exportedAt": ISO8601DateFormatter().string(from: Date())],
            "data": root
        ]
        let bytes = try JSONSerialization.data(withJSONObject: backup, options: [.sortedKeys, .prettyPrinted])
        guard bytes.count <= maximumBytes else { throw NativeError.invalid("Backup-Datei zu groß") }
        return bytes
    }
}

final class NativeStore {
    let directory: URL
    var stateURL: URL { directory.appendingPathComponent("desktop-state.json") }
    var configURL: URL { directory.appendingPathComponent("account-config.json") }
    var syncURL: URL { directory.appendingPathComponent("sync-state.json") }

    init(directory: URL? = nil) {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        self.directory = directory ?? base.appendingPathComponent("de.sws.cashcount.budget", isDirectory: true)
    }

    private func prepareDirectory() throws {
        let path = directory.path
        let parent = directory.deletingLastPathComponent()
        var parentMetadata = stat()
        guard lstat(parent.path, &parentMetadata) == 0,
              (parentMetadata.st_mode & S_IFMT) == S_IFDIR,
              parentMetadata.st_uid == getuid() else { throw NativeError.io("Unsicheres übergeordnetes Datenverzeichnis") }
        var metadata = stat()
        if lstat(path, &metadata) == 0 {
            guard (metadata.st_mode & S_IFMT) == S_IFDIR else { throw NativeError.io("Ungültiges Datenverzeichnis") }
            guard metadata.st_uid == getuid() else { throw NativeError.io("Fremdes Datenverzeichnis") }
            guard chmod(path, 0o700) == 0 else { throw NativeError.io("Verzeichnisrechte konnten nicht gesetzt werden") }
        } else {
            guard mkdir(path, 0o700) == 0 else { throw NativeError.io("Datenverzeichnis konnte nicht erstellt werden") }
        }
    }

    func load() throws -> [String: Any]? {
        guard let bytes = try read(stateURL) else { return nil }
        return try NativeJSON.parse(bytes)
    }

    private func read(_ url: URL) throws -> Data? {
        try prepareDirectory()
        var metadata = stat()
        if lstat(url.path, &metadata) != 0 {
            if errno == ENOENT { return nil }
            throw NativeError.io("Desktop-Daten konnten nicht gelesen werden")
        }
        guard (metadata.st_mode & S_IFMT) == S_IFREG,
              metadata.st_uid == getuid(), metadata.st_size <= NativeJSON.maximumBytes else { throw NativeError.io("Ungültige Desktop-Datendatei") }
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW)
        guard fd >= 0 else { throw NativeError.io("Desktop-Daten konnten nicht geöffnet werden") }
        defer { close(fd) }
        var opened = stat()
        guard fstat(fd, &opened) == 0, (opened.st_mode & S_IFMT) == S_IFREG,
              opened.st_uid == getuid(), opened.st_size <= NativeJSON.maximumBytes else { throw NativeError.io("Unsichere Datendatei") }
        return try FileHandle(fileDescriptor: fd, closeOnDealloc: false).readToEnd() ?? Data()
    }

    func save(_ root: [String: Any]) throws {
        let bytes = try NativeJSON.encode(root)
        try prepareDirectory()
        try Self.atomicWrite(bytes, to: stateURL)
    }

    func replaceState(_ root: [String: Any]) throws {
        // Validate the replacement before touching either persistent file.
        let replacement = try NativeJSON.encode(root)
        if let current = try read(stateURL) {
            _ = try NativeJSON.parse(current)
            try Self.atomicWrite(current, to: directory.appendingPathComponent("before-import.json"))
        }
        try Self.atomicWrite(replacement, to: stateURL)
    }

    func loadAccountConfig() throws -> [String: Any] {
        guard let bytes = try read(configURL) else { return ["additionalAccounts": []] }
        let object = try JSONSerialization.jsonObject(with: bytes)
        guard let config = object as? [String: Any] else { throw NativeError.invalid("Ungültige Kontenkonfiguration") }
        try Self.validateAccountConfig(config)
        return config
    }

    func saveAccountConfig(_ config: [String: Any]) throws {
        try Self.validateAccountConfig(config)
        let bytes = try JSONSerialization.data(withJSONObject: config, options: [.sortedKeys])
        try prepareDirectory()
        try Self.atomicWrite(bytes, to: configURL)
    }

    private static func validateAccountConfig(_ config: [String: Any]) throws {
        guard Set(config.keys) == ["additionalAccounts"], let accounts = config["additionalAccounts"] as? [[String: Any]] else {
            throw NativeError.invalid("Kontenkonfiguration braucht additionalAccounts[]")
        }
        var ids = Set<String>(), names = Set<String>()
        for item in accounts {
            guard Set(item.keys) == ["id", "name", "startBalanceCents"],
                  let id = item["id"] as? String, !id.isEmpty, id == id.trimmingCharacters(in: .whitespacesAndNewlines),
                  let name = item["name"] as? String,
                  !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  !id.unicodeScalars.contains(where: { $0.properties.generalCategory == .control || $0.properties.generalCategory == .format }),
                  !name.unicodeScalars.contains(where: { $0.properties.generalCategory == .control || $0.properties.generalCategory == .format }),
                  let amount = item["startBalanceCents"] as? NSNumber,
                  CFGetTypeID(amount) != CFBooleanGetTypeID(), amount.doubleValue.isFinite,
                  floor(amount.doubleValue) == amount.doubleValue,
                  abs(amount.doubleValue) <= 9_007_199_254_740_991 else {
                throw NativeError.invalid("Ungültiges Zusatzkonto")
            }
            let normalized = name.precomposedStringWithCompatibilityMapping
                .components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
                .lowercased()
            guard ids.insert(id).inserted, names.insert(normalized).inserted else { throw NativeError.invalid("Doppelte Zusatzkonto-ID oder -Name") }
        }
    }

    func loadSyncState(repo: String) throws -> [String: Any]? {
        try Self.validateSyncRepo(repo)
        return try readSyncRepos()[repo]
    }

    func saveSyncState(_ state: [String: Any], repo: String) throws {
        try Self.validateSyncRepo(repo)
        guard state["repo"] == nil else { throw NativeError.invalid("Ungültiger Sync-Checkpoint") }
        try Self.validateSyncState(state.merging(["repo": repo]) { current, _ in current })
        var repos = try readSyncRepos()
        var entry = state
        entry["version"] = 1
        repos[repo] = entry
        let bytes = try JSONSerialization.data(withJSONObject: ["version": 1, "repos": repos], options: [.sortedKeys])
        guard bytes.count <= NativeJSON.maximumBytes else { throw NativeError.invalid("Sync-Checkpoints zu groß") }
        try Self.atomicWrite(bytes, to: syncURL)
    }

    private func readSyncRepos() throws -> [String: [String: Any]] {
        guard let bytes = try read(syncURL) else { return [:] }
        let object = try JSONSerialization.jsonObject(with: bytes)
        guard let stored = object as? [String: Any] else { throw NativeError.invalid("Ungültiger Sync-Checkpoint") }
        if stored.keys.contains("repos") {
            guard Set(stored.keys) == ["version", "repos"],
                  let version = stored["version"] as? NSNumber,
                  CFGetTypeID(version) != CFBooleanGetTypeID(), version.doubleValue == 1,
                  let rawRepos = stored["repos"] as? [String: Any] else {
                throw NativeError.invalid("Ungültige Sync-Checkpoint-Version")
            }
            var repos: [String: [String: Any]] = [:]
            for (repo, rawEntry) in rawRepos {
                try Self.validateSyncRepo(repo)
                guard let entry = rawEntry as? [String: Any], entry["repo"] == nil,
                      entry["version"] != nil else { throw NativeError.invalid("Ungültiger Sync-Checkpoint") }
                try Self.validateSyncState(entry.merging(["repo": repo]) { current, _ in current })
                repos[repo] = entry
            }
            return repos
        }
        // The native v1 file held one checkpoint with its repository inside the entry.
        try Self.validateSyncState(stored)
        let repo = stored["repo"] as! String
        var entry = stored
        entry.removeValue(forKey: "repo")
        entry["version"] = 1
        return [repo: entry]
    }

    private static func validateSyncRepo(_ repo: String) throws {
        guard repo.range(of: "^[A-Za-z0-9][A-Za-z0-9._-]{0,99}/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$", options: .regularExpression) != nil,
              !repo.split(separator: "/").contains("..") else {
            throw NativeError.invalid("Ungültiges Sync-Repository")
        }
    }

    private static func validateSyncState(_ state: [String: Any]) throws {
        let required: Set<String> = ["repo", "ledgerSha", "budgetSha", "ledgerHash", "budgetHash", "budgetRevision"]
        let keys = Set(state.keys)
        guard required.isSubset(of: keys),
              keys.subtracting(required).isSubset(of: ["version", "pendingBudget"]),
              (state["version"] == nil || (state["version"] is NSNumber &&
                CFGetTypeID(state["version"] as! NSNumber) != CFBooleanGetTypeID() &&
                (state["version"] as! NSNumber).doubleValue == 1)),
              (state["pendingBudget"] == nil || (state["pendingBudget"] is NSNumber &&
                CFGetTypeID(state["pendingBudget"] as! NSNumber) == CFBooleanGetTypeID())),
              let repo = state["repo"] as? String,
              let revision = state["budgetRevision"] as? NSNumber,
              CFGetTypeID(revision) != CFBooleanGetTypeID(), revision.int64Value >= 0,
              revision.doubleValue == Double(revision.int64Value),
              revision.doubleValue <= 9_007_199_254_740_991 else { throw NativeError.invalid("Ungültiger Sync-Checkpoint") }
        try validateSyncRepo(repo)
        for key in ["ledgerSha", "budgetSha", "ledgerHash", "budgetHash"] {
            if state[key] is NSNull { continue }
            guard let value = state[key] as? String, !value.isEmpty, value.count <= 256 else {
                throw NativeError.invalid("Ungültiger Sync-Checkpoint")
            }
        }
    }

    static func atomicWrite(_ bytes: Data, to destination: URL) throws {
        let folder = destination.deletingLastPathComponent()
        let temporary = folder.appendingPathComponent(".\(UUID().uuidString).tmp")
        let descriptor = open(temporary.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        guard descriptor >= 0 else { throw NativeError.io("Temporäre Datei konnte nicht erstellt werden") }
        var shouldRemove = true
        defer { close(descriptor); if shouldRemove { unlink(temporary.path) } }
        try bytes.withUnsafeBytes { raw in
            guard let pointer = raw.baseAddress else { return }
            var offset = 0
            while offset < raw.count {
                let written = write(descriptor, pointer.advanced(by: offset), raw.count - offset)
                if written < 0 && errno == EINTR { continue }
                guard written > 0 else { throw NativeError.io("Schreiben fehlgeschlagen") }
                offset += written
            }
        }
        guard fsync(descriptor) == 0 else { throw NativeError.io("Synchronisieren fehlgeschlagen") }
        var metadata = stat()
        if lstat(destination.path, &metadata) == 0 && ((metadata.st_mode & S_IFMT) != S_IFREG || metadata.st_uid != getuid()) {
            throw NativeError.io("Zieldatei ist keine reguläre Datei")
        }
        guard rename(temporary.path, destination.path) == 0 else { throw NativeError.io("Atomarer Ersatz fehlgeschlagen") }
        shouldRemove = false
        let dirDescriptor = open(folder.path, O_RDONLY | O_DIRECTORY)
        guard dirDescriptor >= 0 else { throw NativeError.io("Verzeichnis konnte nicht synchronisiert werden") }
        defer { close(dirDescriptor) }
        guard fsync(dirDescriptor) == 0 else { throw NativeError.io("Verzeichnis-Sync fehlgeschlagen") }
    }
}
