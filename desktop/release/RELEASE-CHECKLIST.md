# CashCount Budget für macOS – Releaseprüfung

**Stand: 09.12.2026.** Alle technischen Gates sind auf dem aktuellen Stand abgeschlossen (`Node 227/227`, Native-Suite + Journal-Tests grün, `verify-release.sh` `PASS`, regulärer Mac-Build, Quellpaket und unveränderlicher Release-Freeze). Die persönliche GUI- und Zwei-Geräte-Abnahme durch Stefan (`PERS01`/`PERS02`) bleibt offen.

## Belegte technische Gates

- [x] Mobile Quellen unverändert: **17/17** Dateien unter `src/` bytegleich mit Baseline-Commit `16cdb720bee34ecfd027d1ad892580ab38087472`. Das Ledger-v2-Format und die separate Desktop-Budgetdatei sind vertraglich getrennt.
- [x] Node-Gesamtsuite: `npm --prefix desktop test`, Exit 0, **227/227** (inkl. Integrations-, Acceptance-, Sync-Recovery- und Settings-UI-Tests).
- [x] Vollständige Native-Suite (`desktop/native/test-headless.sh`): Compile Exit 0, Test Exit 0, einschließlich `LocalHTTPServer` und `GitHubTransport`-Mocks; zusätzlich `desktop/native/Tests/JournalStorage/main.swift` Exit 0 (**38 PASS**).
- [x] `desktop/scripts/verify-release.sh` im Vollmodus: `status: PASS`, `mode: full`, alle neun Checks Exit 0, stabile Quellhashes und mobile Baseline.
- [x] Regulärer App-Build (`desktop/scripts/build-mac.sh` ohne `--compile-stub`), deterministisches Quellpaket (`desktop/scripts/package-source.sh`) und unveränderlicher Release-Freeze (`desktop/scripts/freeze-release.sh`) auf demselben eingefrorenen Quellstand durchgeführt.
- [x] Finanz-, Sicherheits- und Sync-Reviews abgeglichen.

## Persönliche Gates

- [ ] **PERS01:** Stefan startet die fertige App und prüft Fenster, bewussten v2-/Desktop-Import, Vorschau, Abbruch, Export und Neustart nach [SELBSTTEST](../SELBSTTEST.md).
- [ ] **PERS02:** Stefan prüft mit eigenen Sicherungen und eigener Eingabe von Repository/Token Sync-Status, Konfliktabbruch, bewusste Richtung, Teilabschluss/Retry und beide Dateien auf Mac und iPhone. Keine Zugangsdaten in Berichte oder Pakete übernehmen.
- [ ] Finale Releaseentscheidung nach den persönlichen Gates dokumentieren.
