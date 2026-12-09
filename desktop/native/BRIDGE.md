# Native Bridge v1

Die gebündelte Seite ruft `await window.cashCountNative.request(operation, payload)` auf. Erfolge liefern JSON; Fehler verwerfen ein `Error` mit `code` und `message`. Die Bridge ist nur im Hauptframe des lokalen Listener-Origin verfügbar und prüft pro Nachricht eine Prozess-Nonce und eine UUID. Antworten gehen als strukturierte Argumente über `WKWebView.callAsyncJavaScript`, ohne Nutzdaten als JavaScript-Code auszuwerten.

| Operation | Payload | Ergebnis |
| --- | --- | --- |
| `loadState` | `null` | Desktop-Root oder `null` bei leerem Speicher |
| `saveState` | `{data: DesktopRoot}` | `{saved:true}` nach atomarem Schreiben |
| `replaceState` | `{data: DesktopRoot}` | `{saved:true}` nach atomarer Import-Sicherung und dauerhaftem Ersatz |
| `importBackup` | `null` | geprüftes kanonisches Desktop-Root aus CashCount v2 oder Desktop v1; Dateiwahl schreibt nichts |
| `exportBackup` | `{data: DesktopRoot}` | `{exported:true}` nach Datei-Dialog und Schreiben |
| `loadAccountConfig` | `null` | `{additionalAccounts:[]}` bei frischem Speicher oder gespeicherte Config |
| `saveAccountConfig` | `{config:{additionalAccounts:[{id,name,startBalanceCents}]}}` | `{saved:true}` |
| `loadSyncState` | `null` | Checkpoint ohne `repo` oder `null` bei fehlendem/fremdem Repository |
| `saveSyncState` | `{state:{ledgerSha,budgetSha,ledgerHash,budgetHash,budgetRevision,pendingBudget?}}` | `{saved:true}`; `pendingBudget` ist optional boolesch |
| `github` | `{action:'configure',repo,token}`, `{action:'getConfig'}`, `{action:'read',file}`, `{action:'write',file,content,expectedSha}` | Transport-Ergebnis; Token nie im Ergebnis |

`loadSyncState` und `saveSyncState` benötigen in der laufenden Sitzung ein zuvor erfolgreiches `github.configure`. Der Host bindet beim Speichern den konfigurierten Repository-Namen an den Checkpoint. Eine fehlende oder fremde Bindung liefert **keine Freigabe zum Überschreiben**; die Shell muss Remote und lokale Daten erneut prüfen und eine nötige Entscheidung ausdrücklich einholen. Ein leerer Checkpoint ist `null`, nicht ein Objekt mit leeren Feldern. SHA- und Hash-Felder eines vorhandenen Checkpoints sind jeweils `null` oder nichtleere Strings, `budgetRevision` ist ein nichtnegativer sicherer Integer. Der persistierte private Root der Metadaten ist `{repo,ledgerSha,budgetSha,ledgerHash,budgetHash,budgetRevision,pendingBudget?}`. `pendingBudget:true` wird nach einem nur teilweise erfolgreichen Zwei-Dateien-Sync gespeichert und nach Erfolg weggelassen; `budgetHash` bleibt ein echter Hash. Der Host speichert den privaten Checkpoint, der Core entscheidet über Retry und Konflikt. Die Datei gehört nie in den Finanzexport.

Die privaten Dateien liegen ausschließlich unter `~/Library/Application Support/de.sws.cashcount.budget/`: `desktop-state.json`, `before-import.json`, `account-config.json`, `sync-state.json`. Zusatzkonten sind freiwillige Desktop-Konfigurationen. Jeder Eintrag hat genau ID, Name und sicheren ganzzahligen Cent-Startwert; bestehende Ledger-Konten werden beim Speichern der Config nicht verändert. Die JavaScript-Seite gleicht sie später über `reconcileAdditionalAccounts` ab. Neue Dateien werden atomar und mit Modus `0600` geschrieben, das eigene Datenverzeichnis hat `0700`. Symlink- oder fremde Datenroots werden abgewiesen. Ein Backup-Import validiert vor Rückgabe Struktur, Centwerte und Geheimfeldnamen; der JavaScript-Core normalisiert anschließend den vollständigen Root. Die UI übernimmt bestätigte Importe mit `replaceState({data})`: Der neue Root wird vor jedem Schreibzugriff validiert, der bisherige Root bytegleich in `before-import.json` gesichert und erst dann ersetzt. Ein Sicherungsfehler lässt den bisherigen Root unangetastet. `saveState` ist gewöhnliches Speichern ohne Import-Sicherung. Die Dateiauswahl `importBackup` schreibt nichts. Bei mobilen v2-Backups werden nur fehlende `accountId`-Felder historischer Buchungen und Regeln in der importierten Kopie aus einem gültigen Standardkonto ergänzt.

GitHub verwendet nur `cashcount-data.json` als unverändertes mobiles Ledger-v2-JSON und `cashcount-budget-desktop.json` als separate Budgetdatei. `read` liefert `{missing:true}` oder `{sha,content}`, `write` liefert `{sha}`. Der Transport prüft das Repository, Dateinamen und SHA und antwortet asynchron. Fehlercodes wie `GITHUB_CONFIG`, `GITHUB_AUTH`, `GITHUB_CONFLICT` und `GITHUB_NETWORK` bleiben strukturiert; Zugangsdaten werden nicht gespiegelt.

Ein abgebrochener Datei-Dialog liefert `USER_CANCELLED`. Das Host-Fenster und der HTTP-Listener enden beim normalen Fensterschluss oder einem beendeten WebKit-Prozess. GUI- und persönlicher Repository-Abgleich sind gesonderte Abnahme-Gates.
