import Foundation

func check(_ condition: Bool, _ label: String) {
    guard condition else { fatalError("FAIL: \(label)") }
    print("PASS: \(label)")
}

func rejects(_ label: String, _ body: () throws -> Void) {
    do { try body(); fatalError("FAIL: \(label)") }
    catch is NativeError { print("PASS: \(label)") }
    catch { fatalError("FAIL: \(label): \(error)") }
}

let sandbox = FileManager.default.temporaryDirectory.appendingPathComponent("cashcount-native-tests-\(UUID().uuidString)")
try FileManager.default.createDirectory(at: sandbox, withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: sandbox) }
let store = NativeStore(directory: sandbox.appendingPathComponent("state"))
let empty: [String: Any] = [
    "budgetDesktopVersion": 1,
    "ledger": ["settings": [:], "accounts": [], "categories": [], "transactions": [], "transfers": [], "recurring": []],
    "budget": ["months": [], "templates": [], "carryovers": []],
    "plans": ["events": [], "links": []],
    "goals": [], "envelopes": ["settings": NSNull(), "buckets": [], "allocations": []],
    "refunds": []
]

check(try store.load() == nil, "frischer Speicher liefert null")
try store.save(empty)
check(try store.load() != nil, "gültiger Root gespeichert")
var nullable = empty
nullable["budget"] = ["months": [["month": "2026-12", "limitCents": NSNull(), "categoryLimits": []]],
                      "templates": [["id": "t", "name": "Test", "limitCents": NSNull(), "categoryLimits": []]], "carryovers": []]
try store.save(nullable)
check(try store.load() != nil, "gültiges null-Monats- und Vorlagenlimit")
var wrongNull = empty
wrongNull["goals"] = [["targetCents": NSNull()]]
rejects("andere null-Centbeträge abgewiesen") { try store.save(wrongNull) }
try store.save(empty)
let stateAttrs = try FileManager.default.attributesOfItem(atPath: store.stateURL.path)
let dirAttrs = try FileManager.default.attributesOfItem(atPath: store.directory.path)
check(((stateAttrs[.posixPermissions] as? NSNumber)?.intValue ?? -1) == 0o600, "Datei 0600")
check(((dirAttrs[.posixPermissions] as? NSNumber)?.intValue ?? -1) == 0o700, "Datenroot 0700")

var badVersion = empty
badVersion["budgetDesktopVersion"] = 2
rejects("fremde Version abgewiesen") { try store.save(badVersion) }
check(try store.load() != nil, "alter Root nach Validierungsfehler erhalten")

var badCents = empty
badCents["goals"] = [["targetCents": 1.5]]
rejects("gebrochene Centzahl abgewiesen") { try store.save(badCents) }
badCents["goals"] = [["targetCents": 9_007_199_254_740_992]]
rejects("unsichere Centzahl abgewiesen") { try store.save(badCents) }

var secret = empty
secret["ledger"] = ["settings": ["githubToken": "synthetisch"], "accounts": [], "categories": [], "transactions": [], "transfers": [], "recurring": []]
rejects("Geheimfeld abgewiesen") { try store.save(secret) }
rejects("Geheimfeld im Export abgewiesen") { _ = try NativeJSON.exportBackup(secret) }

let exported = try NativeJSON.exportBackup(empty)
check(try NativeJSON.backupRoot(from: exported)["budgetDesktopVersion"] as? Int == 1, "Backup-Rundlauf")
let mobile: [String: Any] = ["meta": ["app": "CashCount", "version": 2],
    "settings": [:], "accounts": [], "categories": [], "transactions": [], "transfers": [], "recurring": []]
