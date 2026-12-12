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

/// Wie `rejects`, aber der Fehlertext muss `fragment` enthalten, damit der Test
/// trennscharf die beabsichtigte Regel belegt und nicht irgendeine andere.
func rejects(_ label: String, message fragment: String, _ body: () throws -> Void) {
    do { try body(); fatalError("FAIL: \(label)") }
    catch let error as NativeError {
        guard error.message.contains(fragment) else { fatalError("FAIL: \(label): falsche Ursache: \(error.message)") }
        print("PASS: \(label)")
    }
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
var annotatedLedger = empty["ledger"] as! [String: Any]
annotatedLedger["transactions"] = [["id": "tx-1"], ["id": "tx-2"]]
withAnnotations["ledger"] = annotatedLedger
let sampleAnnotations: [[String: Any]] = [
    [
        "transactionId": "tx-1",
        "costType": "fixed",
        "scope": "private",
        "merchant": "Stadtwerke",
        "location": "Berlin",
        "tags": ["energie", "monatlich"],
        "note": "Abschlag Strom"
    ],
    [
        "transactionId": "tx-2",
        "costType": "variable",
        "scope": "business",
        "merchant": "Bäckerei Nord",
        "location": NSNull(),
        "tags": [],
        "note": NSNull()
    ]
]
withAnnotations["annotations"] = sampleAnnotations
try store.save(withAnnotations)
let loadedAnnotated = try store.load()
let loadedAnnotations = loadedAnnotated?["annotations"] as? [[String: Any]]
check(loadedAnnotations?.count == 2 &&
      loadedAnnotations?[0]["transactionId"] as? String == "tx-1" &&
      loadedAnnotations?[0]["costType"] as? String == "fixed" &&
      loadedAnnotations?[0]["scope"] as? String == "private" &&
      loadedAnnotations?[0]["merchant"] as? String == "Stadtwerke" &&
      loadedAnnotations?[0]["location"] as? String == "Berlin" &&
      (loadedAnnotations?[0]["tags"] as? [String]) == ["energie", "monatlich"] &&
      loadedAnnotations?[0]["note"] as? String == "Abschlag Strom" &&
      loadedAnnotations?[1]["costType"] as? String == "variable" &&
      loadedAnnotations?[1]["scope"] as? String == "business" &&
      loadedAnnotations?[1]["merchant"] as? String == "Bäckerei Nord" &&
      loadedAnnotations?[1]["location"] is NSNull &&
      (loadedAnnotations?[1]["tags"] as? [String]) == [] &&
      loadedAnnotations?[1]["note"] is NSNull,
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

var badAnnotations = withAnnotations
let structural = "Ungültige Zuordnung"
badAnnotations["annotations"] = ["not": "an-array"]
rejects("annotations als Objekt abgewiesen", message: structural) { try store.save(badAnnotations) }
badAnnotations["annotations"] = "keine-liste"
rejects("annotations als String abgewiesen", message: structural) { try store.save(badAnnotations) }
badAnnotations["annotations"] = 42
rejects("annotations als Zahl abgewiesen", message: structural) { try store.save(badAnnotations) }
badAnnotations["annotations"] = NSNull()
rejects("annotations als null abgewiesen", message: structural) { try store.save(badAnnotations) }
badAnnotations["annotations"] = ["kein-objekt"]
rejects("annotations mit Nicht-Objekt-Element abgewiesen", message: structural) { try store.save(badAnnotations) }
badAnnotations["annotations"] = [["transactionId": "tx-1"], 123]
rejects("annotations mit gemischtem Nicht-Objekt-Element abgewiesen", message: structural) { try store.save(badAnnotations) }

// F12-Lücke: strenge Feldregeln wie core/model.mjs auf dem Pfad save/replaceState/Export/Import.
// Kontrolle: ein einzelner gültiger Eintrag wird akzeptiert, jede Abweichung unten ändert genau ein Feld.
func annotated(_ rows: [[String: Any]]) -> [String: Any] { var root = withAnnotations; root["annotations"] = rows; return root }
func row(_ overrides: [String: Any] = [:], remove: [String] = []) -> [String: Any] {
    var value: [String: Any] = ["transactionId": "tx-1", "costType": "fixed", "scope": "private",
                                "merchant": "Stadtwerke", "location": "Berlin", "tags": ["energie"], "note": "Notiz"]
    for (key, item) in overrides { value[key] = item }
    for key in remove { value.removeValue(forKey: key) }
    return value
}
try store.save(annotated([row()]))
try store.save(annotated([row(remove: ["costType", "scope", "merchant", "location", "tags", "note"])]))
check(true, "Kontrolle: gültiger und minimaler Eintrag (nur transactionId) akzeptiert")
try store.save(annotated([row(["merchant": String(repeating: "m", count: 120), "location": String(repeating: "ö", count: 120),
                               "note": String(repeating: "n", count: 500),
                               "tags": (0..<20).map { "t\($0)" } + []])]))
check(true, "Grenzwerte exakt erlaubt: 120/120/500 Zeichen, 20 Tags")
try store.save(annotated([row(["tags": [String(repeating: "x", count: 40)]])]))
check(true, "Tag mit genau 40 Zeichen erlaubt")

let cases: [(String, [[String: Any]])] = [
    ("unbekanntes Feld (id) abgewiesen", [row(["id": "ann-1"])]),
    ("transactionId fehlt abgewiesen", [row(remove: ["transactionId"])]),
    ("transactionId Zahl abgewiesen", [row(["transactionId": 7])]),
    ("transactionId leer abgewiesen", [row(["transactionId": ""])]),
    ("transactionId nur Leerzeichen abgewiesen", [row(["transactionId": "  "])]),
    ("transactionId mit führendem Leerzeichen abgewiesen", [row(["transactionId": " tx-1"])]),
    ("transactionId null abgewiesen", [row(["transactionId": NSNull()])]),
    ("doppelte transactionId abgewiesen", [row(), row(["merchant": "Anders"])]),
    ("Referenz auf unbekannte Buchung abgewiesen", [row(["transactionId": "tx-gibt-es-nicht"])]),
    ("costType außerhalb Enum abgewiesen", [row(["costType": "bogus"])]),
    ("costType Zahl abgewiesen", [row(["costType": 1])]),
    ("costType Großschreibung abgewiesen", [row(["costType": "Fixed"])]),
    ("scope außerhalb Enum abgewiesen", [row(["scope": "work"])]),
    ("scope leerer String abgewiesen", [row(["scope": ""])]),
    ("merchant führendes Leerzeichen abgewiesen", [row(["merchant": " Stadtwerke"])]),
    ("merchant nachgestelltes Leerzeichen abgewiesen", [row(["merchant": "Stadtwerke "])]),
    ("merchant leer abgewiesen", [row(["merchant": ""])]),
    ("merchant Zahl abgewiesen", [row(["merchant": 5])]),
    ("merchant 121 Zeichen abgewiesen", [row(["merchant": String(repeating: "m", count: 121)])]),
    ("location 121 Zeichen abgewiesen", [row(["location": String(repeating: "l", count: 121)])]),
    ("location leer abgewiesen", [row(["location": ""])]),
    ("note 501 Zeichen abgewiesen", [row(["note": String(repeating: "n", count: 501)])]),
    ("note leer abgewiesen", [row(["note": ""])]),
    ("note nachgestelltes Zeilenende abgewiesen", [row(["note": "Notiz\n"])]),
    ("tags kein Array abgewiesen", [row(["tags": "energie"])]),
    ("tags null abgewiesen", [row(["tags": NSNull()])]),
    ("Tag kein String abgewiesen", [row(["tags": [1]])]),
    ("Tag leer abgewiesen", [row(["tags": [""]])]),
    ("Tag mit Leerzeichen am Rand abgewiesen", [row(["tags": [" energie"]])]),
    ("Tag 41 Zeichen abgewiesen", [row(["tags": [String(repeating: "x", count: 41)]])]),
    ("doppelter Tag abgewiesen", [row(["tags": ["energie", "energie"]])]),
    ("Tag-Duplikat nur in Großschreibung abgewiesen", [row(["tags": ["Energie", "energie"]])]),
    ("21 Tags abgewiesen", [row(["tags": (0..<21).map { "t\($0)" }])])
]
for (label, rows) in cases {
    rejects(label, message: structural) { try store.save(annotated(rows)) }
}
rejects("Referenzfehler auch bei replaceState abgewiesen", message: "verweist auf keine Buchung") { try store.replaceState(annotated([row(["transactionId": "tx-9"])])) }
rejects("ungültiger costType auch beim Export abgewiesen", message: structural) { _ = try NativeJSON.exportBackup(annotated([row(["costType": "bogus"])])) }
let invalidAnnotationBackup = try JSONSerialization.data(withJSONObject: ["meta": ["app": "CashCountDesktop", "version": 1], "data": annotated([row(["scope": "work"])])])
rejects("ungültiger scope auch beim Backup-Import abgewiesen", message: structural) { _ = try NativeJSON.backupRoot(from: invalidAnnotationBackup) }
rejects("Annotation auf Buchung, die im Root fehlt, beim Import abgewiesen", message: "verweist auf keine Buchung") {
    var orphan = empty; orphan["annotations"] = [row()]
    _ = try NativeJSON.backupRoot(from: try JSONSerialization.data(withJSONObject: ["meta": ["app": "CashCountDesktop", "version": 1], "data": orphan]))
}
check(try store.load()?["annotations"] as? [[String: Any]] != nil, "abgewiesene Annotations ändern den gespeicherten Root nicht")
let afterRejects = try store.load()?["annotations"] as? [[String: Any]]
check(afterRejects?.count == 1 && afterRejects?[0]["tags"] as? [String] == [String(repeating: "x", count: 40)], "gespeicherter Root nach allen Ablehnungen unverändert")

let secretText = "Zugangsdaten"
var secretAnnotation = withAnnotations
secretAnnotation["annotations"] = [row(["apiToken": "synthetisch"])]
rejects("Geheimfeld direkt in annotations beim Speichern abgewiesen", message: secretText) { try store.save(secretAnnotation) }
rejects("Geheimfeld direkt in annotations beim Export abgewiesen", message: secretText) { _ = try NativeJSON.exportBackup(secretAnnotation) }
let secretAnnotationBackup = try JSONSerialization.data(withJSONObject: ["meta": ["app": "CashCountDesktop", "version": 1], "data": secretAnnotation])
rejects("Geheimfeld direkt in annotations beim Backup-Import abgewiesen", message: secretText) { _ = try NativeJSON.backupRoot(from: secretAnnotationBackup) }
secretAnnotation["annotations"] = [row(["meta": ["password": "synthetisch"]])]
rejects("verschachteltes Geheimfeld in annotations abgewiesen", message: secretText) { try store.save(secretAnnotation) }

var deepAnnotationValue: Any = "ende"
for _ in 0..<40 { deepAnnotationValue = ["nested": deepAnnotationValue] }
var deepAnnotation = withAnnotations
deepAnnotation["annotations"] = [row(["extra": deepAnnotationValue])]
rejects("übermäßig tief verschachtelte annotations abgewiesen", message: "zu tief") { try store.save(deepAnnotation) }

var invalidTypeAnnotation = withAnnotations
invalidTypeAnnotation["annotations"] = [row(["extra": Double.nan])]
rejects("ungültige Zahl in annotations abgewiesen", message: "Ungültige Zahl") { try store.save(invalidTypeAnnotation) }
invalidTypeAnnotation["annotations"] = [row(["extra": Date()])]
rejects("ungültiger JSON-Typ in annotations abgewiesen", message: "Ungültiger JSON-Wert") { try store.save(invalidTypeAnnotation) }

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
for operation in ["receipt.keyStatus", "receipt.setKey", "receipt.pickImage", "receipt.queue", "receipt.pairing",
               "receipt.scan", "receipt.status"] {
    check(try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": operation, "payload": NSNull()], expectedNonce: nonce).operation == operation, "Bridge \(operation)")
}
check(try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "receipt.extract", "payload": ["imageRef": "beleg-ab12cd34.jpg"]], expectedNonce: nonce).operation == "receipt.extract", "Bridge receipt.extract mit Bildnamen")
rejects("receipt.extract verlangt einen einfachen Bildnamen") { _ = try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "receipt.extract", "payload": ["imageRef": "../beleg.jpg"]], expectedNonce: nonce) }
check(try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "receipt.inbox", "payload": NSNull()], expectedNonce: nonce).operation == "receipt.inbox", "Bridge receipt.inbox mit null")
check(try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "receipt.dismiss", "payload": ["imageRef": "beleg-ab12cd34.jpg"]], expectedNonce: nonce).operation == "receipt.dismiss", "Bridge receipt.dismiss mit Bildnamen")
rejects("receipt.dismiss weist Pfad-Traversal ab") { _ = try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "receipt.dismiss", "payload": ["imageRef": "../beleg.jpg"]], expectedNonce: nonce) }
rejects("receipt.dismiss verlangt .jpg") { _ = try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "receipt.dismiss", "payload": ["imageRef": "beleg.png"]], expectedNonce: nonce) }
rejects("receipt.setKey verlangt null") { _ = try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "receipt.setKey", "payload": [:]], expectedNonce: nonce) }
rejects("discardSyncJournal verlangt null") { _ = try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "discardSyncJournal", "payload": [:]], expectedNonce: nonce) }
rejects("payloadlose Operation verlangt null") { _ = try BridgeValidation.parse(["id": id, "nonce": nonce, "operation": "loadAccountConfig", "payload": [:]], expectedNonce: nonce) }
rejects("Nonce falsch") { _ = try BridgeValidation.parse(call, expectedNonce: "falsch") }
var badCall = call
badCall["operation"] = "deleteFile"
rejects("Operation außerhalb Allowlist") { _ = try BridgeValidation.parse(badCall, expectedNonce: nonce) }
check(BridgeValidation.validFrame(isMainFrame: true, scheme: "http", host: "127.0.0.1", port: 4321, expectedPort: 4321), "lokaler Hauptframe")
check(!BridgeValidation.validFrame(isMainFrame: false, scheme: "http", host: "127.0.0.1", port: 4321, expectedPort: 4321), "Subframe abgewiesen")
check(!BridgeValidation.validFrame(isMainFrame: true, scheme: "https", host: "example.com", port: 443, expectedPort: 4321), "Remote-Origin abgewiesen")

