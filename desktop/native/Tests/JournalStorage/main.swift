import Foundation

func check(_ value: Bool, _ label: String) { if !value { fatalError(label) }; print("PASS: \(label)") }
func rejects(_ label: String, _ operation: () throws -> Void) {
    do { try operation(); fatalError(label) }
    catch is NativeError { print("PASS: \(label)") }
    catch { fatalError("\(label): \(error)") }
}

let temporary = FileManager.default.temporaryDirectory.appendingPathComponent("cashcount-journal-\(UUID().uuidString)")
try FileManager.default.createDirectory(at: temporary, withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: temporary) }
let store = NativeStore(directory: temporary.appendingPathComponent("private"))
let shaA = String(repeating: "a", count: 40)
let shaB = String(repeating: "b", count: 40)
let hash = "f576427d4bc709084a3b2e5f06a967ed6cc7cc74c20dd8c6a8c2ed768ef3cb0a"
let base: [String: Any] = ["version": 1, "ledgerSha": NSNull(), "budgetSha": NSNull(),
    "ledgerHash": NSNull(), "budgetHash": NSNull(), "budgetRevision": 0]
let candidate: [String: Any] = ["budget": ["months": [], "templates": [], "carryovers": []],
    "plans": ["events": [], "links": []], "goals": [],
    "envelopes": ["settings": NSNull(), "buckets": [], "allocations": []], "refunds": []]
let journal: [String: Any] = ["version": 1, "base": base, "candidate": candidate,
    "ledgerHash": hash, "budgetHash": hash, "writesLedger": true]