let mobileBytes = try JSONSerialization.data(withJSONObject: mobile)
let mobileRoot = try NativeJSON.backupRoot(from: mobileBytes)
check((mobileRoot["ledger"] as? [String: Any])?["accounts"] is [Any], "mobiles v2-Backup gelesen")
check((mobileRoot["annotations"] as? [Any])?.isEmpty == true, "mobiles v2-Backup ergänzt annotations[]")
var legacyMobile = mobile
legacyMobile["settings"] = ["defaultAccountId": "main"]
legacyMobile["accounts"] = [["id": "main", "name": "Bar", "startBalanceCents": -10], ["id": "other", "name": "Bank", "startBalanceCents": 50]]
legacyMobile["transactions"] = [["id": "old", "amountCents": 100], ["id": "null-acc", "accountId": NSNull(), "amountCents": 50], ["id": "empty-acc", "accountId": "  ", "amountCents": 15], ["id": "new", "accountId": "other", "amountCents": 25]]
legacyMobile["recurring"] = [["id": "rule", "amountCents": 10]]
let legacyBytes = try JSONSerialization.data(withJSONObject: legacyMobile)
let legacyRoot = try NativeJSON.backupRoot(from: legacyBytes)
check((legacyRoot["annotations"] as? [Any])?.isEmpty == true, "Legacy-Mobile-v2-Backup ergänzt annotations[]")
let legacyLedger = legacyRoot["ledger"] as! [String: Any]
let legacyTransactions = legacyLedger["transactions"] as! [[String: Any]]
check(legacyTransactions[0]["accountId"] as? String == "main" && legacyTransactions[1]["accountId"] as? String == "main" && legacyTransactions[2]["accountId"] as? String == "main" && legacyTransactions[3]["accountId"] as? String == "other", "nur fehlende mobile Buchungskonten ergänzt")
check((legacyLedger["recurring"] as! [[String: Any]])[0]["accountId"] as? String == "main", "fehlendes mobiles Regelkonto ergänzt")
check((legacyMobile["transactions"] as! [[String: Any]])[0]["accountId"] == nil, "mobiles Quellobjekt unverändert")
var invalidLegacy = legacyMobile
invalidLegacy["settings"] = ["defaultAccountId": "unknown"]
rejects("ungültiges mobiles Standardkonto abgewiesen") { _ = try NativeJSON.backupRoot(from: JSONSerialization.data(withJSONObject: invalidLegacy)) }
rejects("falsches Backupformat abgewiesen") { _ = try NativeJSON.backupRoot(from: Data("{}".utf8)) }
let oldBytes = try Data(contentsOf: store.stateURL)
try store.replaceState(nullable)
let backupURL = store.directory.appendingPathComponent("before-import.json")
check(try Data(contentsOf: backupURL) == oldBytes, "Import-Sicherung entspricht altem Root bytegenau")
check(try Data(contentsOf: store.stateURL) != oldBytes, "Import ersetzt Root")
let replacementBytes = try Data(contentsOf: store.stateURL)
rejects("ungültiger Ersatz lässt Root und Sicherung unverändert") { try store.replaceState(badVersion) }
check(try Data(contentsOf: store.stateURL) == replacementBytes && Data(contentsOf: backupURL) == oldBytes, "Validierungsfehler ohne Teilersatz")
try FileManager.default.removeItem(at: backupURL)
try FileManager.default.createDirectory(at: backupURL, withIntermediateDirectories: false)
rejects("Sicherungsfehler lässt alten Root unangetastet") { try store.replaceState(empty) }
check(try Data(contentsOf: store.stateURL) == replacementBytes, "Root nach Sicherungsfehler erhalten")
try FileManager.default.removeItem(at: backupURL)
try store.save(empty)
check(!FileManager.default.fileExists(atPath: backupURL.path), "gewöhnliches Save erzeugt keine Import-Sicherung")

// F12: optionales Wurzel-Array annotations[]
let legacyV1Loaded = try store.load()
check(legacyV1Loaded != nil && legacyV1Loaded?["annotations"] == nil, "älterer v1-Root ohne annotations bleibt ladbar")
let legacyV1Imported = try NativeJSON.backupRoot(from: exported)
check(legacyV1Imported["budgetDesktopVersion"] as? Int == 1 && legacyV1Imported["annotations"] == nil, "älteres v1-Backup ohne annotations bleibt importierbar")

