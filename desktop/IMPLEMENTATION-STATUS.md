# CashCount Native-Desktop: Integrationsstand

Stand: 09.12.2026. Nur synthetische Desktop-Daten. `src/`, mobile Datenformate, Profile und Live-Deployment wurden nicht verändert.

## Shell

`index.html` lädt die lokale WebKit-Oberfläche mit Self-only-CSP. `ui/main.mjs` navigiert zu Budget, Zielen, Planung, Umschlägen, Erstattungen und Einstellungen. `ui/native-bridge.mjs` verlangt die native Bridge. Ein erster leerer Speicher führt zu Import oder privatem Sync und behauptet keinen Kassenbestand; es werden keine Bestandskonten erzeugt. Freiwillig konfigurierte Zusatzkonten werden beim Start idempotent abgeglichen. Die Shell normalisiert jeden vollständigen Root; gewöhnliche Änderungen nutzen `saveState`, bestätigte Importe `replaceState` mit nativer Vorsicherung. Sie veröffentlicht erst nach `{saved:true}`. Schreibfehler und veraltete Snapshots lassen den bisher sichtbaren Zustand bestehen. Screens abonnieren erfolgreiche Änderungen. Es gibt keinen Browser-Datenbank-Fallback.

Der Shell-Sync nutzt `core/sync.mjs` und die getrennten Ledger-v2-/Budgetdateien. Er zeigt Konflikte zur ausdrücklichen Auflösung, prüft vor Push erneut und wertet `partial` nicht als Erfolg. Der Core-Checkpoint wird über `loadSyncState`/`saveSyncState` getrennt vom Budget-Root und repositorygebunden gespeichert. Ein ausstehender Budget-Write bleibt als boolesches `pendingBudget` über Neustarts erhalten; `budgetHash` ist kein Marker. Token werden nicht in den Desktop-Root geschrieben. Der native Host leitet GitHub-Aufrufe an den separaten Transport weiter.

## Prüfstand

`cd desktop && npm test` führt Root-, Integrations- und Acceptance-Tests aus. Letzter vollständiger Lauf: **185 bestanden, 3 fehlgeschlagen** (188 insgesamt).

Die Shell-Integrationstests bestehen (23/23): Bridge-Pflicht, lokales Datum, leerer Start, tiefe Kopie, atomarer Schreibfehler-Rollback, Schutz vor veraltetem Snapshot, Import über `replaceState` mit unverändertem Speicherzustand bei Sicherungsfehler, idempotenter Startabgleich freiwilliger Konten, erster Remote-Pull mit getrenntem Checkpoint, boolescher Teil-Upload und sicherer Retry nach simuliertem Neustart ohne erneuten Ledger-Write. `npm test` findet jetzt auch die Acceptance-Suite; aktueller Lauf: 188 Tests, 185 bestanden, 3 fehlgeschlagen. Zwei Acceptance-UI-Fälle simulieren nur `saveState` und müssen an den vertraglichen Import über `replaceState` angepasst werden (fremde Testdatei). Der native Checkpoint-Test meldet `Ungültiger Sync-Checkpoint` aus dem Swift-Host (T8/T7). Dieser Auftrag hat keinen App-Build und keine GUI-Prüfung ausgeführt.
