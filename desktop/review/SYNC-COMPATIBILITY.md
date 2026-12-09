# Unabhängige Sync-Kompatibilitätsabnahme

**Stand: 09.12.2026, 10:57 EET.** Synthetische Ledger-, Budget-, Journal- und Checkpoint-Daten; Fake-Transport und isolierter privater NativeStore. Kein Token, Live-Repository, App-GUI oder Zwei-Geräte-Lauf. **Core/UI/gezielter Native-Pfad grün; gesamte Native-Suite blockiert; keine Releasefreigabe.**

## Geschlossene Integrationsbefunde

- **Leerer Erstsync:** Ein vorhandenes mobiles Ledger-v2 wird nicht durch einen leeren Desktop-Push ersetzt (`invalid/SYNC_EMPTY_LEDGER`, kein Write). Erst Pull übernimmt Konten, IDs, Referenzen und Buchungen. `desktop/tests/acceptance/sync-compatibility.test.mjs`: **6/6, Exit 0** im gezielten Bericht.
- **B1 Mehrfach-Checkpoint:** Native `sync-state.json` enthält `{version:1,repos:{...}}`; Save für B erhält A samt `pendingBudget:true`. Legacy-Einzelcheckpoint wird beim nächsten Save migriert. Native-Checkpoint-Acceptance **1/1, Exit 0**; fokussierte Swift-Storage-Fixture **58/58 Assertions** (`checkpoint-fix/review.md`).
- **B2 Konfliktentscheidung:** Die UI behält die SHAs der angezeigten Remote-Fassung bis zum Push; fremde Änderung führt zu Konflikt ohne Write. Die späteren Recovery-Integrationen prüfen diesen Pfad (`journal-intent-fix/review.md`: **62/62, Exit 0**).
- **B3 Teilabschluss/Neustart:** Privates repositorygebundenes Journal speichert Basis-Checkpoint, lokalen Ledgerhash und kanonischen Budgetkandidaten mit Hash vor dem Remote-Write. Nur bestätigte GitHub-SHAs gelten als eigene; unbestätigte oder fremde SHAs blockieren automatischen Retry. Der Intentfix vergleicht vor Budget-only-CAS den aktuellen Kandidaten mit dem Journal; strenges Native-Clear verlangt einen passenden dauerhaft gespeicherten Final-Checkpoint. Gezielt: Core/UI/Recovery **62/62, Exit 0**; Swift-Journal **25/25 PASS**, Compile und Test jeweils Exit 0. Belege: `journal-intent-fix/review.md` und `final-verify/journal-25/summary.json`.

Die Journalprüfung ist an die vor/nach stabilen aktuellen SHA-256 gebunden: `Storage.swift` `d429fcd8b89fe480c16023a2a6e2d6876a595d4257047776241db38716b5ab79`, `BridgeValidation.swift` `3bd6ed391de2cef6ce6b68797d1225253da784a20074ce8309699c649298ede0`, `JournalStorage/main.swift` `3f5bab8ef23a01b785d27598e7626b93e5bb22db0aad40ec9e144bab017d4031`. Lesende Hashprüfung bei diesem Dokumentationsstand stimmt überein. Budget und mobiles Ledger bleiben getrennte JSON-Dateien; der Fake-Transport erzwingt `expectedSha` und prüft Konflikt/Teilabschluss ohne Live-GitHub. Sichere Cent-Integer, lokale Kalendertage und Ledger-Referenzen bleiben erhalten.

## Aktueller Gesamtstand und offene Gates

Nach dem QS-03-Acceptancefix ist `npm --prefix desktop test` **222/222, Exit 0**; der gezielte Sechs-Screen-Test **2/2, Exit 0** (`all-screens-fix/review.md`). Der ältere `verify-release.sh`-Bericht `run.0jIjGr5Y` mit 221/222 ist Altstand. Die vollständige Native-Suite endet weiterhin beim lokalen Socket-Bind mit `POSIX EPERM`, **Exit 133**, ohne Abschlussmarker. Der 25/25-Journaltest und der gemockte GitHub-Transporttest sind Teilnachweise, kein Full-Native-PASS. Deshalb fehlen ein neuer vollständiger `verify-release.sh`-PASS, der reguläre App-Build und die persönliche Zwei-Geräte-Prüfung PERS02; PERS01 (GUI/Import/Export) ist ebenfalls offen.

Das Quellarchiv `20261209T085013Z` wurde vor dem Acceptancefix und diesen Dokumenten erstellt. Ein neuer Paketlauf samt aktuellem Hash gehört nach dem Dokumentationsabschluss. **Keine Releasefreigabe; kein Sync mit echten Daten freigegeben.**