check(try store.loadSyncJournal(repo: "a/repo") == nil, "kein Journal im frischen Speicher")
try store.beginSyncJournal(journal, repo: "a/repo")
try store.beginSyncJournal(journal, repo: "b/repo")
check(((try FileManager.default.attributesOfItem(atPath: store.syncJournalURL.path)[.posixPermissions]) as? NSNumber)?.intValue == 0o600, "Journal 0600")
try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: store.syncJournalURL.path)
rejects("lesbare Journaldatei abgewiesen") { _ = try store.loadSyncJournal(repo: "a/repo") }
try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: store.syncJournalURL.path)
rejects("offenes Journal nicht überschrieben") { try store.beginSyncJournal(journal, repo: "a/repo") }
rejects("Budget nicht vor Ledger bestätigt") { try store.confirmSyncJournal(file: "budget", sha: shaB, repo: "a/repo") }
try store.confirmSyncJournal(file: "ledger", sha: shaA, repo: "a/repo")
let restarted = NativeStore(directory: store.directory)
check(try restarted.loadSyncJournal(repo: "a/repo")?["confirmedLedgerSha"] as? String == shaA, "bestätigte Ledger-SHA über Neustart")
check(try restarted.loadSyncJournal(repo: "b/repo")?["confirmedLedgerSha"] == nil, "Repo B getrennt")
rejects("Ledger bestätigt, aber kein Final-Checkpoint: Clear gesperrt") { try restarted.clearSyncJournal(repo: "a/repo") }
check(try NativeStore(directory: store.directory).loadSyncJournal(repo: "a/repo")?["confirmedLedgerSha"] as? String == shaA, "Eigentumsnachweis nach Restart erhalten")
try store.confirmSyncJournal(file: "budget", sha: shaB, repo: "a/repo")
var pending: [String: Any] = ["version": 1, "ledgerSha": shaA, "budgetSha": shaB, "ledgerHash": journal["ledgerHash"]!, "budgetHash": hash, "budgetRevision": 1, "pendingBudget": true]
try store.saveSyncState(pending, repo: "a/repo")
rejects("Pending-Checkpoint sperrt Clear") { try store.clearSyncJournal(repo: "a/repo") }
pending.removeValue(forKey: "pendingBudget")
pending["budgetHash"] = String(repeating: "d", count: 64)
try store.saveSyncState(pending, repo: "a/repo")
rejects("falscher Final-Hash sperrt Clear") { try store.clearSyncJournal(repo: "a/repo") }
pending["budgetHash"] = hash
try store.saveSyncState(pending, repo: "a/repo")
try store.clearSyncJournal(repo: "a/repo")
check(try store.loadSyncJournal(repo: "a/repo") == nil && store.loadSyncJournal(repo: "b/repo") != nil, "Abschluss nur für Repo A")
var malformed = journal
malformed["version"] = 2
rejects("fremde Version vor Begin abgewiesen") { try store.beginSyncJournal(malformed, repo: "a/repo") }
check(try store.loadSyncJournal(repo: "a/repo") == nil, "ungültiges Begin ohne Persistenz")
let saved = try Data(contentsOf: store.syncJournalURL)
try NativeStore.atomicWrite(try JSONSerialization.data(withJSONObject: ["version": 2, "repos": [:]]), to: store.syncJournalURL)
rejects("fremde persistierte Version blockiert Lesen") { _ = try store.loadSyncJournal(repo: "b/repo") }
rejects("fremde persistierte Version blockiert Begin") { try store.beginSyncJournal(journal, repo: "a/repo") }
try NativeStore.atomicWrite(saved, to: store.syncJournalURL)
var secret = journal
var poisoned = candidate
poisoned["plans"] = ["events": [], "links": [], "githubToken": "synthetic"]
secret["candidate"] = poisoned
rejects("Geheimfeld im Journal abgewiesen") { try store.beginSyncJournal(secret, repo: "a/repo") }
var wrongHash = journal
wrongHash["budgetHash"] = String(repeating: "0", count: 64)
rejects("falscher Kandidatenhash vor Begin abgewiesen") { try store.beginSyncJournal(wrongHash, repo: "a/repo") }
var malformedInner = journal
var innerCandidate = candidate
innerCandidate["budget"] = ["months": "kaputt", "templates": [], "carryovers": []]
malformedInner["candidate"] = innerCandidate
rejects("verschachteltes Budget-Schema vor Begin abgewiesen") { try store.beginSyncJournal(malformedInner, repo: "a/repo") }
check(try store.loadSyncJournal(repo: "a/repo") == nil, "ungültiges Begin ohne Journal für Repo A")
let nonce = UUID().uuidString, requestId = UUID().uuidString
func request(_ journal: [String: Any]) -> [String: Any] { ["id": requestId, "nonce": nonce, "operation": "beginSyncJournal", "payload": ["journal": journal]] }
var huge = journal
var hugeCandidate = candidate
hugeCandidate["goals"] = [["name": String(repeating: "x", count: 4 * 1024 * 1024), "id": "synthetic"]]
huge["candidate"] = hugeCandidate
rejects("Bridge sperrt übergroßen Kandidaten") { _ = try BridgeValidation.parse(request(huge), expectedNonce: nonce) }
var deep = journal
var nested: Any = "end"
for _ in 0..<40 { nested = [nested] }
var deepCandidate = candidate
deepCandidate["goals"] = [nested]
deep["candidate"] = deepCandidate
rejects("Bridge sperrt tiefe Verschachtelung") { _ = try BridgeValidation.parse(request(deep), expectedNonce: nonce) }
rejects("Bridge sperrt langen Bestätigungsstring") { _ = try BridgeValidation.parse(["id": requestId, "nonce": nonce, "operation": "confirmSyncJournal", "payload": ["file": "ledger", "sha": String(repeating: "a", count: 1024)]], expectedNonce: nonce) }
check(try store.loadSyncJournal(repo: "a/repo") == nil, "Bridge-Ablehnungen ohne Begin-Write")
var unicodeCandidate = candidate
unicodeCandidate["goals"] = [["id": "ä/🧪", "name": "Probe", "targetCents": 123,
    "monthlyContributionCents": 10, "dueDate": "2026-12-31"]]