// Verteilungsmatrix: budget.areas[] / budget.allocations[] (Pfade save, replaceState, exportBackup, backupRoot, load).
let matrixText = "Ungültige Verteilungsmatrix"
func matrixBase() -> [String: Any] {
    var root = empty
    root["ledger"] = ["settings": [:], "accounts": [], "transactions": [], "transfers": [],
        "categories": [["id": "c-food", "name": "Essen", "type": "expense"],
                       ["id": "c-fun", "name": "Freizeit", "type": "expense"],
                       ["id": "c-both", "name": "Misch", "type": "both"],
                       ["id": "c-inc", "name": "Lohn", "type": "income"],
                       ["id": "c-old", "name": "Alt", "type": "expense", "archived": true]],
        "recurring": [["id": "r-1"]]]
    root["goals"] = [["id": "g-1", "name": "Urlaub"]]
    root["envelopes"] = ["settings": NSNull(), "buckets": [["id": "b-1", "name": "Umschlag"]], "allocations": []]
    root["budget"] = ["months": [["month": "2026-12", "limitCents": 100000, "categoryLimits": []],
                                 ["month": "2027-01", "limitCents": 50000, "categoryLimits": []],
                                 ["month": "2027-02", "limitCents": NSNull(), "categoryLimits": []],
                                 ["month": "2027-03", "limitCents": 0, "categoryLimits": []]],
                      "templates": [], "carryovers": []]
    return root
}
func areaRow(_ overrides: [String: Any] = [:], remove: [String] = []) -> [String: Any] {
    var value: [String: Any] = ["id": "a-res", "name": "Rücklagen", "kind": "reserve", "order": 0]
    for (key, item) in overrides { value[key] = item }
    for key in remove { value.removeValue(forKey: key) }
    return value
}
func allocRow(_ overrides: [String: Any] = [:], remove: [String] = []) -> [String: Any] {
    var value: [String: Any] = ["id": "al-1", "month": "2026-12", "areaId": "a-res", "label": "Urlaub", "amountCents": 40000,
                                "priority": "must", "costType": "fixed", "goalId": "g-1"]
    for (key, item) in overrides { value[key] = item }
    for key in remove { value.removeValue(forKey: key) }
    return value
}
func matrixRoot(areas: Any? = [areaRow(), areaRow(["id": "a-var", "name": "Variabel", "kind": "variable"], remove: ["order"])],
                allocations: Any? = [allocRow()], mutate: ((inout [String: Any]) -> Void)? = nil) -> [String: Any] {
    var root = matrixBase()
    var budget = root["budget"] as! [String: Any]
    if let areas { budget["areas"] = areas }
    if let allocations { budget["allocations"] = allocations }
    root["budget"] = budget
    mutate?(&root)
    return root
}
// Positivfälle: Altdaten und gültige Matrix auf allen Pfaden.
try store.save(matrixBase())
check(try store.load() != nil, "Matrix: Altdaten ohne areas/allocations bleiben gültig")
try store.save(matrixRoot(areas: [], allocations: []))
check(true, "Matrix: leere Arrays gültig")
try store.save(matrixRoot(areas: nil, allocations: nil))
let matrixValid = matrixRoot()
try store.save(matrixValid)
let matrixLoaded = try store.load()
let matrixAllocs = (matrixLoaded?["budget"] as? [String: Any])?["allocations"] as? [[String: Any]]
check(matrixAllocs?.count == 1 && matrixAllocs?[0]["amountCents"] as? Int == 40000 && matrixAllocs?[0]["goalId"] as? String == "g-1",
      "Matrix: gültige Matrix verlustfrei gespeichert und geladen")
