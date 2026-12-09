# Security- und Datengrenzen-Review: CashCount Budget für macOS

Stand: 09.12.2026. Reine Codeprüfung von `desktop/native/{Storage,BridgeValidation,LocalHTTPServer,Host,GitHubTransport}.swift`, `desktop/core/{sync,persistence}.mjs` und `desktop/ui/{main,settings-ui,native-bridge}.mjs`. Keine echten Profile, Schlüssel, Finanzdaten, Repositories oder App-GUI wurden geöffnet. Alle Laufzeitprüfungen verwendeten synthetische Daten oder einen gemockten GitHub-Transport.

## Konkrete Befunde

### 1. Kritisch: leerer Desktop kann vorhandenes Remote-Ledger ersetzen — T7 (`core/sync`)

`desktop/core/sync.mjs:106-113` stuft einen leeren lokalen Root bei vorhandenem Remote-Root als `ready` mit `localChanged:true` ein. Die Schranke in `:145` verbietet leere Ledger nur, wenn **kein** Remote-Root existiert. `:153-163` schreibt daraufhin das leere Ledger und die leere Budgetdatei. Synthetischer Nachweis: `inspect(empty)` ergab `ready`; `push(empty, checkpoint, {confirmed:true,resolution:'useLocal'})` ergab `synced`, führte beide Writes aus und reduzierte die Zahl der Remote-Konten von 1 auf 0. Die aktuelle Shell in `desktop/ui/main.mjs:165-176` wählt für diesen Fall inzwischen automatisch `remote`; der Core bleibt für direkte Aufrufer und spätere UI-Änderungen gefährlich.

**Fix:** Im Core ein leeres lokales Ledger bei vorhandenem Remote-Bestand vor `push` abweisen. Wenn ein bewusstes vollständiges Löschen jemals gewünscht wird, braucht es eine eigene, ausdrücklich benannte Aktion mit gesonderter Bestätigung. Synthetischen Regressionstest für diesen Fall ergänzen.

### 2. Hoch: partieller Zwei-Dateien-Sync kann den Retry sperren — T7 (`core/sync`)

`desktop/core/sync.mjs:58-62` kombiniert das neue Ledger mit der alten Budgetdatei und normalisiert diese Kombination sofort. Nach einem erfolgreichen Ledger-Write (`:153-160`) und einem fehlgeschlagenen Budget-Write (`:161-176`) kann die alte Budgetdatei auf inzwischen entfernte Ledger-IDs zeigen. Der nächste `inspect` gibt dann `invalid` (`:98-100`) zurück; auch `push` verwirft den Remote-Stand vor der Auswertung des `pendingBudget`-Checkpoints (`:130-145`). Synthetischer Nachweis mit zwei einzeln gültigen Roots und einem künstlichen Fehler beim zweiten Write: `push` → `partial`, unmittelbar anschließendes `inspect(local, partial.checkpoint)` → `invalid/SYNC_FORMAT`. Nach App-Neustart ist der Checkpoint in der Shell ohnehin nur im Speicher (`desktop/ui/main.mjs:92`).

**Fix:** Remote-Dateien zuerst einzeln formal prüfen und ihre SHAs erfassen. Bei einer zur eigenen Ledger-Schreibantwort passenden `pendingBudget`-Revision den Budget-Retry mit CAS zulassen, bevor die gemischte Wurzel als endgültiger Root bewertet wird; bei fremder Änderung Konflikt statt Überschreiben melden. Den Checkpoint zusammen mit dem lokalen Root dauerhaft im getrennten Desktop-Datenroot halten oder einen gleichwertigen sicheren Wiederanlauf bereitstellen. Test: Ledger-IDs geändert, zweiter Write fehlgeschlagen, Retry und Neustart.

### 3. Hoch: Sync-Konfiguration prüft die Repository-Privatsphäre nicht — T7 (`native/GitHubTransport`)

`desktop/native/GitHubTransport.swift:20-27` akzeptiert jedes syntaktisch gültige `owner/repo`. Die anschließenden `read`/`write`-Aufrufe (`:31-54`, `:121-136`) verwenden dieses Repository ohne Privacy-Prüfung. Bei Eingabe eines öffentlichen Repositories würden private Finanzdaten in den beiden JSON-Dateien veröffentlicht. Der Transporttest prüft Repo-Syntax, HTTPS-Origin und Dateinamen, aber keine Repo-Eigenschaft.

**Fix:** Vor `configured:true` über die feste GitHub-API die Repository-Eigenschaft `private === true` prüfen und unzugängliche oder öffentliche Repositories für Schreibvorgänge sperren. Bei jedem Konfigurationswechsel die Freigabe zurücksetzen; synthetische Antworten für privat/öffentlich/fehlende Berechtigung testen. Eine alleinige Textwarnung im UI sichert diese Datengrenze nicht.

