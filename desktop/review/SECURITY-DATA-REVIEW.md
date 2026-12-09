# Security- und Datengrenzen-Review: CashCount Budget für macOS

> Historischer Reviewstand. Aktuelle technische Abnahme einschließlich F12, korrigierter Befunde und Prüfzahlen: [Projektfortschritt](../release/PROJEKT-FORTSCHRITT.md) und [F12-Abnahme](F12-ABNAHME.md). Frühere Testzahlen und Socket-Sperren unten gelten für die jeweils damaligen Läufe. Persönliche Freigabe bleibt offen.

**Stand: 09.12.2026, 10:57 EET.** Aktueller technischer Dokumentationsstand auf Basis der synthetischen Reports in `desktop/build/chef-round/`. Kein App-Start, Live-API-Zugriff, Profil, Token oder echte Finanzdaten. Die fünf ursprünglichen Befunde dieses Reviews sind historische Befunde; ihr aktueller Status steht hier.

## Geschlossene Befunde und Belege

| Früherer Befund | Aktueller Stand |
| --- | --- |
| Leerer Desktop überschreibt vorhandenes Remote-Ledger | Core weist den bestätigten Push mit `invalid/SYNC_EMPTY_LEDGER` **vor jedem Write** zurück. Sechs Sync-Kompatibilitätstests grün; zuletzt Node-Gesamtsuite 222/222. |
| Partieller Zwei-Dateien-Sync sperrt Retry | Core prüft SHAs, Revision und kombinierte Daten vor Budget-only-CAS. B1 speichert v1-Checkpoints pro Repository, B2 bindet die UI-Entscheidung an die angezeigte Remote-SHA, B3 journalisiert Intent und bestätigte Writes. Synthetische Recovery-Integration nach Intentfix **62/62, Exit 0**; Native-Checkpoint-Rundlauf **1/1, Exit 0**. |
| Repository-Privatsphäre nur bei Konfiguration geprüft | `GitHubTransport.swift` prüft `private === true` frisch vor **jedem** Ledger- und Budget-PUT; Public/Fehler/Redirect verhindern den Write. Gemockte Transportprüfung laut `desktop/build/chef-round/native/summary.json`: Compile Exit 0, Test Exit 0, **106 Assertions** mit Abschlussmarker. |
| Einstellungsimport ohne Vorher-Sicherung | Bestätigter Ersatz nutzt Validierung und atomare `before-import.json`-Sicherung im privaten Desktop-Root. Der statische Re-Review `desktop/build/chef-round/security/review.md` und synthetische UI-/Persistenzprüfungen belegen den Pfad. Persönlicher Host-Import bleibt PERS01. |
| Veraltete Persistenz-Fixture | Korrigierter synthetischer Testbestand; jüngster Node-Gesamtlauf **222/222, Exit 0**. |

Der spätere Native-Journal-Review fand drei weitere Integritätslücken. Sie sind im aktuellen Quellstand korrigiert: tief geprüfter Budgetkandidat mit kanonischem SHA-256, Bridge-Grenzen vor `beginSyncJournal` und `confirmSyncJournal`, `clearSyncJournal(null)` nur nach passendem dauerhaftem Final-Checkpoint. `desktop/build/chef-round/final-verify/journal-25/summary.json` belegt Swift-Compile Exit 0 und **25/25 PASS**, Test Exit 0, bei identischen Quellhashes vor/nach: `Storage.swift` `d429fcd8b89fe480c16023a2a6e2d6876a595d4257047776241db38716b5ab79`, `BridgeValidation.swift` `3bd6ed391de2cef6ce6b68797d1225253da784a20074ce8309699c649298ede0`, `JournalStorage/main.swift` `3f5bab8ef23a01b785d27598e7626b93e5bb22db0aad40ec9e144bab017d4031`. Diese drei Hashes stimmen mit dem lesend geprüften aktuellen Stand überein. Der nachfolgende UI-Intentfix bindet vor Budget-Retry den lokalen Ledger- und Budgethash sowie den tatsächlich serialisierten Kandidaten; der gezielte Recovery-Lauf meldet **62/62, Exit 0** (`journal-intent-fix/review.md`).

## Datengrenzen und verbleibende Freigabegrenzen

Desktop-Root, Checkpoint und Journal sind getrennt und privat gespeichert; Root-/Backup-Validierung weist Secret-Felder ab. Das mobile Ledger-v2-JSON bleibt in `cashcount-data.json`, das Desktop-Budget in `cashcount-budget-desktop.json`. Der letzte vollständige Verifikationslauf belegte die mobile Baseline **17/17** bytegleich mit Commit `16cdb720bee34ecfd027d1ad892580ab38087472`; im aktuellen Dokumentationsstand ist `git diff --name-only -- src` leer. Das Quellenpaket `20261209T085013Z` ist nach Acceptancefix und Dokumentänderungen Altstand; neues Paket und Hashprüfung sind offen.

**Node grün, Native blockiert, App-Build offen:** Der alte Vollbericht `desktop/build/verify/run.0jIjGr5Y/report.json` ist `FAIL`; sein Node-Fehler (221/222) wurde durch den QS-03-Fix behoben (`npm --prefix desktop test`: **222/222, Exit 0**). Der Native-Volltest stoppt am lokalen Socket mit `POSIX EPERM`, **Exit 133**, ohne vollständige Abschlussmarker. Gezielte Journal- und Transportprüfungen ersetzen den Full-Native-PASS nicht. Ein neuer `verify-release.sh`-Voll-PASS, regulärer App-Build, finales Quellpaket sowie PERS01/PERS02 sind offen. **Keine Releasefreigabe.**

Eine externe Sichtbarkeitsänderung des Repositories zwischen Metadaten-GET und PUT ist mit zwei getrennten GitHub-Anfragen nicht atomar auszuschließen; auch Produktion-Redirects und Zwei-Geräte-Verhalten wurden ohne Live-Test nicht empirisch freigegeben. Diese Grenze ist keine offene Quellkorrektur für die geforderte Prüfung vor jedem Write.