var withAnnotations = empty
let sampleAnnotations: [[String: Any]] = [
    [
        "id": "ann-1",
        "transactionId": "tx-1",
        "costType": "fixed",
        "scope": "private",
        "merchant": "Stadtwerke",
        "location": "Berlin",
        "tags": ["energie", "monatlich"],
        "note": "Abschlag Strom"
    ],
    [
        "id": "ann-2",
        "transactionId": "tx-2",
        "costType": "variable",
        "scope": "work",
        "merchant": "Bäckerei Nord",
        "location": "Hamburg",
        "tags": [],
        "note": ""
    ]
]
withAnnotations["annotations"] = sampleAnnotations
try store.save(withAnnotations)
let loadedAnnotated = try store.load()
let loadedAnnotations = loadedAnnotated?["annotations"] as? [[String: Any]]
check(loadedAnnotations?.count == 2 &&
      loadedAnnotations?[0]["id"] as? String == "ann-1" &&
      loadedAnnotations?[0]["transactionId"] as? String == "tx-1" &&
      loadedAnnotations?[0]["costType"] as? String == "fixed" &&
      loadedAnnotations?[0]["scope"] as? String == "private" &&
      loadedAnnotations?[0]["merchant"] as? String == "Stadtwerke" &&
      loadedAnnotations?[0]["location"] as? String == "Berlin" &&
      (loadedAnnotations?[0]["tags"] as? [String]) == ["energie", "monatlich"] &&
      loadedAnnotations?[0]["note"] as? String == "Abschlag Strom" &&
      loadedAnnotations?[1]["costType"] as? String == "variable" &&
      loadedAnnotations?[1]["scope"] as? String == "work" &&
      loadedAnnotations?[1]["merchant"] as? String == "Bäckerei Nord" &&
      loadedAnnotations?[1]["location"] as? String == "Hamburg" &&
      (loadedAnnotations?[1]["tags"] as? [String]) == [] &&
      loadedAnnotations?[1]["note"] as? String == "",
      "Root mit annotations verlustfrei gespeichert und geladen")

let exportedAnnotated = try NativeJSON.exportBackup(withAnnotations)
let importedAnnotated = try NativeJSON.backupRoot(from: exportedAnnotated)
let importedAnnotations = importedAnnotated["annotations"] as? [[String: Any]]
check(importedAnnotations?.count == 2 &&
      importedAnnotations?[0]["costType"] as? String == "fixed" &&
      importedAnnotations?[0]["scope"] as? String == "private" &&
      importedAnnotations?[0]["merchant"] as? String == "Stadtwerke" &&
      importedAnnotations?[0]["location"] as? String == "Berlin" &&
      (importedAnnotations?[0]["tags"] as? [String]) == ["energie", "monatlich"] &&
      importedAnnotations?[0]["note"] as? String == "Abschlag Strom",
      "v1-Desktop-Backup erhält annotations verlustfrei")

try store.save(mobileRoot)
let savedMobileRoot = try store.load()
check((savedMobileRoot?["annotations"] as? [Any])?.isEmpty == true, "importierter Mobile-v2-Root mit annotations[] speicher- und ladbar")

var badAnnotations = empty
badAnnotations["annotations"] = ["not": "an-array"]
rejects("annotations als Objekt abgewiesen") { try store.save(badAnnotations) }
badAnnotations["annotations"] = "keine-liste"
rejects("annotations als String abgewiesen") { try store.save(badAnnotations) }
badAnnotations["annotations"] = 42
rejects("annotations als Zahl abgewiesen") { try store.save(badAnnotations) }
badAnnotations["annotations"] = NSNull()
rejects("annotations als null abgewiesen") { try store.save(badAnnotations) }
badAnnotations["annotations"] = ["kein-objekt"]
rejects("annotations mit Nicht-Objekt-Element abgewiesen") { try store.save(badAnnotations) }
badAnnotations["annotations"] = [["id": "ok"], 123]
rejects("annotations mit gemischtem Nicht-Objekt-Element abgewiesen") { try store.save(badAnnotations) }