### 4. Hoch: Einstellungs-Import überspringt die Vorher-Sicherung — T6 (`ui/settings`), T8 (`native/Host`)

`desktop/ui/settings-ui.mjs:104-130` liest ein Backup per HTML-Dateifeld und ruft nach Vorschau und Bestätigung direkt `ctx.updateData(next)` auf. Das führt in `desktop/ui/main.mjs:63-66` zu `saveState`. Die Sicherung `before-import.json` wird aber ausschließlich im nativen `importBackup`-Zweig (`desktop/native/Host.swift:125-137`) erzeugt, den dieser UI-Pfad nie nutzt. Nach einem erfolgreichen vollständigen Ersatz existiert deshalb für den vorherigen Root kein garantierter Wiederherstellungspunkt. Ein nachträglicher Validierungsfehler ist geschützt; der bestätigte Ersatz selbst ist es nicht.

**Fix:** Vor jedem bestätigten Vollimport die alte Wurzel atomar im privaten Desktop-Root sichern und erst nach erfolgreicher Sicherung `saveState` zulassen. Der Native-Host sollte dafür einen einzigen kontrollierten Import-/Replace-Pfad anbieten; T6 bindet ihn in den Einstellungs-Import ein. Synthetischer Test: vorhandener Root, bestätigter Import, Inhalt der Vorher-Sicherung entspricht exakt dem alten Root; bei Sicherungsfehler bleibt der alte Root bestehen.

### 5. Mittel: Persistenz-Rundlauftest ist nach Vertragsnormalisierung veraltet — T7 (`tests/persistence`)

`desktop/tests/persistence.test.mjs:29-30,46-49` vergleicht den Backup-Rundlauf mit einem nicht kanonischen Fixture. Gemäß `desktop/CONTRACT.md` ergänzt die Normalisierung `goals[].purposeId`, `goals[].assignments` und `plans.events[].purposeId`. Der Test scheitert deshalb beim `deepStrictEqual`, obwohl der Import die Vertragsfelder korrekt ergänzt. **Fix:** Fixture kanonisch aufbauen oder die erwartete Wurzel vor dem Vergleich normalisieren; danach den Rundlauf erneut ausführen.

## Bereits bekannte Integrationsarbeit, nicht als neue Fehler gezählt

- `desktop/native/Host.swift:147` weist `github` noch ab, und `desktop/scripts/build-mac.sh:32-38` kompiliert den Transport noch nicht mit. T8 arbeitet daran.
- `desktop/ui/settings-ui.mjs:44,98` benötigt `loadAccountConfig`/`saveAccountConfig`; die Native-Allowlist enthält diese noch nicht. T8 arbeitet daran.
- Die bekannte Native-Prüfung von nullable `limitCents`, der Legacy-Import und die Config-Operationen bleiben T8-Aufgaben.

## Geprüfte Grenzen und Tests

- Privater Datenroot: `NativeStore` verwendet einen separaten Application-Support-Pfad, Dateimodus `0600`, Verzeichnis `0700`, atomaren Rename und eine Sicherung vor Import. Kein Codepfad in den geprüften Desktop-Modulen schreibt die mobile IndexedDB. Der Export enthält nach Native-Prüfung keine Zugangsdaten-Feldnamen.
- Native UI: Listener ist an `127.0.0.1` gebunden; Bridge prüft Hauptframe, Scheme, Host, Port, Nonce und Allowlist. Die Navigation ist auf die lokale Origin beschränkt. UI-Status schreibt mit `textContent`; der eingegebene Token wird nicht in Status oder Root übernommen.
- Vollständiger Lauf `node --test tests/*.test.mjs tests/integration/*.test.mjs`: 123 bestanden, 1 fehlgeschlagen (Befund 5). Die Sync-Tests umfassen SHA-Konflikt, Cancel, Teilabschluss und getrennte Dateien; die Fälle 1 und 2 fehlen. Der UI-Importtest prüft keine Vorher-Sicherung (Befund 4).
- `desktop/native/test-headless.sh`: alle Prüfungen bestanden, einschließlich Rechte, atomarem Ersatz, Bridge-Origin, MJS-MIME und Traversal-Sperre. Der erste Sandboxlauf durfte keinen lokalen Socket öffnen; der freigegebene Wiederholungslauf an `127.0.0.1` bestand. Keine Fremdnetzprobe.
- `GitHubTransportTests.swift` separat gegen `URLProtocol`-Mock kompiliert und ausgeführt: alle Prüfungen bestanden. Kein echter GitHub-Aufruf.

## Abnahmegrenze

Die Befunde 1–3 verhindern derzeit eine sichere Freigabe des privaten Zwei-Dateien-Syncs; Befund 4 betrifft die Wiederherstellbarkeit nach einem bestätigten Import. Die native Host-Anbindung und Config-Operationen sind noch im Aufbau. Dieses Review ersetzt keinen GUI-Test; ein solcher war ausdrücklich ausgeschlossen.
