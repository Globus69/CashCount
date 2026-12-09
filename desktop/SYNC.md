# Privater GitHub-Sync: Schnittstelle v1

Die mobile PWA behält `cashcount-data.json` exakt als Ledger-v2-Datei (`meta.app: "CashCount"`, `meta.version: 2`, `settings`, `accounts`, `categories`, `transactions`, `transfers`, `recurring`). Desktop-Budgetdaten stehen ausschließlich in `cashcount-budget-desktop.json`: `{app:"CashCountBudgetDesktop",version:1,revision,ledgerSha,budgetDesktopVersion:1,budget,plans,goals,envelopes,refunds}`. `ledgerSha` bezeichnet den Git-Blob-SHA der Ledgerdatei beim Budget-Schreibvorgang. Ein späterer mobiler Ledger-Commit darf davon abweichen; der Client prüft dann den neu kombinierten Root. Zwei Contents-API-Schreibvorgänge sind **nicht atomar**. Der Status `partial` zeigt einen erfolgreichen Ledger-Schreibvorgang und einen ausstehenden Budget-Schreibvorgang samt sicherem Retry-Checkpoint.

## Mobile-v2-Altbestand und Importbericht

Ein mobiles v2-Backup kann nach der v1-Migration ältere Buchungen oder Wiederholungsregeln ohne `accountId` enthalten. Backup- und Sync-Import verwenden dieselbe reine Kopierkonvertierung `convertMobileV2Ledger`: Nur fehlende, `null` oder leere `accountId`-Werte erhalten die bereits gespeicherte `settings.defaultAccountId`, sofern diese exakt auf ein vorhandenes Konto zeigt. Andernfalls wird der Import abgelehnt. Vorhandene nichtleere IDs werden nie erraten oder ersetzt; ungültige Referenzen lehnt anschließend die Ledger-Validierung ab. Konten, Namen, Anfangsbestände, Buchungen, Regeln und andere Ledger-Metadaten bleiben erhalten; Geheimfelder werden gezielt entfernt. Das mobile Quell-JSON wird nicht beschrieben. Ein späterer Desktop-Write bleibt ein eigener, bestätigter Sync-Vorgang.

`parseLegacyBackupWithReport(input)` liefert `{data,report}`; `importLegacyBackup` gibt nach erfolgreicher Speicherung den Bericht zurück. `inspect` und `pull` liefern `importReport`. Der Bericht enthält ausschließlich `convertedTransactions`, `convertedRecurring` und `defaultAccountApplied` (Anzahlen und Boolean, keine IDs, Namen, Beträge oder Salden). Beispiel: `{convertedTransactions:1,convertedRecurring:1,defaultAccountApplied:true}`. Ein fehlgeschlagener Import liefert keinen Erfolgsbericht.

Beim Lesen werden Ledgerdatei und Budgetdatei zunächst jeweils für sich geprüft. Falls ein eigener Ledger-Write erfolgreich war und der Budget-Write aussteht, dürfen **alle** alten Budgetbereiche vorübergehend auf entfernte Ledger-IDs zeigen. Der passende `pendingBudget`-Checkpoint erlaubt die erneute Prüfung; unmittelbar vor dem Retry-Write wird die vollständige Kombination aus Remote-Ledger und lokalem Budget validiert. Eine veränderte SHA oder Revision führt zum Konflikt, ein ungültiger Kandidat zu `invalid`, jeweils ohne Budget-Write.

## Native Bridge