try store.replaceState(matrixValid)
check(try NativeJSON.backupRoot(from: NativeJSON.exportBackup(matrixValid))["budgetDesktopVersion"] as? Int == 1, "Matrix: exportBackup/backupRoot-Rundlauf")
try store.save(matrixRoot(areas: [areaRow(["name": String(repeating: "r", count: 60)]), areaRow(["id": "a-2", "name": String(repeating: "\u{1F600}", count: 30), "kind": "oneoff"]),
    areaRow(["id": "a-3", "name": "Fix", "kind": "fixed", "order": 9_007_199_254_740_991]), areaRow(["id": "a-4", "name": "Wied", "kind": "recurring"]),
    areaRow(["id": "a-5", "name": "Umschl", "kind": "envelope"])], allocations: []))
check(true, "Matrix: Bereiche mit 60 Einheiten, 30 Emojis (60 UTF-16-Einheiten), order 0 und 2^53-1, alle sechs Arten gültig")
try store.save(matrixRoot(areas: [areaRow(remove: ["order"])], allocations: []))
check(true, "Matrix: Bereich ohne order gültig (order ist optional; order null wäre ungültig)")
let okCases: [(String, [[String: Any]])] = [
    ("Betrag 0 und Label mit genau 80 Einheiten", [allocRow(["amountCents": 0, "label": String(repeating: "l", count: 80)])]),
    ("priority/costType null und fehlend, keine Referenz", [allocRow(["priority": NSNull(), "costType": NSNull()], remove: ["goalId"]), allocRow(["id": "al-2"], remove: ["priority", "costType", "goalId"])]),
    ("Bezugsfelder null gelten als nicht gesetzt (categoryId/bucketId/goalId/recurringId)", [allocRow(["categoryId": NSNull(), "amountCents": 10000], remove: ["goalId"]), allocRow(["id": "al-2", "bucketId": NSNull(), "amountCents": 10000], remove: ["goalId"]), allocRow(["id": "al-3", "goalId": NSNull(), "amountCents": 10000]), allocRow(["id": "al-4", "recurringId": NSNull(), "amountCents": 10000], remove: ["goalId"])]),
    ("Bezugsfeld null plus eine echte Referenz bleibt erlaubt", [allocRow(["categoryId": NSNull(), "bucketId": "b-1", "amountCents": 10000], remove: ["goalId"]), allocRow(["id": "al-2", "goalId": NSNull(), "bucketId": "b-1", "amountCents": 10000])]),
    ("priority/costType null mit echter Referenz", [allocRow(["priority": NSNull(), "costType": NSNull(), "goalId": "g-1"])]),
    ("Kategorie (expense, both) mit Verweis", [allocRow(["categoryId": "c-food"], remove: ["goalId"]), allocRow(["id": "al-2", "categoryId": "c-both"], remove: ["goalId"])]),
    ("dieselbe Kategorie in verschiedenen Monaten", [allocRow(["categoryId": "c-food"], remove: ["goalId"]), allocRow(["id": "al-2", "month": "2027-01", "categoryId": "c-food"], remove: ["goalId"])]),
    ("Umschlag- und Wiederkehrend-Verweis", [allocRow(["bucketId": "b-1"], remove: ["goalId"]), allocRow(["id": "al-2", "recurringId": "r-1"], remove: ["goalId"])]),
    ("Summe genau gleich Limit", [allocRow(["amountCents": 60000]), allocRow(["id": "al-2", "amountCents": 40000], remove: ["goalId"])]),
    ("Limit 0 mit Allokation 0", [allocRow(["month": "2027-03", "amountCents": 0])]),
    ("Dezimalschreibweise 400.0 als ganzer Cent-Wert", [allocRow(["amountCents": 400.0])])
]
for (label, rows) in okCases {
    try store.save(matrixRoot(allocations: rows))
    check(true, "Matrix: \(label) gültig")
}
// Null-Verweise und null-Enumwerte werden kanonisch als null gespeichert („null zählt als nicht gesetzt“).
try store.save(matrixRoot(allocations: [allocRow(["categoryId": NSNull(), "priority": NSNull(), "costType": NSNull()], remove: ["goalId"])]))
let nullMatrixLoaded = (try store.load()?["budget"] as? [String: Any])?["allocations"] as? [[String: Any]]
check((nullMatrixLoaded?.first?["categoryId"] as? NSNull) != nil && (nullMatrixLoaded?.first?["priority"] as? NSNull) != nil
        && (nullMatrixLoaded?.first?["costType"] as? NSNull) != nil,
      "Matrix: categoryId/priority/costType null werden gespeichert und bleiben null")