var secretAnnotation = empty
secretAnnotation["annotations"] = [["id": "ann-s", "costType": "fixed", "apiToken": "synthetisch"]]
rejects("Geheimfeld direkt in annotations beim Speichern abgewiesen") { try store.save(secretAnnotation) }
rejects("Geheimfeld direkt in annotations beim Export abgewiesen") { _ = try NativeJSON.exportBackup(secretAnnotation) }
let secretAnnotationBackup = try JSONSerialization.data(withJSONObject: ["meta": ["app": "CashCountDesktop", "version": 1], "data": secretAnnotation])
rejects("Geheimfeld direkt in annotations beim Backup-Import abgewiesen") { _ = try NativeJSON.backupRoot(from: secretAnnotationBackup) }
secretAnnotation["annotations"] = [["id": "ann-s2", "meta": ["password": "synthetisch"]]]
rejects("verschachteltes Geheimfeld in annotations abgewiesen") { try store.save(secretAnnotation) }

var deepAnnotationValue: Any = "ende"
for _ in 0..<40 { deepAnnotationValue = ["nested": deepAnnotationValue] }
var deepAnnotation = empty
deepAnnotation["annotations"] = [["id": "ann-deep", "extra": deepAnnotationValue]]
rejects("übermäßig tief verschachtelte annotations abgewiesen") { try store.save(deepAnnotation) }

var invalidTypeAnnotation = empty
invalidTypeAnnotation["annotations"] = [["id": "ann-nan", "extra": Double.nan]]
rejects("ungültige Zahl in annotations abgewiesen") { try store.save(invalidTypeAnnotation) }
invalidTypeAnnotation["annotations"] = [["id": "ann-date", "extra": Date()]]
rejects("ungültiger JSON-Typ in annotations abgewiesen") { try store.save(invalidTypeAnnotation) }

try store.save(empty)

let impossible = sandbox.appendingPathComponent("directory-target")
try FileManager.default.createDirectory(at: impossible, withIntermediateDirectories: false)
rejects("Schreibfehler ohne Teilersatz") { try NativeStore.atomicWrite(Data("neu".utf8), to: impossible) }
check(try store.load() != nil, "Root nach Schreibfehler erhalten")
let config: [String: Any] = ["additionalAccounts": [["id": "extra-1", "name": "Zusatz", "startBalanceCents": -125]]]
check(try (store.loadAccountConfig()["additionalAccounts"] as? [Any])?.isEmpty == true, "leere Konto-Config")
try store.saveAccountConfig(config)
check(try (store.loadAccountConfig()["additionalAccounts"] as? [Any])?.count == 1, "Konto-Config Rundlauf")
check(((try FileManager.default.attributesOfItem(atPath: store.configURL.path)[.posixPermissions]) as? NSNumber)?.intValue == 0o600, "Konto-Config 0600")
rejects("doppelte Konto-ID") { try store.saveAccountConfig(["additionalAccounts": [["id": "x", "name": "A", "startBalanceCents": 1], ["id": "x", "name": "B", "startBalanceCents": 2]]]) }
let checkpoint: [String: Any] = ["version": 1, "ledgerSha": NSNull(), "budgetSha": NSNull(), "ledgerHash": "hash-a", "budgetHash": "hash-b", "budgetRevision": 0]
check(try store.loadSyncState(repo: "owner/repo") == nil, "fehlender Checkpoint null")
try store.saveSyncState(checkpoint, repo: "owner/repo")
check(try store.loadSyncState(repo: "owner/repo")?["ledgerHash"] as? String == "hash-a", "Checkpoint Rundlauf")
check(try store.loadSyncState(repo: "owner/repo")?["version"] as? Int == 1, "Core-Checkpoint-Version 1 nach Neustart")
let persistedCheckpoint = try JSONSerialization.jsonObject(with: Data(contentsOf: store.syncURL)) as! [String: Any]
check(persistedCheckpoint["version"] as? Int == 1 && (persistedCheckpoint["repos"] as? [String: Any])?["owner/repo"] != nil, "versioniertes Repository-Mapping privat persistiert")
check(((try FileManager.default.attributesOfItem(atPath: store.syncURL.path)[.posixPermissions]) as? NSNumber)?.intValue == 0o600, "Checkpoint 0600")
check(try store.loadSyncState(repo: "other/repo") == nil, "fremdes Repository kein Checkpoint")
let journalBase: [String: Any] = ["version": 1, "ledgerSha": NSNull(), "budgetSha": NSNull(),
    "ledgerHash": NSNull(), "budgetHash": NSNull(), "budgetRevision": 0]