`window.cashCountNative.request('github', payload)` leitet `payload` an `GitHubTransport.perform(action:payload:completion:)` weiter. Diese Operation ist asynchron; der Host muss das Promise erst im Completion-Handler erfüllen. `GitHubTransport` wird als langlebige Instanz im Host gehalten. `configure` erhält `{action:'configure',repo:'owner/repo',token:'...'}` und antwortet `{repo,configured:true}`. Token bleibt **nur im nativen Arbeitsspeicher**. `getConfig` mit `{action:'getConfig'}` antwortet `{repo,configured}` ohne Token. `read` mit `{action:'read',file:'cashcount-data.json'|'cashcount-budget-desktop.json'}` antwortet `{sha,content}` (UTF-8-JSON-Text) oder `{missing:true}` bei 404. `write` mit `{action:'write',file,content,expectedSha}` verwendet GitHub Contents PUT mit `sha` für Ersetzen; `expectedSha:null` erstellt nur, wenn der Pfad fehlt. Ergebnis `{sha}`. Fehler werden zu `{code,message}` der Bridge und enthalten nie Token oder Authorization-Header. Erlaubte Codes: `GITHUB_CONFIG`, `GITHUB_AUTH`, `GITHUB_FORBIDDEN`, `GITHUB_RATE_LIMIT`, `GITHUB_CONFLICT`, `GITHUB_NOT_FOUND`, `GITHUB_NETWORK`, `GITHUB_FORMAT`, `GITHUB_HTTP`.

Der Host gibt ausschließlich diese beiden Dateinamen weiter und nutzt nur `https://api.github.com/repos/{owner}/{repo}/contents/{file}`. Keine andere URL, kein Ref, Branch oder Pfadparameter aus JavaScript. Der Host muss `GitHubTransport.swift` in `build-mac.sh` mitkompilieren.

## Core API für die Oberfläche

`createSyncClient(transport)` aus `core/sync.mjs`; `transport` hat `readFile(file)` und `writeFile(file,content,expectedSha)` als async Methoden. Der Bridge-Adapter ist `{readFile:file=>request('github',{action:'read',file}),writeFile:(file,content,expectedSha)=>request('github',{action:'write',file,content,expectedSha})}`. Der Core behandelt `{missing:true}` als nicht vorhandene Datei. Keine Token in Core-Argumenten.

- `await client.inspect(local, checkpoint=null)`: liest beide Remotedateien und meldet `{status:'ready'|'conflict'|'invalid',remote,checkpoint,conflict?,ledgerAdvancedSinceBudget}`. `remote` ist ein validierter Desktop-Root oder `null`. Ein fehlendes Ledger liefert `remote:null`; ein vorhandenes Budget ohne Ledger ist `invalid`. `ledgerAdvancedSinceBudget:true` zeigt einen mobilen Ledger-Commit seit dem letzten Budget-Checkpoint, ohne das Budget zu verwerfen. Der Rückgabewert enthält keine Zugangsdaten. `inspect` schreibt nichts.
- `await client.pull(local, checkpoint=null)`: liest und validiert Remote, gibt `{status:'pulled',data,checkpoint}` oder `{status:'conflict'|'invalid',conflict?,...}`. Bei lokalem und entferntem Fortschritt wird nie automatisch ersetzt. Mit `{resolution:'useRemote'}` prüft der Client die beiden SHAs erneut gegen die unmittelbar vorher inspizierte Fassung; ein neuer mobiler Commit erfordert eine neue Auswahl. Ein Abbruch der Auswahl heißt: den Konflikt unverändert lassen.
- `await client.push(local, checkpoint, {confirmed:true})`: verlangt bewusste Benutzerbestätigung und einen vorherigen `inspect`-/`pull`-Checkpoint. Gibt `{status:'synced'|'partial'|'conflict'|'invalid',checkpoint,conflict?,...}`. Ohne Bestätigung wird mit `SYNC_CONFIRMATION_REQUIRED` abgewiesen. `partial` ist **niemals** `synced` und darf im UI nicht als vollständig angezeigt werden. Bei Fehler nach dem ersten Write enthält der Rückgabewert `error` und einen versionssicheren Checkpoint. Bei erneutem Push wird Remote erneut gelesen und CAS geprüft. Für die ausdrückliche Entscheidung „lokal verwenden“ nach `conflict` gilt `{confirmed:true,resolution:'useLocal'}` mit `inspected.checkpoint`; dieser enthält die SHAs der angezeigten Remote-Fassung. Alternativ kann `expectedRemote:conflict.files` übergeben werden. Haben sich die Dateien seit der Entscheidung geändert, bleibt der Konflikt offen. „Remote verwenden“ nutzt `pull(local,checkpoint,{resolution:'useRemote'})`. Abbrechen ruft weder Pull noch Push auf.

