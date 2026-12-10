import Foundation

func check(_ value: Bool, _ label: String) { if !value { fatalError(label) }; print("PASS: \(label)") }
func rejects(_ label: String, _ operation: () throws -> Void) {
    do { try operation(); fatalError(label) }
    catch is NativeError { print("PASS: \(label)") }
    catch { fatalError("\(label): \(error)") }
}

/// Wie `rejects`, aber der Fehlertext muss `fragment` enthalten (trennscharfe Ursache).
func rejects(_ label: String, message fragment: String, _ operation: () throws -> Void) {
    do { try operation(); fatalError(label) }
    catch let error as NativeError {
        guard error.message.contains(fragment) else { fatalError("\(label): falsche Ursache: \(error.message)") }
        print("PASS: \(label)")
    }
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

// F12: Sync-Journal-Durchlauf & Bridge-Validierung mit annotations[]
let sampleAnnotations: [[String: Any]] = [
    [
        "transactionId": "tx-syn-1",
        "costType": "fixed",
        "scope": "private",
        "merchant": "Stadtwerke Muster",
        "location": "Berlin",
        "tags": ["Energie", "Monatlich"],
        "note": "Abschlag Synthetik"
    ],
    [
        "transactionId": "tx-syn-2",
        "costType": "one_off",
        "scope": "business",
        "merchant": NSNull(),
        "location": NSNull(),
        "tags": [],
        "note": NSNull()
    ]
]
var annotatedCandidate = candidate
annotatedCandidate["annotations"] = sampleAnnotations
let annotatedHash = "bcb2b66a864b33e391fd5ccfe3cd05a40627edf7fa51b25596fc10fe0ee55e45"
let annotatedJournal: [String: Any] = [
    "version": 1, "base": base, "candidate": annotatedCandidate,
    "ledgerHash": hash, "budgetHash": annotatedHash, "writesLedger": false
]
let parsedAnnotatedBegin = try BridgeValidation.parse(request(annotatedJournal), expectedNonce: nonce)
let parsedAnnotatedPayload = parsedAnnotatedBegin.payload as? [String: Any]
let parsedAnnotatedCandidate = (parsedAnnotatedPayload?["journal"] as? [String: Any])?["candidate"] as? [String: Any]
let parsedAnnotations = parsedAnnotatedCandidate?["annotations"] as? [[String: Any]]
check(parsedAnnotatedBegin.operation == "beginSyncJournal" &&
      parsedAnnotations?.count == 2 &&
      parsedAnnotations?[0]["transactionId"] as? String == "tx-syn-1" &&
      parsedAnnotations?[0]["costType"] as? String == "fixed" &&
      parsedAnnotations?[0]["scope"] as? String == "private" &&
      (parsedAnnotations?[0]["tags"] as? [String]) == ["Energie", "Monatlich"] &&
      parsedAnnotations?[1]["transactionId"] as? String == "tx-syn-2" &&
      parsedAnnotations?[1]["costType"] as? String == "one_off" &&
      parsedAnnotations?[1]["scope"] as? String == "business",
      "Bridge erlaubt beginSyncJournal mit annotations[] verlustfrei")

var emptyAnnotatedCandidate = candidate
emptyAnnotatedCandidate["annotations"] = []
let emptyAnnotatedJournal: [String: Any] = [
    "version": 1, "base": base, "candidate": emptyAnnotatedCandidate,
    "ledgerHash": hash, "budgetHash": "58d21351824a7fa16cd9116411a82e1268a66946d21c58e4446b7aec5734fffd",
    "writesLedger": false
]
check(try BridgeValidation.parse(request(emptyAnnotatedJournal), expectedNonce: nonce).operation == "beginSyncJournal",
      "Bridge erlaubt beginSyncJournal mit leerem annotations[]")
check(try BridgeValidation.parse(["id": requestId, "nonce": nonce, "operation": "confirmSyncJournal",
      "payload": ["file": "budget", "sha": shaB]], expectedNonce: nonce).operation == "confirmSyncJournal",
      "Bridge erlaubt confirmSyncJournal(budget) im annotations-Durchlauf")
check(try BridgeValidation.parse(["id": requestId, "nonce": nonce, "operation": "clearSyncJournal",
      "payload": NSNull()], expectedNonce: nonce).operation == "clearSyncJournal",
      "Bridge erlaubt clearSyncJournal(null) im annotations-Durchlauf")

let annotatedRoot: [String: Any] = [
    "budgetDesktopVersion": 1,
    "ledger": ["settings": [:], "accounts": [], "categories": [], "transactions": [], "transfers": [], "recurring": []],
    "budget": candidate["budget"]!, "plans": candidate["plans"]!, "goals": candidate["goals"]!,
    "envelopes": candidate["envelopes"]!, "refunds": candidate["refunds"]!,
    "annotations": sampleAnnotations
]
for op in ["saveState", "replaceState", "exportBackup"] {
    check(try BridgeValidation.parse(["id": requestId, "nonce": nonce, "operation": op,
          "payload": ["data": annotatedRoot]], expectedNonce: nonce).operation == op,
          "Bridge erlaubt \(op) mit annotations[]")
}

var hugeAnnotated = annotatedJournal
var hugeAnnotatedCandidate = candidate
hugeAnnotatedCandidate["annotations"] = [["transactionId": "tx-big", "note": String(repeating: "x", count: 4 * 1024 * 1024)]]
hugeAnnotated["candidate"] = hugeAnnotatedCandidate
rejects("Bridge sperrt übergroße annotations[] im Journal") { _ = try BridgeValidation.parse(request(hugeAnnotated), expectedNonce: nonce) }

var deepAnnotated = annotatedJournal
var nestedAnnotation: Any = "end"
for _ in 0..<40 { nestedAnnotation = ["nested": nestedAnnotation] }
var deepAnnotatedCandidate = candidate
deepAnnotatedCandidate["annotations"] = [["transactionId": "tx-deep", "extra": nestedAnnotation]]
deepAnnotated["candidate"] = deepAnnotatedCandidate
rejects("Bridge sperrt tiefe Verschachtelung in annotations[] im Journal") { _ = try BridgeValidation.parse(request(deepAnnotated), expectedNonce: nonce) }

// F12: positiver NativeStore-Durchlauf mit gültigen annotations[] (Hash aus dem JS-Fingerprint).
try store.beginSyncJournal(annotatedJournal, repo: "ann-ok/repo")
let reloadedAnnotated = try store.loadSyncJournal(repo: "ann-ok/repo")
let reloadedAnnotations = (reloadedAnnotated?["candidate"] as? [String: Any])?["annotations"] as? [[String: Any]]
check(reloadedAnnotations?.count == 2 &&
      reloadedAnnotations?[0]["transactionId"] as? String == "tx-syn-1" &&
      reloadedAnnotations?[0]["costType"] as? String == "fixed" &&
      (reloadedAnnotations?[0]["tags"] as? [String]) == ["Energie", "Monatlich"] &&
      reloadedAnnotations?[1]["scope"] as? String == "business" &&
      reloadedAnnotations?[1]["merchant"] is NSNull &&
      reloadedAnnotated?["budgetHash"] as? String == annotatedHash,
      "beginSyncJournal mit gültigen annotations[] persistiert und lädt verlustfrei")
try store.confirmSyncJournal(file: "budget", sha: shaB, repo: "ann-ok/repo")
check(try store.loadSyncJournal(repo: "ann-ok/repo")?["confirmedBudgetSha"] as? String == shaB, "annotierter Journal-Durchlauf bestätigt Budget-SHA")

// F12: Negativtests für validateBudgetCandidate über beginSyncJournal. Jede Abweichung ändert
// genau ein Feld; die Ursache wird über den Fehlertext belegt (nicht über den Hashvergleich).
let structural = "Ungültige Zuordnung (annotations)"
func annotatedJournal(_ rows: [[String: Any]]) -> [String: Any] {
    var c = candidate; c["annotations"] = rows
    return ["version": 1, "base": base, "candidate": c, "ledgerHash": hash, "budgetHash": annotatedHash, "writesLedger": false]
}
func row(_ overrides: [String: Any] = [:], remove: [String] = []) -> [String: Any] {
    var value: [String: Any] = ["transactionId": "tx-syn-1", "costType": "fixed", "scope": "private",
                                "merchant": "Stadtwerke Muster", "location": "Berlin", "tags": ["Energie"], "note": "Notiz"]
    for (key, item) in overrides { value[key] = item }
    for key in remove { value.removeValue(forKey: key) }
    return value
}
let journalCases: [(String, [[String: Any]])] = [
    ("Journal: unbekanntes Feld abgewiesen", [row(["id": "ann-1"])]),
    ("Journal: transactionId fehlt abgewiesen", [row(remove: ["transactionId"])]),
    ("Journal: transactionId mit Leerzeichen abgewiesen", [row(["transactionId": "tx-syn-1 "])]),
    ("Journal: doppelte transactionId abgewiesen", [row(), row(["merchant": "Anders"])]),
    ("Journal: costType außerhalb Enum abgewiesen", [row(["costType": "bogus"])]),
    ("Journal: scope außerhalb Enum abgewiesen", [row(["scope": "work"])]),
    ("Journal: merchant mit führendem Leerzeichen abgewiesen", [row(["merchant": " Stadtwerke"])]),
    ("Journal: merchant leer abgewiesen", [row(["merchant": ""])]),
    ("Journal: merchant 121 Zeichen abgewiesen", [row(["merchant": String(repeating: "m", count: 121)])]),
    ("Journal: location 121 Zeichen abgewiesen", [row(["location": String(repeating: "l", count: 121)])]),
    ("Journal: note 501 Zeichen abgewiesen", [row(["note": String(repeating: "n", count: 501)])]),
    ("Journal: tags kein Array abgewiesen", [row(["tags": "Energie"])]),
    ("Journal: Tag 41 Zeichen abgewiesen", [row(["tags": [String(repeating: "x", count: 41)]])]),
    ("Journal: Tag-Duplikat (Groß/Klein) abgewiesen", [row(["tags": ["Energie", "energie"]])]),
    ("Journal: 21 Tags abgewiesen", [row(["tags": (0..<21).map { "t\($0)" }])])
]
for (label, rows) in journalCases {
    rejects(label, message: structural) { try store.beginSyncJournal(annotatedJournal(rows), repo: "ann-bad/repo") }
}
check(try store.loadSyncJournal(repo: "ann-bad/repo") == nil, "abgewiesene annotations-Journale ohne Persistenz")
rejects("Journal: Grenzwerte exakt erlaubt, scheitert erst am Hashvergleich (Beleg: kein Zuordnungsfehler)", message: "Budgethash") {
    try store.beginSyncJournal(annotatedJournal([row(["merchant": String(repeating: "m", count: 120), "note": String(repeating: "n", count: 500),
        "tags": (0..<20).map { "t\($0)" }])]), repo: "ann-bad/repo")
}

// Geheimfeld-Ablehnung trennscharf: ein ansonsten gültiger Eintrag, nur das Feld ist verdächtig;
// der Fehler stammt aus validateJournalSecrets (vor der Feldprüfung), nicht aus der Allowlist.
rejects("Geheimfeld direkt in annotations[]-Journal-Nutzdaten abgewiesen", message: "Geheimfeld im Sync-Journal") {
    try store.beginSyncJournal(annotatedJournal([row(["apiToken": "synthetic"])]), repo: "ann-sec/repo")
}
rejects("verschachteltes Geheimfeld in annotations[]-Journal-Nutzdaten abgewiesen", message: "Geheimfeld im Sync-Journal") {
    try store.beginSyncJournal(annotatedJournal([row(["meta": ["password": "synthetic"]])]), repo: "ann-sec/repo")
}
check(try store.loadSyncJournal(repo: "ann-sec/repo") == nil, "abgewiesenes annotations-Geheimfeld-Journal ohne Persistenz")

// Verteilungsmatrix im Sync-Journal (validateBudgetCandidate): Feldregeln identisch zu NativeJSON.validate;
// Kategorie-/Wiederkehrend-Verweise entfallen (kein Ledger), Ziele und Umschläge stehen im Kandidaten.
let matrixHash = "cfe39a9b4d8bc8577f6f56b027b35495db3f49014b9840ac0ce9e46192e7ac99" // SHA-256 der kanonischen Darstellung, unabhängig mit Python berechnet
let matrixText = "Ungültige Verteilungsmatrix"
func areaRow(_ overrides: [String: Any] = [:], remove: [String] = []) -> [String: Any] {
    var value: [String: Any] = ["id": "area-res", "name": "Rücklagen", "kind": "reserve", "order": 0]
    for (key, item) in overrides { value[key] = item }
    for key in remove { value.removeValue(forKey: key) }
    return value
}
func allocRow(_ overrides: [String: Any] = [:], remove: [String] = []) -> [String: Any] {
    var value: [String: Any] = ["id": "al-1", "month": "2026-12", "areaId": "area-res", "label": "Urlaub", "amountCents": 40000,
                                "priority": "must", "goalId": "goal-1"]
    for (key, item) in overrides { value[key] = item }
    for key in remove { value.removeValue(forKey: key) }
    return value
}
let matrixAreas: [[String: Any]] = [areaRow(), areaRow(["id": "area-var", "name": "Variabel", "kind": "variable"], remove: ["order"])]
let matrixAllocations: [[String: Any]] = [allocRow(),
    ["id": "al-2", "month": "2026-12", "areaId": "area-var", "label": "Essen", "amountCents": 60000, "priority": NSNull(), "costType": "variable", "bucketId": "bucket-1"]]
func matrixJournal(areas: Any? = matrixAreas, allocations: Any? = matrixAllocations, hash budgetHash: String = matrixHash,
                   months: [[String: Any]]? = nil) -> [String: Any] {
    var budget: [String: Any] = ["months": months ?? [["month": "2026-12", "limitCents": 100000, "categoryLimits": []]], "templates": [], "carryovers": []]
    if let areas { budget["areas"] = areas }
    if let allocations { budget["allocations"] = allocations }
    var c = candidate
    c["budget"] = budget
    c["goals"] = [["id": "goal-1", "name": "Urlaub", "targetCents": 100000, "monthlyContributionCents": 0]]
    c["envelopes"] = ["settings": NSNull(), "buckets": [["id": "bucket-1", "name": "Essen", "categoryIds": []]], "allocations": []]
    return ["version": 1, "base": base, "candidate": c, "ledgerHash": hash, "budgetHash": budgetHash, "writesLedger": false]
}
try store.beginSyncJournal(matrixJournal(), repo: "matrix-ok/repo")
let matrixReloaded = ((try store.loadSyncJournal(repo: "matrix-ok/repo")?["candidate"] as? [String: Any])?["budget"] as? [String: Any])
check((matrixReloaded?["areas"] as? [Any])?.count == 2 && (matrixReloaded?["allocations"] as? [[String: Any]])?[1]["bucketId"] as? String == "bucket-1",
      "Matrix-Journal: gültige areas/allocations persistiert und lädt verlustfrei (Hash passt)")
let matrixBridge = try BridgeValidation.parse(request(matrixJournal()), expectedNonce: nonce)
check(matrixBridge.operation == "beginSyncJournal", "Matrix-Journal: Bridge erlaubt beginSyncJournal mit areas/allocations")
// Altdaten: Journal ohne areas/allocations bleibt gültig (bestehende Journal-Tests oben); Hash-Beleg, dass der Fehler erst am Hash scheitert:
rejects("Matrix-Journal: gültiger Inhalt mit falschem Hash scheitert erst am Hashvergleich", message: "Budgethash") {
    try store.beginSyncJournal(matrixJournal(hash: hash), repo: "matrix-hash/repo")
}
rejects("Matrix-Journal: leere Arrays mit falschem Hash scheitern erst am Hashvergleich (leer gültig)", message: "Budgethash") {
    try store.beginSyncJournal(matrixJournal(areas: [], allocations: [], hash: hash), repo: "matrix-hash/repo")
}
let journalAreaBad: [(String, Any)] = [
    ("areas kein Array", ["a": 1]), ("areas null", NSNull()), ("area kein Objekt", ["x"]), ("area unbekanntes Feld", [areaRow(["color": "red"])]),
    ("area id fehlt", [areaRow(remove: ["id"])]), ("area id untrimmed", [areaRow(["id": "area-res "])]), ("area doppelte id", [areaRow(), areaRow(["name": "Anders"])]),
    ("area name leer", [areaRow(["name": ""])]), ("area name 61 Zeichen", [areaRow(["name": String(repeating: "n", count: 61)])]),
    ("area name 31 Emojis", [areaRow(["name": String(repeating: "\u{1F600}", count: 31)])]), ("area name untrimmed", [areaRow(["name": "Rücklagen "])]),
    ("area name doppelt (Groß/Klein)", [areaRow(), areaRow(["id": "a2", "name": "RÜCKLAGEN"])]),
    ("area kind außerhalb Enum", [areaRow(["kind": "savings"])]), ("area kind fehlt", [areaRow(remove: ["kind"])]),
    ("area order negativ", [areaRow(["order": -1])]), ("area order Dezimal", [areaRow(["order": 1.5])]), ("area order unsicher", [areaRow(["order": 9_007_199_254_740_992])]),
    ("area order null", [areaRow(["order": NSNull()])])
]
for (label, value) in journalAreaBad {
    rejects("Matrix-Journal: \(label) abgewiesen", message: "\(matrixText) (areas)") {
        try store.beginSyncJournal(matrixJournal(areas: value, allocations: []), repo: "matrix-bad/repo")
    }
}
let journalAllocBad: [(String, Any, String)] = [
    ("allocations kein Array", ["a": 1], "kein Array"), ("Allokation unbekanntes Feld", [allocRow(["note": "x"])], "unbekanntes Feld"),
    ("Allokation doppelte id", [allocRow(), allocRow(["amountCents": 1])], "doppelte id"), ("month 2026-13", [allocRow(["month": "2026-13"])], "month"),
    ("areaId unbekannt", [allocRow(["areaId": "area-x"])], "areaId verweist auf keinen Bereich"),
    ("label leer", [allocRow(["label": ""])], "label"), ("label 81 Zeichen", [allocRow(["label": String(repeating: "l", count: 81)])], "label"),
    ("amountCents negativ", [allocRow(["amountCents": -1])], "amountCents"), ("amountCents Dezimal", [allocRow(["amountCents": 1.5])], "amountCents"),
    ("amountCents unsicher", [allocRow(["amountCents": 9_007_199_254_740_992])], "amountCents"), ("amountCents Bool", [allocRow(["amountCents": true])], "amountCents"),
    ("priority außerhalb Enum", [allocRow(["priority": "high"])], "priority"), ("costType außerhalb Enum", [allocRow(["costType": "oneoff"])], "costType"),
    ("zwei Referenzen", [allocRow(["bucketId": "bucket-1"])], "höchstens eine Referenz"),
    ("goalId unbekannt", [allocRow(["goalId": "goal-x"])], "goalId verweist auf kein Ziel"),
    ("bucketId unbekannt", [allocRow(["bucketId": "bucket-x"], remove: ["goalId"])], "bucketId verweist auf keinen Umschlag"),
    ("categoryId im Monat doppelt", [allocRow(["categoryId": "c-1"], remove: ["goalId"]), allocRow(["id": "al-2", "categoryId": "c-1"], remove: ["goalId"])], "categoryId je Monat doppelt"),
    ("Summe über Limit", [allocRow(["amountCents": 60000]), allocRow(["id": "al-2", "amountCents": 40001], remove: ["goalId"])], "überplant"),
    ("Monat ohne Datensatz", [allocRow(["month": "2030-01"])], "kein Gesamtlimit"),
    ("Summe nicht sicher darstellbar", [allocRow(["amountCents": 9_007_199_254_740_991]), allocRow(["id": "al-2", "amountCents": 1], remove: ["goalId"])], "Summe nicht sicher")
]
for (label, value, fragment) in journalAllocBad {
    rejects("Matrix-Journal: \(label) abgewiesen", message: fragment) {
        try store.beginSyncJournal(matrixJournal(allocations: value), repo: "matrix-bad/repo")
    }
}
rejects("Matrix-Journal: Monat mit limitCents null abgewiesen", message: "kein Gesamtlimit") {
    try store.beginSyncJournal(matrixJournal(months: [["month": "2026-12", "limitCents": NSNull(), "categoryLimits": []]]), repo: "matrix-bad/repo")
}
rejects("Matrix-Journal: Allokation ohne areas abgewiesen", message: "areaId verweist auf keinen Bereich") {
    try store.beginSyncJournal(matrixJournal(areas: nil), repo: "matrix-bad/repo")
}
// Kategorie-/Wiederkehrend-Referenz: im Journal ohne Ledger nicht prüfbar, die Feldregeln gelten trotzdem (Fehler erst am Hash = Beleg, dass nur die Ledger-Prüfung entfällt).
rejects("Matrix-Journal: categoryId/recurringId ohne Ledger nicht referenzgeprüft (scheitert erst am Hash)", message: "Budgethash") {
    try store.beginSyncJournal(matrixJournal(allocations: [allocRow(["categoryId": "c-ledger"], remove: ["goalId"]), allocRow(["id": "al-2", "recurringId": "r-ledger"], remove: ["goalId"])], hash: hash), repo: "matrix-bad/repo")
}
check(try store.loadSyncJournal(repo: "matrix-bad/repo") == nil, "Matrix-Journal: abgewiesene Kandidaten ohne Persistenz")
// Null-Semantik: „null zählt als nicht gesetzt“ (JS-Kern `core/model.mjs`/`core/sync.mjs`).
// Der Fehler am Hashvergleich belegt, dass die Feldregeln den Kandidaten passieren lassen.
rejects("Matrix-Journal: Bezugsfelder auf null gelten als nicht gesetzt (Fehler erst am Hash)", message: "Budgethash") {
    try store.beginSyncJournal(matrixJournal(allocations: [allocRow(["categoryId": NSNull(), "bucketId": NSNull(), "goalId": NSNull(), "recurringId": NSNull(), "costType": NSNull()])], hash: hash), repo: "matrix-bad/repo")
}
rejects("Matrix-Journal: Bezugsfeld null, echte Referenz bleibt Pflicht", message: "goalId verweist auf kein Ziel") {
    try store.beginSyncJournal(matrixJournal(allocations: [allocRow(["categoryId": NSNull(), "goalId": "g-x"])]), repo: "matrix-bad/repo")
}
check(try store.loadSyncJournal(repo: "matrix-bad/repo") == nil, "Matrix-Journal: Null-Verweise ändern die Journal-Persistenz nicht")
// Grenzfall exakt: Summe == Limit und Label/Name an den Längengrenzen sind gültig (Fehler erst am Hash).
rejects("Matrix-Journal: Grenzwerte (Summe == Limit, 80/60 Einheiten) gültig, scheitert erst am Hash", message: "Budgethash") {
    try store.beginSyncJournal(matrixJournal(areas: [areaRow(["name": String(repeating: "n", count: 60)])],
        allocations: [allocRow(["amountCents": 100000, "label": String(repeating: "l", count: 80)])], hash: hash), repo: "matrix-bad/repo")
}

// Datierte, vorzeichenbehaftete Kontokalibrierung gehört nur in das Budget.
let calibration: [String: Any] = ["accountId": "synthetic-bank", "date": "2026-03-10",
    "balanceCents": -1234, "appliedStartBalanceCents": -1500, "originalStartBalanceCents": 0]
var calibratedBudget = candidate["budget"] as! [String: Any]
calibratedBudget["calibrations"] = [calibration]
var calibratedCandidate = candidate
calibratedCandidate["budget"] = calibratedBudget
var calibratedJournal = journal
calibratedJournal["candidate"] = calibratedCandidate
calibratedJournal["budgetHash"] = "98cb5bd95ede98bb46e16e9f7991bb8813bc498c45e55f5d6e5face55cac936b"
try store.beginSyncJournal(calibratedJournal, repo: "calibration/repo")
let reloadedCalibration = try NativeStore(directory: store.directory).loadSyncJournal(repo: "calibration/repo")
check(reloadedCalibration != nil, "Kalibrierung mit negativen Centwerten über Neustart erhalten")
for (label, replacement) in [("ungültiger Tag", ["date": "2026-02-30"] as [String: Any]),
    ("unsicherer Centwert", ["balanceCents": 9_007_199_254_740_992] as [String: Any]),
    ("unbekanntes Feld", ["extra": true] as [String: Any])] {
    var row = calibration; for (key,value) in replacement { row[key] = value }
    var budget = calibratedBudget; budget["calibrations"] = [row]
    var payload = calibratedCandidate; payload["budget"] = budget
    var invalid = calibratedJournal; invalid["candidate"] = payload
    rejects("Kalibrierung: \(label) abgewiesen") { try store.beginSyncJournal(invalid, repo: "invalid/calibration") }
}
var duplicateBudget = calibratedBudget; duplicateBudget["calibrations"] = [calibration,calibration]
var duplicateCandidate = calibratedCandidate; duplicateCandidate["budget"] = duplicateBudget
var duplicateCalibration = calibratedJournal; duplicateCalibration["candidate"] = duplicateCandidate
rejects("Doppelte Kontokalibrierung abgewiesen") { try store.beginSyncJournal(duplicateCalibration, repo: "duplicate/calibration") }

print("Journal-Storage-Tests bestanden")