let journalCandidate: [String: Any] = ["budget": empty["budget"]!, "plans": empty["plans"]!,
    "goals": empty["goals"]!, "envelopes": empty["envelopes"]!, "refunds": empty["refunds"]!]
let journal: [String: Any] = ["version": 1, "base": journalBase,
    "ledgerHash": String(repeating: "a", count: 64), "budgetHash": "f576427d4bc709084a3b2e5f06a967ed6cc7cc74c20dd8c6a8c2ed768ef3cb0a",
    "candidate": journalCandidate, "writesLedger": true]
check(try store.loadSyncJournal(repo: "owner/repo") == nil, "frisches Journal fehlt")
try store.beginSyncJournal(journal, repo: "owner/repo")
check(((try FileManager.default.attributesOfItem(atPath: store.syncJournalURL.path)[.posixPermissions]) as? NSNumber)?.intValue == 0o600, "Journal 0600")
rejects("offenes Journal nicht ersetzt") { try store.beginSyncJournal(journal, repo: "owner/repo") }
try store.beginSyncJournal(journal, repo: "other/repo")
try store.confirmSyncJournal(file: "ledger", sha: String(repeating: "c", count: 40), repo: "owner/repo")
let journalRestart = NativeStore(directory: store.directory)
check(try journalRestart.loadSyncJournal(repo: "owner/repo")?["confirmedLedgerSha"] as? String == String(repeating: "c", count: 40), "Ledger-Eigentum nach Neustart belegt")
check(try journalRestart.loadSyncJournal(repo: "other/repo")?["confirmedLedgerSha"] == nil, "Repository B bleibt getrennt")
rejects("doppelte Ledger-Bestätigung abgewiesen") { try store.confirmSyncJournal(file: "ledger", sha: String(repeating: "d", count: 40), repo: "owner/repo") }
try store.confirmSyncJournal(file: "budget", sha: String(repeating: "e", count: 40), repo: "owner/repo")
rejects("Journal ohne finalen Checkpoint bleibt erhalten") { try store.clearSyncJournal(repo: "owner/repo") }
rejects("bestätigtes Journal nicht verwerfbar") { try store.discardSyncJournal(repo: "owner/repo") }
let finalCheckpoint: [String: Any] = ["version": 1, "ledgerSha": String(repeating: "c", count: 40), "budgetSha": String(repeating: "e", count: 40),
    "ledgerHash": journal["ledgerHash"]!, "budgetHash": journal["budgetHash"]!, "budgetRevision": 1]