`checkpoint` muss der Desktop-Host bei einer erfolgreichen lokalen Zustandsübernahme zusammen mit dem Root im **getrennten Desktop-Datenroot** speichern; niemals in den mobilen Ledger-JSON-Text schreiben. Bis das UI diesen Checkpoint dauerhaft speichert, muss nach App-Neustart ein erneuter manueller Inspect/Pull vor Push stattfinden. Der Core ändert den Ledger oder Budgetdaten nie in-place; alle Werte werden vor dem Schreiben durch `normalizeDesktopData` validiert. `conflict` enthält die geänderten Seiten und SHAs als Basis für eine ausdrückliche Nutzerentscheidung; `cancel` führt zu keinem Write.

## Dauerhafter Retry-Checkpoint je Repository

### B3: atomisches Vorsatzjournal vor Remote-Writes

Zusätzlich zum v1-Checkpoint hält der native Store `sync-journal.json` im privaten Desktop-Datenroot (`0600`, Verzeichnis `0700`). Das versionierte `repos`-Mapping ist exakt an das konfigurierte `owner/repo` gebunden. Ein Eintrag enthält `version:1`, `base` (v1-Checkpoint mit beiden erwarteten Remote-SHAs und bisheriger Budgetrevision), `ledgerHash`, `budgetHash` (SHA-256 über kanonische lokale Bereiche), `candidate` (kanonische Budgetbereiche), `writesLedger` und optional `confirmedLedgerSha`/`confirmedBudgetSha`. Er enthält keinen Token und gelangt nicht in Backups oder mobile Dateien.

Die Bridge-Operationen `loadSyncJournal`, `clearSyncJournal` und `discardSyncJournal` erhalten `null`; `beginSyncJournal` erhält `{journal}`; `confirmSyncJournal` erhält `{file:'ledger'|'budget',sha}`. Alle Operationen verwenden ausschließlich das aktuell konfigurierte Repository. `beginSyncJournal` validiert die vollständige verschachtelte Budgetstruktur und den inhaltsgebundenen SHA-256-Fingerprint des Candidates und persistiert atomar **vor** dem ersten GitHub-Write; ein Fehler lässt null Remote-Writes zu. Die Fingerprint-Regel entspricht `core/sync.mjs`: rekursiv nach UTF-16 sortierte Objektschlüssel, unveränderte Listenreihenfolge, `JSON.stringify`-Skalare, SHA-256 über UTF-8. Die Bridge begrenzt Journal-Payloads bereits vor dem Store-Zugriff. Nach jeder bestätigten GitHub-Antwort persistiert `confirmSyncJournal` die eigene neue SHA **vor** der Rückgabe an den Core. Ein Crash zwischen GitHub-Write und dieser Bestätigung ist kein Eigentumsnachweis: eine abweichende Remote-SHA ist Konflikt ohne automatischen Write.

Beim Neustart prüft die Shell Journalversion, Kandidatenhash, lokalen Ledger-/Budgethash, beide Remote-SHAs und die Budgetrevision. Nur eine belegte eigene Ledger-SHA erzeugt einen `pendingBudget`-Checkpoint. Der Core prüft die endgültige Kombination und schreibt dann ausschließlich die Budgetdatei mit CAS auf die erwartete alte Budget-SHA. Fremde Ledger- oder Budget-SHAs führen ohne Write zu einem Konflikt. Nach bestätigtem Budget-Write wird der finale Checkpoint gespeichert und erst dann der Journaleintrag entfernt. Der native Store lässt `clearSyncJournal` ausschließlich bei einem dauerhaft gespeicherten Final-Checkpoint für dasselbe Repository mit bestätigten SHAs, passenden Hashes, `budgetRevision = base + 1` und ohne `pendingBudget:true` zu. Scheitert der Checkpoint-Save oder passt er nicht, bleibt das Journal als Eigentumsnachweis erhalten; `synced` wird nicht gemeldet.