// Negativfälle: jede Abweichung ändert genau eine Regel; Ursache über den Fehlertext belegt.
let longName = String(repeating: "n", count: 61)
let areaBad: [(String, Any)] = [
    ("areas kein Array (Objekt)", ["a": 1]), ("areas null", NSNull()), ("areas String", "x"),
    ("area kein Objekt", ["x"]), ("area unbekanntes Feld", [areaRow(["color": "red"])]),
    ("area id fehlt", [areaRow(remove: ["id"])]), ("area id leer", [areaRow(["id": ""])]), ("area id mit Leerzeichen", [areaRow(["id": " a-res"])]),
    ("area id Zahl", [areaRow(["id": 7])]),
    ("area doppelte id", [areaRow(), areaRow(["name": "Anders"])]),
    ("area name fehlt", [areaRow(remove: ["name"])]), ("area name leer", [areaRow(["name": ""])]), ("area name 61 Zeichen", [areaRow(["name": longName])]),
    ("area name 31 Emojis (62 UTF-16-Einheiten)", [areaRow(["name": String(repeating: "\u{1F600}", count: 31)])]),
    ("area name mit führendem Leerzeichen", [areaRow(["name": " Rücklagen"])]), ("area name mit Zeilenumbruch am Ende", [areaRow(["name": "Rücklagen\n"])]),
    ("area name doppelt (Groß/Klein)", [areaRow(), areaRow(["id": "a-2", "name": "RÜCKLAGEN"])]),
    ("area kind fehlt", [areaRow(remove: ["kind"])]), ("area kind außerhalb Enum", [areaRow(["kind": "savings"])]), ("area kind Großschreibung", [areaRow(["kind": "Reserve"])]),
    ("area order negativ", [areaRow(["order": -1])]), ("area order Dezimal", [areaRow(["order": 1.5])]), ("area order unsicher", [areaRow(["order": 9_007_199_254_740_992])]),
    ("area order String", [areaRow(["order": "1"])]), ("area order Bool", [areaRow(["order": true])]), ("area order null", [areaRow(["order": NSNull()])])
]
for (label, value) in areaBad {
    rejects("Matrix: \(label) abgewiesen", message: "\(matrixText) (areas)") { try store.save(matrixRoot(areas: value, allocations: [])) }
}
let allocBad: [(String, Any, String)] = [
    ("allocations kein Array", ["a": 1], "kein Array"), ("allocations null", NSNull(), "kein Array"), ("allocations String", "x", "kein Array"),
    ("Allokation kein Objekt", [42], "kein Objekt"), ("Allokation unbekanntes Feld", [allocRow(["note": "x"])], "unbekanntes Feld"),
    ("Allokation id fehlt", [allocRow(remove: ["id"])], "id"), ("Allokation id untrimmed", [allocRow(["id": "al-1 "])], "id"),
    ("Allokation doppelte id", [allocRow(), allocRow(["amountCents": 1])], "doppelte id"),
    ("month fehlt", [allocRow(remove: ["month"])], "month"), ("month 2026-13", [allocRow(["month": "2026-13"])], "month"), ("month 2026-00", [allocRow(["month": "2026-00"])], "month"),
    ("month Tagesformat", [allocRow(["month": "2026-12-01"])], "month"), ("month 2026-1", [allocRow(["month": "2026-1"])], "month"), ("month Zahl", [allocRow(["month": 202612])], "month"),
    ("areaId fehlt", [allocRow(remove: ["areaId"])], "areaId"), ("areaId unbekannt", [allocRow(["areaId": "a-x"])], "areaId verweist auf keinen Bereich"),
    ("label fehlt", [allocRow(remove: ["label"])], "label"), ("label leer", [allocRow(["label": ""])], "label"), ("label 81 Zeichen", [allocRow(["label": String(repeating: "l", count: 81)])], "label"),
    ("label untrimmed", [allocRow(["label": "Urlaub "])], "label"),
    ("amountCents fehlt", [allocRow(remove: ["amountCents"])], "amountCents"), ("amountCents negativ", [allocRow(["amountCents": -1])], "amountCents"),
    ("amountCents Dezimal", [allocRow(["amountCents": 10.5])], "Ungültiger Centbetrag"), ("amountCents String", [allocRow(["amountCents": "100"])], "Ungültiger Centbetrag"),
    ("amountCents Bool", [allocRow(["amountCents": true])], "Ungültiger Centbetrag"), ("amountCents unsicher", [allocRow(["amountCents": 9_007_199_254_740_992])], "Ungültiger Centbetrag"),
    ("amountCents null", [allocRow(["amountCents": NSNull()])], "Ungültiger Centbetrag"),
    ("priority außerhalb Enum", [allocRow(["priority": "high"])], "priority"), ("priority Zahl", [allocRow(["priority": 1])], "priority"),
    ("costType außerhalb Enum", [allocRow(["costType": "oneoff"])], "costType"), ("costType Zahl", [allocRow(["costType": 1])], "costType"),
    ("zwei Referenzen (goal + category)", [allocRow(["categoryId": "c-food"])], "höchstens eine Referenz"),
    ("zwei Referenzen (bucket + recurring)", [allocRow(["bucketId": "b-1", "recurringId": "r-1"], remove: ["goalId"])], "höchstens eine Referenz"),
    ("Referenz leer bleibt ungültig (leer ist nicht dasselbe wie nicht gesetzt)", [allocRow(["bucketId": ""], remove: ["goalId"])], "bucketId"),
    ("categoryId leer bleibt ungültig", [allocRow(["categoryId": ""], remove: ["goalId"])], "categoryId"),
    ("Referenz leer", [allocRow(["goalId": ""])], "goalId"),
    ("categoryId unbekannt", [allocRow(["categoryId": "c-x"], remove: ["goalId"])], "categoryId verweist auf keine aktive Ausgabe-Kategorie"),
    ("categoryId Einnahme-Kategorie", [allocRow(["categoryId": "c-inc"], remove: ["goalId"])], "categoryId verweist auf keine aktive Ausgabe-Kategorie"),
    ("categoryId archiviert", [allocRow(["categoryId": "c-old"], remove: ["goalId"])], "categoryId verweist auf keine aktive Ausgabe-Kategorie"),
    ("bucketId unbekannt", [allocRow(["bucketId": "b-x"], remove: ["goalId"])], "bucketId verweist auf keinen Umschlag"),
    ("goalId unbekannt", [allocRow(["goalId": "g-x"])], "goalId verweist auf kein Ziel"),
    ("recurringId unbekannt", [allocRow(["recurringId": "r-x"], remove: ["goalId"])], "recurringId verweist auf keine Wiederkehrende"),
    ("categoryId im Monat doppelt", [allocRow(["categoryId": "c-food"], remove: ["goalId"]), allocRow(["id": "al-2", "categoryId": "c-food", "label": "Zweite"], remove: ["goalId"])], "categoryId je Monat doppelt"),
    ("Summe über Limit (100001 > 100000)", [allocRow(["amountCents": 60000]), allocRow(["id": "al-2", "amountCents": 40001], remove: ["goalId"])], "überplant"),
    ("einzelne Allokation über Limit", [allocRow(["amountCents": 100001])], "überplant"),
    ("Monat ohne Datensatz", [allocRow(["month": "2030-01"])], "kein Gesamtlimit"),
    ("Monat mit limitCents null", [allocRow(["month": "2027-02"])], "kein Gesamtlimit"),
    ("Limit 0, Allokation 1", [allocRow(["month": "2027-03", "amountCents": 1])], "überplant"),
    ("Summe nicht sicher darstellbar", [allocRow(["amountCents": 9_007_199_254_740_991]), allocRow(["id": "al-2", "amountCents": 1], remove: ["goalId"])], "Summe nicht sicher")
]
for (label, value, fragment) in allocBad {
    rejects("Matrix: \(label) abgewiesen", message: fragment) { try store.save(matrixRoot(allocations: value)) }
}
rejects("Matrix: Allokation ohne vorhandene areas abgewiesen", message: "areaId verweist auf keinen Bereich") { try store.save(matrixRoot(areas: nil)) }
check(try store.load() != nil, "Matrix: abgewiesene Wurzeln lassen den gespeicherten Root unberührt")
let matrixStored = try Data(contentsOf: store.stateURL)
let matrixOver = matrixRoot(allocations: [allocRow(["amountCents": 100001])])
rejects("Matrix: Überplanung bei replaceState abgewiesen", message: "überplant") { try store.replaceState(matrixOver) }
rejects("Matrix: Überplanung bei exportBackup abgewiesen", message: "überplant") { _ = try NativeJSON.exportBackup(matrixOver) }
check(try Data(contentsOf: store.stateURL) == matrixStored, "Matrix: replaceState/Export-Fehler ohne Schreibzugriff")
let overBackup = try JSONSerialization.data(withJSONObject: ["meta": ["app": "CashCountDesktop", "version": 1], "data": matrixOver] as [String: Any])
rejects("Matrix: Überplanung beim Backup-Import abgewiesen", message: "überplant") { _ = try NativeJSON.backupRoot(from: overBackup) }
let goodBackup = try JSONSerialization.data(withJSONObject: ["meta": ["app": "CashCountDesktop", "version": 1], "data": matrixValid] as [String: Any])
check(((try NativeJSON.backupRoot(from: goodBackup)["budget"] as? [String: Any])?["areas"] as? [Any])?.count == 2, "Matrix: gültiges Backup-Import erhält areas")
// Laden: eine bereits auf der Platte liegende ungültige Datei wird ebenfalls abgewiesen.
let matrixOverBytes = try JSONSerialization.data(withJSONObject: matrixOver)
try matrixOverBytes.write(to: store.stateURL)
try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: store.stateURL.path)
rejects("Matrix: load() weist ungültige Platte ab", message: "überplant") { _ = try store.load() }
try store.save(empty)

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

