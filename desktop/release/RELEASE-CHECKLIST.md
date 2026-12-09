# CashCount Budget für macOS – Releaseprüfung

**Stand: 09.12.2026, 10:57 EET.** Alle Runtime-Autoren sind fertig. **Node grün; vollständige Native-Suite durch Socket-EPERM blockiert; App-Build offen. Keine Releasefreigabe.** Häkchen gelten nur für einzeln belegte Gates.

## Belegte Einzelgates

- [x] Mobile Quellen unverändert: letzter Vollverifikationsbericht meldet 17/17 bytegleich mit Baseline-Commit `16cdb720bee34ecfd027d1ad892580ab38087472`; aktueller lesender `git diff --name-only -- src` leer. Das Ledger-v2-Format und die separate Desktop-Budgetdatei sind vertraglich getrennt.
- [x] Node-Gesamtsuite nach QS-03-Fix: `npm --prefix desktop test`, Exit 0, **222/222**; gezielter Sechs-Screen-Test 2/2, Exit 0. Beleg: `desktop/build/chef-round/all-screens-fix/review.md`. Der ältere 221/222-Bericht ist kein letzter Node-Stand.
- [x] Gezieltes Native-Journal: Compile Exit 0, Test Exit 0, **25/25 PASS**, vor/nach unveränderte Hashes für `Storage.swift`, `BridgeValidation.swift` und `JournalStorage/main.swift` in `desktop/build/chef-round/final-verify/journal-25/summary.json`. Das ist kein Full-Native-PASS.
- [x] Finanz-, Sicherheits- und Sync-Reviews auf den aktuellen belegten Stand abgeglichen; F05/F06 sowie B1/B2/B3 einschließlich Kandidaten-/Hashbindung, strengem Journal-Clear und Intentfix als synthetisch korrigiert dokumentiert.

## Offene technische Gates

- [ ] `desktop/native/test-headless.sh` vollständig erfolgreich, einschließlich Host/Bridge/Socket und GitHub-Transport; derzeit `POSIX EPERM` beim lokalen Listener, Exit **133**, keine vollständigen Abschlussmarker. In einer zulässigen Headless-Umgebung mit Loopback-Bind wiederholen.
- [ ] `desktop/scripts/verify-release.sh` nach Quellfreeze mit `status: PASS`, `mode: full`, neun Checks Exit 0, stabilen Quellhashes und mobiler Baseline. Der vorhandene `run.0jIjGr5Y`-Bericht ist `FAIL`; sein Node-Fehler wurde später korrigiert, sein Native-Blocker nicht.
- [ ] Regulären `desktop/scripts/build-mac.sh` ohne `--compile-stub` **erst nach** grünem Voll-Gate ausführen; App-Bundle, `.mjs`-Imports, HTML-Ressourcen, Swift-Inputs, Signatur, ZIP und Build-Hashliste prüfen.
- [ ] `desktop/scripts/package-source.sh` **nach diesem Dokumentationsabschluss** erneut ausführen und Allowlist, Ausschlüsse, ZIP-Inhalt, Manifest-SHA-256 je Datei und reproduzierbare ZIP-Bytes gegen den dann eingefrorenen Stand prüfen. Das Archiv `20261209T085013Z` ist wegen QS-03-Fix und Dokumentänderungen Altstand. Kein finaler ZIP-Hash ist gesetzt.
- [ ] Kombiniertes Build-/Quellpaket-Gate: aktueller App-Build und aktuelles Quellenpaket müssen gemeinsam auf denselben freigegebenen Quellstand bezogen und privat prüfbar sein. Der isolierte ältere Paketnachweis genügt dafür nicht.
- [ ] `desktop/scripts/freeze-release.sh --report <grüner Vollbericht>` mit geprüftem App-ZIP und `SHA256-MANIFEST.json`; Freigabepfad und tatsächlich nutzbare private Vorschau prüfen.

## Persönliche Gates

- [ ] **PERS01:** Stefan startet die fertige App und prüft Fenster, bewussten v2-/Desktop-Import, Vorschau, Abbruch, Export und Neustart nach [SELBSTTEST](../SELBSTTEST.md).
- [ ] **PERS02:** Stefan prüft mit eigenen Sicherungen und eigener Eingabe von Repository/Token Sync-Status, Konfliktabbruch, bewusste Richtung, Teilabschluss/Retry und beide Dateien auf Mac und iPhone. Keine Zugangsdaten in Berichte oder Pakete übernehmen.
- [ ] Releaseentscheidung erst nach allen technischen und persönlichen Gates dokumentieren.