Ein Journal ohne bestätigten Remote-Write (weder `confirmedLedgerSha` noch `confirmedBudgetSha`) ist kein Eigentumsnachweis und darf über `discardSyncJournal(null)` verworfen werden. Der native Store entfernt nur den Eintrag des konfigurierten Repositorys; mit gesetztem `confirmed*`-Feld oder ohne Journal schlägt die Operation ohne Write fehl, Antwort wie `clearSyncJournal`. Die UI verwirft, wenn (a) das Journal unbestätigt ist und lokale Daten seit Journal-Begin geändert wurden, oder (b) Remote-SHAs vom Journal abweichen und kein Write bestätigt ist. Danach läuft der normale Ablauf ab Inspect einschließlich Konfliktdialog (Remote übernehmen / Lokal veröffentlichen). Lokale Buchungen werden nie verworfen.

Bei Pull-Übernahme bleibt der Null-Marker vor Root-Schreiben bestehen. Ein fehlgeschlagener Root- oder Checkpoint-Save meldet keinen Erfolg und erzwingt eine frische Remote-Inspektion; ein Pull erzeugt keinen Remote-Write.

`loadSyncState`/`saveSyncState` müssen den Checkpoint im privaten Desktop-Datenroot dem **exakt konfigurierten** `owner/repo` zuordnen. Das lokale Dateiformat ist versioniert und enthält keine Tokens:

```json
{
  "version": 1,
  "repos": {
    "owner/repo": {
      "version": 1,
      "ledgerSha": "40-stelliger Git-Blob-SHA oder null",
      "budgetSha": "40-stelliger Git-Blob-SHA oder null",
      "ledgerHash": "SHA-256 des kanonischen lokalen Ledgers oder null",
      "budgetHash": "SHA-256 der kanonischen lokalen Budgetbereiche oder null",
      "budgetRevision": 1,
      "pendingBudget": true
    }
  }
}
```

`pendingBudget` ist nur nach erfolgreichem Ledger-Write und ausstehendem Budget-Write vorhanden und dann `true`; nach Erfolg wird es entfernt. `budgetSha` und `budgetRevision` bleiben im Pending-Zustand auf dem **vorherigen** Budgetstand, `ledgerSha` und `ledgerHash` auf dem **neu geschriebenen** Ledgerstand. `loadSyncState` gibt ausschließlich den Eintrag für das aktuell konfigurierte Repository zurück, oder `null`. `saveSyncState` aktualisiert ausschließlich diesen Eintrag atomar. Ein Repository-Wechsel darf den Checkpoint eines anderen Repositorys weder laden noch als Schreibbasis verwenden. Der Desktop-Root und dieser Checkpoint müssen bei lokaler Übernahme konsistent gespeichert werden. Die UI muss `pendingBudget` unverändert an `inspect` und `push` weitergeben und nach `partial` dauerhaft sichern; `budgetHash:null` ist kein Ersatz für das Pending-Merkmal. Bei passender Ledger- und Budget-SHA sowie Revision schreibt der Core im Retry nur die Budgetdatei mit CAS. Jede fremde SHA- oder Revisionsänderung ergibt einen Konflikt.

Die SHA-256-Hashes in diesem lokalen Checkpoint sind Vergleichswerte des Core, keine Git-SHAs. `ledgerSha`/`budgetSha` sind Git-Blob-SHAs. Der Checkpoint enthält keine Finanzdaten, Zugangsdaten oder Dateipfade.