// Belege (receipts[]): Feldregeln wie core/model.mjs (Allowlist, Pflichtfelder, Centbetraege).
// Kategorie und Buchung einer Position sind Provenienz und werden nicht auf Existenz geprueft.
func receiptRoot(_ receipts: Any) -> [String: Any] {
    var root = empty
    root["receipts"] = receipts
    return root
}
let validReceipt: [String: Any] = [
    "id": "receipt-1", "date": "2026-03-10", "store": "Lidl", "currency": "EUR",
    "totalCents": 129, "source": "manual",
    "positions": [["id": "p1", "product": "Milch", "amountCents": 129, "categoryId": "food"]],
]
try store.save(receiptRoot([validReceipt]))
let loadedReceipts = try store.load()
check((loadedReceipts?["receipts"] as? [[String: Any]])?.count == 1, "Root mit receipts[] verlustfrei gespeichert und geladen")
check((loadedReceipts?["receipts"] as? [[String: Any]])?[0]["store"] as? String == "Lidl", "Beleg mit Laden erhalten")
let receiptStructural = "Ungueltiger Beleg"
rejects("receipts als Objekt abgewiesen", message: receiptStructural) { try store.save(receiptRoot(["kein-array"])) }
rejects("Beleg mit unbekanntem Feld abgewiesen", message: receiptStructural) {
    var receipt = validReceipt
    receipt["erfunden"] = true
    try store.save(receiptRoot([receipt]))
}
rejects("Beleg mit ungueltigem Datum abgewiesen", message: receiptStructural) {
    var receipt = validReceipt
    receipt["date"] = "10.03.2026"
    try store.save(receiptRoot([receipt]))
}
rejects("Beleg mit Fliesskommabetrag abgewiesen", message: "Centbetrag") {
    var receipt = validReceipt
    receipt["totalCents"] = 12.5
    try store.save(receiptRoot([receipt]))
}
rejects("Beleg mit unbekannter Herkunft abgewiesen", message: receiptStructural) {
    var receipt = validReceipt
    receipt["source"] = "internet"
    try store.save(receiptRoot([receipt]))
}
rejects("Beleg ohne Positionen abgewiesen", message: receiptStructural) {
    var receipt = validReceipt
    receipt["positions"] = []
    try store.save(receiptRoot([receipt]))
}
rejects("Position ohne Produkt abgewiesen", message: receiptStructural) {
    var receipt = validReceipt
    receipt["positions"] = [["id": "p1", "amountCents": 129]]
    try store.save(receiptRoot([receipt]))
}
rejects("Beleg mit doppelter id abgewiesen", message: receiptStructural) {
    try store.save(receiptRoot([validReceipt, validReceipt]))
}
rejects("Beleg mit Geheimfeld abgewiesen") {
    var receipt = validReceipt
    receipt["apiKey"] = "synthetisch"
    try store.save(receiptRoot([receipt]))
}
check(try store.load()?["receipts"] as? [[String: Any]] != nil, "abgewiesene Belege aendern den gespeicherten Root nicht")
var incomeReceipt = validReceipt
incomeReceipt["direction"] = "income"
try store.save(receiptRoot([incomeReceipt]))
check((try store.load()?["receipts"] as? [[String: Any]])?[0]["direction"] as? String == "income", "Beleg mit Buchungsart erhalten")
rejects("Beleg mit ungueltiger Buchungsart abgewiesen", message: receiptStructural) {
    var receipt = validReceipt
    receipt["direction"] = "beides"
    try store.save(receiptRoot([receipt]))
}