var unicodeJournal = journal
unicodeJournal["candidate"] = unicodeCandidate
unicodeJournal["budgetHash"] = "1f5a33ca021bc2af6905bc8080b990fa7de410611ae4dc4abdbfa2676a313a19"
try store.beginSyncJournal(unicodeJournal, repo: "unicode/repo")
check(try store.loadSyncJournal(repo: "unicode/repo")?["budgetHash"] as? String == unicodeJournal["budgetHash"] as? String,
      "Core-Fingerprint mit Unicode und Slash entspricht Native")
// discardSyncJournal: nur unbestätigte Journale des genannten Repositorys
let discardDir = temporary.appendingPathComponent("discard")
let discardStore = NativeStore(directory: discardDir)
let localState: [String: Any] = ["version": 1, "ledgerSha": NSNull(), "budgetSha": NSNull(),
    "ledgerHash": NSNull(), "budgetHash": NSNull(), "budgetRevision": 0]
try discardStore.saveSyncState(localState, repo: "d/repo")
let checkpointBefore = try Data(contentsOf: discardStore.syncURL)
rejects("Verwerfen ohne Journal abgewiesen") { try discardStore.discardSyncJournal(repo: "d/repo") }
try discardStore.beginSyncJournal(journal, repo: "d/repo")
try discardStore.beginSyncJournal(journal, repo: "e/repo")
try discardStore.discardSyncJournal(repo: "d/repo")
check(try discardStore.loadSyncJournal(repo: "d/repo") == nil, "unbestätigtes Journal verworfen")
check(try NativeStore(directory: discardDir).loadSyncJournal(repo: "e/repo") != nil, "Verwerfen lässt anderes Repository unberührt")
check(try Data(contentsOf: discardStore.syncURL) == checkpointBefore, "Verwerfen lässt Checkpoint bytegleich")
check(((try FileManager.default.attributesOfItem(atPath: discardStore.syncJournalURL.path)[.posixPermissions]) as? NSNumber)?.intValue == 0o600, "Journal nach Verwerfen 0600")
rejects("erneutes Verwerfen ohne Journal abgewiesen") { try discardStore.discardSyncJournal(repo: "d/repo") }
try discardStore.beginSyncJournal(journal, repo: "d/repo")
try discardStore.confirmSyncJournal(file: "ledger", sha: shaA, repo: "d/repo")
rejects("Verwerfen nach bestätigter Ledger-SHA verboten") { try discardStore.discardSyncJournal(repo: "d/repo") }
check(try NativeStore(directory: discardDir).loadSyncJournal(repo: "d/repo")?["confirmedLedgerSha"] as? String == shaA, "bestätigtes Journal bleibt nach Verbot erhalten")
var budgetOnly = journal
budgetOnly["writesLedger"] = false
try discardStore.beginSyncJournal(budgetOnly, repo: "f/repo")
try discardStore.confirmSyncJournal(file: "budget", sha: shaB, repo: "f/repo")
rejects("Verwerfen nach bestätigter Budget-SHA verboten") { try discardStore.discardSyncJournal(repo: "f/repo") }
check(try discardStore.loadSyncJournal(repo: "f/repo")?["confirmedBudgetSha"] as? String == shaB, "Budget-bestätigtes Journal bleibt erhalten")
rejects("Verwerfen mit ungültigem Repository abgewiesen") { try discardStore.discardSyncJournal(repo: "../x") }
check(try BridgeValidation.parse(["id": requestId, "nonce": nonce, "operation": "discardSyncJournal", "payload": NSNull()], expectedNonce: nonce).operation == "discardSyncJournal", "Bridge erlaubt discardSyncJournal(null)")
rejects("Bridge verlangt Null-Payload für discardSyncJournal") { _ = try BridgeValidation.parse(["id": requestId, "nonce": nonce, "operation": "discardSyncJournal", "payload": ["repo": "e/repo"]], expectedNonce: nonce) }
print("Journal-Storage-Tests bestanden")
