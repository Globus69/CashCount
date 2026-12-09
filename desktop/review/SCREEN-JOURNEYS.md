# Headless Screen Journeys

## Ausgangssnapshot, 09.12.2026

Vor Beginn der neuen Abnahme: `desktop/` ist im Git-Status untracked; keine fremden Dateien werden verändert. UI-Prüfsummen (SHA-1): `main a10a7453`, `budgets e2e4495b`, `goals b89ec337`, `planning 55c8c43b`, `envelopes bb6f948a`, `refunds 869bb6fb`, `settings cb72de36`. Die sechs Module existieren; T9/Main-UI und T8/Mac-Host sind parallel in Bearbeitung.

Die Abnahme benutzt ausschließlich künstliche Konten, Kategorien und Buchungen, einen minimalen Test-DOM und eine gemockte Native-Bridge. Sie öffnet keine GUI und liest keine privaten Daten. Testdatei: `desktop/tests/acceptance/all-screens.test.mjs`.

## Bedienkette und Grenzen

Die Prüfung startet mit leerem Desktop-Root, importiert ein bewusst gewähltes Ledger-v2-Backup und bedient alle sechs Bereiche über die Shell-Navigation. Danach prüft sie Monats- und Kategorielimit, Ziel mit virtueller Zuweisung, Planposten und Ist-Abgleich, 30/90-Tage-Prognose mit Szenario-Rücksetzung, gedeckten Umschlag und explizite Erstattung. Sie vergleicht Ledger und IDs nach allen Planaktionen mit dem importierten Original. Ein gesonderter Pfad prüft fehlgeschlagenes Speichern, ungültige Formulare und Backup-Export/Reload.

Die Native-Bridge ist ein Mock. Damit sind echte macOS-Dateidialoge, Authentifizierung, GitHub-Transport und WebKit-Verhalten außerhalb dieser Prüfung; dafür sind Host- und Core-Tests zuständig.

## Prüfergebnis

- `node --test desktop/tests/acceptance/all-screens.test.mjs`: 2/2 bestanden. Die Bedienkette erreicht alle sechs Screens und bestätigt die exakt erwarteten Prognosewerte 677,50 € vor und 690,00 € nach dem Ist-Abgleich; 30 und 90 Tage sind bedient. Der Zielbetrag von 50,00 € ist eine virtuelle Zuweisung und verändert den Ledger nicht.
- `npm test --prefix desktop`: 132/132 bestanden.
- `node --test desktop/tests/acceptance/*.test.mjs`: 15/16 bestanden. Der einzige verbleibende rote Fall gehört zu `desktop/tests/acceptance/sync-compatibility.test.mjs:78` (T7). Reproduktion: Testdatei direkt mit `node --test desktop/tests/acceptance/sync-compatibility.test.mjs` starten; `empty first Mac start explicitly pulls existing mobile v2` erwartet bei `c.push(empty, inspection.checkpoint, { confirmed: true })` den Status `synced`, erhält `invalid`. Der aktuelle Sync-Core weist das Veröffentlichen eines leeren Roots ab. T7/CHEF sollte Vertrag und Testerwartung abgleichen; ich habe weder Test noch Core in fremder Zuständigkeit geändert.