// Katalog (catalog): Form und Grenzen wie core/model.mjs; keine Existenzpruefung der Verweise.
func catalogRoot(_ catalog: Any) -> [String: Any] {
    var root = empty
    root["catalog"] = catalog
    return root
}
let validCatalog: [String: Any] = [
    "storeTypes": [["id": "type-1", "name": "Hofladen"]],
    "storeTypeDefaults": [["storeTypeId": "bakery", "categoryId": "food"]],
    "merchants": [["id": "m1", "name": "Lidl", "storeTypeId": "discounter", "aliases": ["lidl gmbh"]]],
    "products": [["id": "pr1", "name": "Milch", "categoryId": "food",
                  "aliases": [["merchantId": "m1", "originalName": "H-MILCH 1,5%"]]]],
]
try store.save(catalogRoot(validCatalog))
check(((try store.load()?["catalog"]) as? [String: Any])?["merchants"] is [Any], "Root mit catalog verlustfrei gespeichert und geladen")
let catalogStructural = "Ungueltiger Katalog"
rejects("catalog als Array abgewiesen", message: catalogStructural) { try store.save(catalogRoot([Any]())) }
rejects("catalog mit unbekanntem Feld abgewiesen", message: catalogStructural) {
    var catalog = validCatalog
    catalog["erfunden"] = []
    try store.save(catalogRoot(catalog))
}
rejects("Geschaeftsart mit doppeltem Namen abgewiesen", message: catalogStructural) {
    var catalog = validCatalog
    catalog["storeTypes"] = [["id": "a", "name": "Hofladen"], ["id": "b", "name": "hofladen"]]
    try store.save(catalogRoot(catalog))
}
rejects("Haendler mit leerem Namen abgewiesen", message: catalogStructural) {
    var catalog = validCatalog
    catalog["merchants"] = [["id": "m1", "name": "", "aliases": [String]()]]
    try store.save(catalogRoot(catalog))
}
rejects("Haendler mit doppeltem Alias abgewiesen", message: catalogStructural) {
    var catalog = validCatalog
    catalog["merchants"] = [["id": "m1", "name": "Lidl", "aliases": ["lidl", "lidl"]]]
    try store.save(catalogRoot(catalog))
}
rejects("Haendler mit mehr als 50 Aliasen abgewiesen", message: catalogStructural) {
    var catalog = validCatalog
    catalog["merchants"] = [["id": "m1", "name": "Lidl", "aliases": (0..<51).map { "a\($0)" }]]
    try store.save(catalogRoot(catalog))
}
do {
    var withPlaces = validCatalog
    withPlaces["merchants"] = [["id": "m1", "name": "Lidl", "aliases": [String](), "placeIds": ["place-1", "place-2"]]]
    try store.save(catalogRoot(withPlaces))
    let loaded = ((try store.load()?["catalog"]) as? [String: Any])?["merchants"] as? [[String: Any]]
    check((loaded?.first?["placeIds"] as? [String])?.count == 2, "Haendler mit placeIds gespeichert und geladen")
}
rejects("Haendler mit mehr als 50 placeIds abgewiesen", message: catalogStructural) {
    var catalog = validCatalog
    catalog["merchants"] = [["id": "m1", "name": "Lidl", "aliases": [String](), "placeIds": (0..<51).map { "p\($0)" }]]
    try store.save(catalogRoot(catalog))
}
rejects("Produkt mit zu langem Originalnamen abgewiesen", message: catalogStructural) {
    var catalog = validCatalog
    catalog["products"] = [["id": "pr1", "name": "Milch",
                            "aliases": [["merchantId": "m1", "originalName": String(repeating: "x", count: 201)]]]]
    try store.save(catalogRoot(catalog))
}
rejects("Produkt mit doppelter id abgewiesen", message: catalogStructural) {
    var catalog = validCatalog
    catalog["products"] = [["id": "pr1", "name": "A"], ["id": "pr1", "name": "B"]]
    try store.save(catalogRoot(catalog))
}
rejects("Vorgabe-Kategorie mit doppelter Art abgewiesen", message: catalogStructural) {
    var catalog = validCatalog
    catalog["storeTypeDefaults"] = [["storeTypeId": "bakery", "categoryId": "a"], ["storeTypeId": "bakery", "categoryId": "b"]]
    try store.save(catalogRoot(catalog))
}
var catalogReceipt = validReceipt
catalogReceipt["merchantId"] = "m1"
catalogReceipt["storeTypeId"] = "supermarket"
try store.save(receiptRoot([catalogReceipt]))
check((try store.load()?["receipts"] as? [[String: Any]])?[0]["storeTypeId"] as? String == "supermarket", "Beleg mit merchantId und storeTypeId erhalten")