try store.saveSyncState(finalCheckpoint, repo: "owner/repo")
try store.clearSyncJournal(repo: "owner/repo")
check(try store.loadSyncJournal(repo: "owner/repo") == nil && store.loadSyncJournal(repo: "other/repo") != nil, "Journalabschluss nur für A")
rejects("Verwerfen ohne Journal abgewiesen") { try store.discardSyncJournal(repo: "owner/repo") }
try store.discardSyncJournal(repo: "other/repo")
check(try store.loadSyncJournal(repo: "other/repo") == nil, "unbestätigtes Journal verwerfbar")
try store.beginSyncJournal(journal, repo: "other/repo")
var malformedJournal = journal
malformedJournal["version"] = 2
rejects("fremde Journal-Version vor Write abgewiesen") { try store.beginSyncJournal(malformedJournal, repo: "owner/repo") }
var secretJournal = journal
var secretCandidate = journalCandidate
secretCandidate["budget"] = ["months": [], "templates": [], "carryovers": [], "githubToken": "synthetisch"]
secretJournal["candidate"] = secretCandidate
rejects("Geheimfeld im Journal abgewiesen") { try store.beginSyncJournal(secretJournal, repo: "owner/repo") }
check(try store.loadSyncJournal(repo: "owner/repo") == nil, "ungültiges Begin ohne Journal")
let validJournalMap = try Data(contentsOf: store.syncJournalURL)
try NativeStore.atomicWrite(try JSONSerialization.data(withJSONObject: ["version": 2, "repos": [:]]), to: store.syncJournalURL)
rejects("persistierte fremde Journal-Version abgewiesen") { _ = try store.loadSyncJournal(repo: "other/repo") }
rejects("fremde Journal-Version verhindert Begin") { try store.beginSyncJournal(journal, repo: "owner/repo") }
try NativeStore.atomicWrite(validJournalMap, to: store.syncJournalURL)
var pending = checkpoint
pending["pendingBudget"] = true
pending["ledgerSha"] = String(repeating: "a", count: 40)
pending["budgetSha"] = String(repeating: "b", count: 40)
try store.saveSyncState(pending, repo: "owner/repo")
var otherCheckpoint = checkpoint
otherCheckpoint["ledgerSha"] = String(repeating: "c", count: 40)
otherCheckpoint["budgetSha"] = String(repeating: "d", count: 40)
try store.saveSyncState(otherCheckpoint, repo: "other/repo")
let restarted = NativeStore(directory: store.directory)
check(try restarted.loadSyncState(repo: "owner/repo")?["pendingBudget"] as? Bool == true, "A-Pending nach B und Neustart erhalten")
check(try restarted.loadSyncState(repo: "owner/repo")?["ledgerSha"] as? String == String(repeating: "a", count: 40), "A-SHA nach B erhalten")
check(try restarted.loadSyncState(repo: "other/repo")?["budgetSha"] as? String == String(repeating: "d", count: 40), "B-SHA nach Neustart erhalten")
check(try restarted.loadSyncState(repo: "third/repo") == nil, "unbekanntes Repository ohne fremden Checkpoint")
rejects("ungültiger Repository-Pfad abgewiesen") { try store.saveSyncState(checkpoint, repo: "../repo") }
let beforeInvalidMap = try Data(contentsOf: store.syncURL)
var wrongCheckpoint = checkpoint
wrongCheckpoint["version"] = 2
rejects("fremde Checkpoint-Version abgewiesen") { try store.saveSyncState(wrongCheckpoint, repo: "owner/repo") }
check(try Data(contentsOf: store.syncURL) == beforeInvalidMap, "Fehlschreiben erhält alle Repository-Einträge bytegenau")
var invalidMap = persistedCheckpoint
invalidMap["version"] = 2
try NativeStore.atomicWrite(JSONSerialization.data(withJSONObject: invalidMap), to: store.syncURL)
rejects("persistierte fremde Mapping-Version beim Lesen abgewiesen") { _ = try store.loadSyncState(repo: "owner/repo") }
rejects("persistierte fremde Mapping-Version beim Schreiben abgewiesen") { try store.saveSyncState(checkpoint, repo: "other/repo") }
try NativeStore.atomicWrite(beforeInvalidMap, to: store.syncURL)
check(try store.loadSyncState(repo: "owner/repo")?["pendingBudget"] as? Bool == true, "ungültige Version zerstört A nicht")
var oldCheckpoint = checkpoint
oldCheckpoint.removeValue(forKey: "version")
try NativeStore.atomicWrite(JSONSerialization.data(withJSONObject: oldCheckpoint.merging(["repo": "owner/repo"]) { _, new in new }), to: store.syncURL)
check(try store.loadSyncState(repo: "owner/repo")?["version"] as? Int == 1, "Altmetadaten ohne Version als v1 gelesen")
try store.saveSyncState(otherCheckpoint, repo: "other/repo")
check(try store.loadSyncState(repo: "owner/repo")?["ledgerHash"] as? String == "hash-a", "Legacy-A beim ersten B-Save migriert")
check((try JSONSerialization.jsonObject(with: Data(contentsOf: store.syncURL)) as! [String: Any])["repos"] is [String: Any], "Legacy-Datei zum Mapping migriert")
wrongCheckpoint = checkpoint
wrongCheckpoint["version"] = true
rejects("boolesche Checkpoint-Version abgewiesen") { try store.saveSyncState(wrongCheckpoint, repo: "owner/repo") }
wrongCheckpoint = checkpoint
wrongCheckpoint["unexpected"] = "value"
rejects("unbekannter Checkpoint-Key abgewiesen") { try store.saveSyncState(wrongCheckpoint, repo: "owner/repo") }
pending["pendingBudget"] = true
try store.saveSyncState(pending, repo: "owner/repo")
check(try store.loadSyncState(repo: "owner/repo")?["pendingBudget"] as? Bool == true, "Pending-Budget nach Neustart erhalten")
pending["pendingBudget"] = false
try store.saveSyncState(pending, repo: "owner/repo")
check(try store.loadSyncState(repo: "owner/repo")?["pendingBudget"] as? Bool == false, "boolesches Pending-Flag akzeptiert")
pending["pendingBudget"] = 1
rejects("numerisches Pending-Flag abgewiesen") { try store.saveSyncState(pending, repo: "owner/repo") }
pending["pendingBudget"] = "true"
rejects("textuelles Pending-Flag abgewiesen") { try store.saveSyncState(pending, repo: "owner/repo") }
let link = sandbox.appendingPathComponent("linked-state")
try FileManager.default.createSymbolicLink(at: link, withDestinationURL: store.directory)
rejects("Symlink-Datenroot abgewiesen") { _ = try NativeStore(directory: link).load() }

