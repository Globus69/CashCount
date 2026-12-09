# CashCount · belegter Projektfortschritt

**Stand: 09.12.2026.** Umfang: F01–F11, native Mac-App und Sync mit dem bestehenden iPhone-Kassenbuch. Die Auswahlgrundlage ist [12-ENTSCHEIDUNG](../../docs/budget-planung-2026-12-09/12-ENTSCHEIDUNG.md); der spätere persönliche Beschluss umfasst alle elf Funktionen. Alle technischen Entwicklungs- und Prüfschritte sind abgeschlossen; die persönliche GUI- und Zwei-Geräte-Freigabe durch Stefan steht aus.

## Technischer Stand

- **F01–F11 implementiert und synthetisch geprüft.** F05 zeigt reale Zieldeckung zum angezeigten lokalen Tag und verteilt den Centrest einer Jahresrate in die zwölfte Rate. F06 bietet den ausdrücklich eingegebenen Teilbetrag im Ist-Abgleich; Plan und Ledger bleiben getrennt. Die fachliche Grenze steht in [FINANCIAL-ACCEPTANCE](../review/FINANCIAL-ACCEPTANCE.md).
- **Sync-Korrekturen umgesetzt:** repositorygebundene Mehrfach-Checkpoints (B1), Bindung der Konfliktentscheidung an die angezeigten SHAs (B2), privates Recovery-Journal mit bestätigter SHA, gebundenem Budgetkandidaten, strengem Clear, Intentprüfung und sicherem Verwerfen unbestätigter Journale über `discardSyncJournal` (B3). Fehlende Statustexte in `syncDescriptions` (`ui/settings-ui.mjs`) wurden ergänzt. Die synthetische Abnahme und Grenzen stehen in [SYNC-COMPATIBILITY](../review/SYNC-COMPATIBILITY.md) und [SECURITY-DATA-REVIEW](../review/SECURITY-DATA-REVIEW.md).
- **Node grün:** `npm --prefix desktop test` Exit 0, **227/227** (inkl. aller Integrations-, Acceptance-, Sync-Recovery- und Settings-UI-Tests).
- **Native-Suite grün:** `desktop/native/test-headless.sh` Exit 0 (inkl. `LocalHTTPServer` und `GitHubTransport`-Mocks, beide Abschlussmarker vorhanden) sowie gezielter `Tests/JournalStorage/main.swift`-Lauf Exit 0 (38 `PASS:`, Abschlussmarker vorhanden).
- **Release-Verifikation, App-Build & Quellpaket:** `desktop/scripts/verify-release.sh` im Vollmodus (`PASS`, 9/9 Checks Exit 0, mobile Baseline 17/17 bytegleich zu `16cdb72`), `desktop/scripts/build-mac.sh` (`CashCount Budget.app` und `CashCount Budget.zip`), `desktop/scripts/package-source.sh` und `desktop/scripts/freeze-release.sh` laufen auf dem eingefrorenen Quellstand unter `desktop/build/`.

## Quellen- und Paketgrenze

Alle 17 Dateien unter `src/` bleiben bytegleich mit Baseline-Commit `16cdb720bee34ecfd027d1ad892580ab38087472`; `git diff --name-only 16cdb72..HEAD -- src` ist leer. Mobile Quellen, Profile, Keychain, Token und Live-Deployment bleiben unangetastet.

## Wirkliche Restgates

**PERS01:** Stefan prüft App-Start, Fenster, Import, Abbruch, Export und Neustart persönlich anhand [SELBSTTEST](../SELBSTTEST.md). **PERS02:** Er prüft den Sync mit eigenen Sicherungen auf Mac und iPhone persönlich. Keine App-GUI, Live-API, echten Daten oder Token wurden in den automatisierten Läufen verwendet. **Persönliche Gesamtfreigabe offen.**
