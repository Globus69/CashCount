# CashCount Budget für macOS – Releaseprüfung

**Stand: 09.12.2026.** Diese Liste ist ein Abnahmeplan, kein Freigabenachweis. Quellautoren und Host-Integration arbeiten noch. Ein Quellen-ZIP aus dieser Phase ist ein Zwischenstand.

## Umfang und Schutzgrenzen

- [ ] Im Release-Scope liegen `desktop/index.html`, `desktop/package.json`, `desktop/config.mjs` (nur leere Zusatzkonten-Vorlage), `desktop/core/*.mjs`, `desktop/ui/*.mjs`, `desktop/ui/*.css`, `desktop/native/*.swift`, `desktop/native/Tests/*.swift`, `desktop/native/*.sh`, `desktop/scripts/*.sh`, `desktop/tests/*.mjs`, `desktop/tests/integration/*.mjs`, `desktop/tests/acceptance/*.mjs`, `desktop/*.md`, `desktop/native/*.md`, `desktop/review/*.md`, `desktop/release/*.md`, `desktop/assets/CashCountBudget.icns` sowie **nur** `src/icons/icon-512.png` als lesbare Iconquelle. Die Paketierung nimmt ausschließlich die konkret erlaubten Dateien auf.
- [ ] Kein `src/**`-Code, mobiles Schema, Cachebump, Workflow oder Live-Deployment wurde verändert. Das mobile Ledger-v2-JSON bleibt unverändert; die Budgetdatei ist separat. Desktop-Daten, Konto-Config und repositorygebundener Sync-Checkpoint bleiben im getrennten privaten Desktop-Root.
- [ ] Keine Profile, Keychain, Finanzdaten, Token, `.env`, App-Support-Dateien, Builds, Caches, `node_modules` oder `.git` sind im ZIP oder Hashmanifest. Zusatzkonten haben nur freiwillig später vergebene ID, Name und Cent-Startwert; bestehende Konten bleiben unverändert.

## Technische Abnahme nach Abschluss aller Quellautoren

- [ ] `cd desktop && npm test`: alle Modell-, UI-, Integrations- und Finanz-/Sync-Akzeptanzprüfungen grün. Jeden Fehler korrigieren und den vollständigen Lauf wiederholen.
- [ ] `desktop/native/test-headless.sh`: Swift-Host, Bridge, Speicherrechte, Config, Checkpoint, Privacy und GitHub-Transport nur mit synthetischem temporärem Root geprüft. Falls lokale Socket-Bindung in der Sandbox gesperrt ist, Prüfung in einer erlaubten Headless-Umgebung wiederholen; keinen GUI-Start als Ersatz werten.
- [ ] `desktop/scripts/build-mac.sh` erst nach Freigabe der T8-Host-Integration ausführen; regulären Build ohne `--compile-stub` erzeugen. `.mjs`-Imports, `index.html`-Ressourcen und Swift-Dateien einschließlich `GitHubTransport.swift` im Bundle prüfen. App-Signatur, ZIP und Build-Hashliste prüfen. Kein paralleler Mac-Build während T8 arbeitet.
- [ ] `desktop/scripts/package-source.sh` nach Quell-Freeze ausführen. Den JSON-Hashbericht gegen ZIP und jede enthaltene Quelldatei prüfen; zusätzlich Ausschlussliste und Dateipfade des ZIP ansehen. ZIP enthält Buildskript, Swift-Quellen, Tests, relative `.mjs`-Module und Iconquelle für einen erneuten Build. Derselbe Quellenstand ergibt bytegleiches ZIP; der UTC-Dateiname dient nur der Ablage.
- [ ] `desktop/review/FINANCIAL-ACCEPTANCE.md`, `SECURITY-DATA-REVIEW.md` und `SYNC-COMPATIBILITY.md` mit dem finalen Teststand abgleichen. Cent-Integer, lokale Kalendertage, unveränderte Ledger-Buchungen und Konflikt-/Teilabschlussregeln erneut bestätigen.

## Persönliche Freigabegrenzen

- [ ] Stefan startet die fertige App und prüft Fenster, bewussten v2-/Desktop-Import, Vorschau, Abbruch, Export und Neustart anhand von [SELBSTTEST.md](../SELBSTTEST.md). Dieser Schritt ist nicht durch Headless-Tests ersetzt.
- [ ] Erst mit eigenen Sicherungen und eigener Eingabe von Repository/Token: Sync-Status, Konfliktabbruch, bewusste Richtung, erneuter Status nach Teilabschluss und Vergleich beider Dateien auf Mac und iPhone persönlich prüfen. Token und echte Daten gehören in keinen Testbericht und kein Quellpaket.
- [ ] Freigabe erst nach grünen technischen Prüfungen, geprüftem Quellpaket und dokumentiertem persönlichem Teststand entscheiden. Offene Punkte ausdrücklich stehen lassen.