// Belegdetails (B1): neue optionale Felder, Werte nach Feldvertrag.
var detailReceipt = validReceipt
detailReceipt["time"] = "14:32"
detailReceipt["address"] = "Hauptstr. 1, 12345 Musterstadt"
detailReceipt["paymentMethod"] = "card"
detailReceipt["receiptNumber"] = "0123/45"
detailReceipt["vatCents"] = 20
detailReceipt["discountCents"] = 0
detailReceipt["depositCents"] = 25
detailReceipt["positions"] = [["id": "p1", "product": "Milch", "amountCents": 129, "unit": "piece",
                               "vatRatePercent": 7, "discountCents": 10, "isDeposit": true]]
try store.save(receiptRoot([detailReceipt]))
check((try store.load()?["receipts"] as? [[String: Any]])?[0]["paymentMethod"] as? String == "card", "Beleg mit Detailfeldern erhalten")
for (name, key, value) in [("time", "time", "24:00"), ("paymentMethod", "paymentMethod", "bitcoin"),
                           ("vatCents", "vatCents", -1), ("address", "address", ""),
                           ("receiptNumber", "receiptNumber", String(repeating: "x", count: 61))] as [(String, String, Any)] {
    rejects("Beleg mit ungueltigem \(name) abgewiesen", message: receiptStructural) {
        var receipt = validReceipt
        receipt[key] = value
        try store.save(receiptRoot([receipt]))
    }
}
for (name, key, value) in [("unit", "unit", "bunch"), ("vatRatePercent", "vatRatePercent", 101),
                           ("vatRatePercent Nachkomma", "vatRatePercent", 7.123), ("discountCents", "discountCents", -5),
                           ("isDeposit false", "isDeposit", false)] as [(String, String, Any)] {
    rejects("Position mit ungueltigem \(name) abgewiesen", message: receiptStructural) {
        var receipt = validReceipt
        receipt["positions"] = [["id": "p1", "product": "Milch", "amountCents": 129, key: value]]
        try store.save(receiptRoot([receipt]))
    }
}

