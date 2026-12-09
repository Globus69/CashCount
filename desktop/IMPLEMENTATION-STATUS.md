# CashCount Native-Desktop: Integrationsstand

Stand: 09.12.2026. Nur synthetische Desktop-Daten. `src/`, mobile Datenformate, Profile und Live-Deployment wurden nicht verändert.

## Shell

`index.html` lädt die lokale WebKit-Oberfläche mit Self-only-CSP. `ui/main.mjs` navigiert zu Budget, Zielen, Planung, Umschlägen, Erstattungen und Einstellungen. `ui/native-bridge.mjs` verlangt die native Bridge. Ein erster leerer Speicher führt zu Import oder privatem Sync und behauptet keinen Kassenbestand; es werden keine Bestandskonten erzeugt. Freiwillig konfigurierte Zusatzkonten werden beim Start idempotent abgeglichen. Die Shell normalisiert jeden vollständigen Root; gewöhnliche Änderungen nutzen `saveState`, bestätigte Importe `replaceState` mit nativer Vorsicherung. Sie veröffentlicht erst nach `{saved:true}`. Schreibfehler und veraltete Snapshots lassen den bisher sichtbaren Zustand bestehen. Screens abonnieren erfolgreiche Änderungen. Es gibt keinen Browser-Datenbank-Fallback.

Der Shell-Sync nutzt `core/sync.mjs` und die getrennten Ledger-v2-/Budgetdateien. Er zeigt Konflikte zur ausdrücklichen Auflösung, prüft vor Push erneut und wertet `partial` nicht als Erfolg. Der Core-Checkpoint wird über `loadSyncState`/`saveSyncState` getrennt vom Budget-Root und repositorygebunden gespeichert. Ein ausstehender Budget-Write bleibt als boolesches `pendingBudget` über Neustarts erhalten; `budgetHash` ist kein Marker. Token werden nicht in den Desktop-Root geschrieben. Der native Host leitet GitHub-Aufrufe an den separaten Transport weiter.

## Prüfstand

`cd desktop && npm test` führt Root-, Integrations- und Acceptance-Tests aus: **227 bestanden, 0 fehlgeschlagen** (227 insgesamt).

Die Shell- und Recovery-Integrationstests, die sechs Screen-Journeys sowie `settings-ui.test.mjs` bestehen vollständig. Dazu kommen die `JournalStorage`-Swift-Tests (38 PASS) sowie die vollständige native Headless-Suite (`desktop/native/test-headless.sh` inklusive `LocalHTTPServer` und `GitHubTransport`) und der reguläre macOS-App-Build (`desktop/scripts/build-mac.sh`). Persönliche GUI- und Zwei-Geräte-Prüfungen (`PERS-01`, `PERS-02`) stehen aus.