let nonce = UUID().uuidString
let id = UUID().uuidString
let call: [String: Any] = ["id": id, "nonce": nonce, "operation": "saveState", "payload": ["data": empty]]
check(try BridgeValidation.parse(call, expectedNonce: nonce).operation == "saveState", "Bridge-Allowlist gültig")
for operation in ["loadAccountConfig", "loadSyncState", "loadSyncJournal", "clearSyncJournal", "discardSyncJournal"] {
    check(try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": operation, "payload": NSNull()], expectedNonce: nonce).operation == operation, "Bridge \(operation)")
}
check(try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "replaceState", "payload": ["data": empty]], expectedNonce: nonce).operation == "replaceState", "Bridge-Vollersatz erlaubt")
rejects("discardSyncJournal verlangt null") { _ = try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "discardSyncJournal", "payload": [:]], expectedNonce: nonce) }
rejects("payloadlose Operation verlangt null") { _ = try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "loadAccountConfig", "payload": [:]], expectedNonce: nonce) }
rejects("Nonce falsch") { _ = try BridgeValidation.parse(call, expectedNonce: "falsch") }
var badCall = call
badCall["operation"] = "deleteFile"
rejects("Operation außerhalb Allowlist") { _ = try BridgeValidation.parse(badCall, expectedNonce: nonce) }
check(BridgeValidation.validFrame(isMainFrame: true, scheme: "http", host: "127.0.0.1", port: 4321, expectedPort: 4321), "lokaler Hauptframe")
check(!BridgeValidation.validFrame(isMainFrame: false, scheme: "http", host: "127.0.0.1", port: 4321, expectedPort: 4321), "Subframe abgewiesen")
check(!BridgeValidation.validFrame(isMainFrame: true, scheme: "https", host: "example.com", port: 443, expectedPort: 4321), "Remote-Origin abgewiesen")

let webroot = sandbox.appendingPathComponent("web")
try FileManager.default.createDirectory(at: webroot, withIntermediateDirectories: true)
try Data("export const ok = true;".utf8).write(to: webroot.appendingPathComponent("test.mjs"))
let server = try LocalHTTPServer(resourceDirectory: webroot)
let url = try server.start()
defer { server.stop() }

func fetch(_ path: String) throws -> (Int, String, String) {
    let taskURL = URL(string: path, relativeTo: url)!.absoluteURL
    let wait = DispatchSemaphore(value: 0)
    var code = -1
    var mime = ""
    var body = ""
    URLSession.shared.dataTask(with: taskURL) { bytes, response, _ in
        code = (response as? HTTPURLResponse)?.statusCode ?? -1
        mime = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? ""
        body = String(data: bytes ?? Data(), encoding: .utf8) ?? ""
        wait.signal()
    }.resume()
    guard wait.wait(timeout: .now() + 5) == .success else { fatalError("HTTP-Timeout") }
    return (code, mime, body)
}
let module = try fetch("test.mjs")
check(module.0 == 200 && module.1.contains("text/javascript") && module.2.contains("export const"), "MJS-MIME und Inhalt")
check(try fetch("absent.mjs").0 == 404, "fehlende Ressource 404")
check(try fetch("%2e%2e%2fsecret.mjs").0 != 200, "Pfadtraversal abgewiesen")
print("Alle nativen Headless-Tests bestanden")