// Zweck je Position (COICOP): gueltiger Code wird gespeichert, ungueltiger abgewiesen.
var coicopReceipt = validReceipt
coicopReceipt["positions"] = [["id": "p1", "product": "Duschgel", "amountCents": 129, "coicop": "13"]]
try store.save(receiptRoot([coicopReceipt]))
let coicopPositions = (try store.load()?["receipts"] as? [[String: Any]])?[0]["positions"] as? [[String: Any]]
check(coicopPositions?[0]["coicop"] as? String == "13", "Position mit coicop 13 gespeichert")
for bad in ["99", "00", "1", 13] as [Any] {
    rejects("Position mit coicop \(bad) abgewiesen", message: receiptStructural) {
        var receipt = validReceipt
        receipt["positions"] = [["id": "p1", "product": "Milch", "amountCents": 129, "coicop": bad]]
        try store.save(receiptRoot([receipt]))
    }
}

// S1: Vorgängerversionen (backups/) und Quarantäne; S2: Temp-Reste. Nur Testordner.
let genStore = NativeStore(directory: sandbox.appendingPathComponent("generations"))
try genStore.save(empty)
check(genStore.generationNames().isEmpty, "erstes save ohne Vorgänger legt keine Generation an")
try genStore.save(nullable)
check(genStore.generationNames().count == 1, "save legt eine Vorgängerversion an")
try genStore.save(empty)
try genStore.save(nullable)
check(genStore.generationNames().count == 1, "weitere saves binnen 10 Minuten legen keine neue Generation an")
let genDirAttrs = try FileManager.default.attributesOfItem(atPath: genStore.backupsURL.path)
check(((genDirAttrs[.posixPermissions] as? NSNumber)?.intValue ?? -1) == 0o700, "backups-Ordner 0700")
let genFileAttrs = try FileManager.default.attributesOfItem(atPath: genStore.backupsURL.appendingPathComponent(genStore.generationNames()[0]).path)
check(((genFileAttrs[.posixPermissions] as? NSNumber)?.intValue ?? -1) == 0o600, "Generation 0600")
for index in 0..<25 { try genStore.replaceState(index % 2 == 0 ? empty : nullable) }
check(genStore.generationNames().count == NativeStore.maximumGenerations, "Generationen auf 20 begrenzt")
check(genStore.generationNames() == genStore.generationNames().sorted(), "Generationen nach Zeit sortiert")
check(FileManager.default.fileExists(atPath: genStore.directory.appendingPathComponent("before-import.json").path), "before-import.json bleibt zusätzlich")

let corruptStore = NativeStore(directory: sandbox.appendingPathComponent("corrupt"))
try corruptStore.save(empty)
try Data("{ kaputt".utf8).write(to: corruptStore.stateURL)
try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: corruptStore.stateURL.path)
rejects("kaputte Datei liefert klaren Fehler", message: "beschädigt") { _ = try corruptStore.load() }
let corruptFiles = try FileManager.default.contentsOfDirectory(atPath: corruptStore.directory.path).filter { $0.hasPrefix("corrupt-") }
check(corruptFiles.count == 1, "genau eine corrupt-Datei")
let corruptBytes = try Data(contentsOf: corruptStore.directory.appendingPathComponent(corruptFiles[0]))
check(corruptBytes == Data("{ kaputt".utf8), "kaputte Datei nach corrupt-* verschoben, nicht gelöscht")
check(try corruptStore.load() == nil, "nach Quarantäne ist der Bestand leer")
try corruptStore.replaceState(nullable)
check(try corruptStore.load() != nil, "replaceState funktioniert nach Quarantäne")
// replaceState scheitert auch an einer (noch nicht geladenen) kaputten Datei nicht.
try Data("nicht json".utf8).write(to: corruptStore.stateURL)
try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: corruptStore.stateURL.path)
try corruptStore.replaceState(empty)
check(try corruptStore.load() != nil, "replaceState ersetzt eine kaputte Datei ohne vorheriges load")

let tmpDir = sandbox.appendingPathComponent("tmpclean")
try FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true)
let oldTmp = tmpDir.appendingPathComponent(".\(UUID().uuidString).tmp")
let freshTmp = tmpDir.appendingPathComponent(".\(UUID().uuidString).tmp")
let foreignTmp = tmpDir.appendingPathComponent(".fremd.tmp")
for file in [oldTmp, freshTmp, foreignTmp] { try Data("x".utf8).write(to: file) }
try FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(-7200)], ofItemAtPath: oldTmp.path)
try FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(-7200)], ofItemAtPath: foreignTmp.path)
NativeStore.removeOrphanedTemporaries(in: tmpDir)
check(!FileManager.default.fileExists(atPath: oldTmp.path), "alte verwaiste Temp-Datei entfernt")
check(FileManager.default.fileExists(atPath: freshTmp.path), "frische Temp-Datei bleibt")
check(FileManager.default.fileExists(atPath: foreignTmp.path), "fremdes Muster bleibt")

print("Alle nativen Headless-Tests bestanden")
