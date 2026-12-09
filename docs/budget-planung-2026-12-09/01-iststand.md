# Budgetplanung: Iststand und Erweiterungspunkte

Stand: 09.12.2026. Grundlage: lesende Prüfung von `AGENTS.md` im übergeordneten Arbeitsbereich, `README.md`, `CLAUDE.md`, `ITERATION.md`, `docs/KONZEPT.md` und der unten verlinkten PWA-Quellen. Dies ist eine Bestandsaufnahme, keine Umsetzung oder Entscheidung über den Funktionsumfang. Es wurden keine echten Finanzdaten, Sync-Repositories, Browserprofile oder Zugangsdaten gelesen.

## Bestandsmatrix

| Bereich | Status | Nachweis im Code | Bedeutung und Grenze für Budgets |
| --- | --- | --- | --- |
| Konten und Salden | Vorhanden | [`config.js` Kontenliste](../../src/js/config.js#L23), [`db.js` `ensureSeed`](../../src/js/db.js#L130), [`app.js` `accountBalance`/`totalBalance`](../../src/js/app.js#L99) | Vier konfigurierte Konten mit Anfangsbestand, Buchungen und Transfers. Saldo ist ein durchlaufender Istbestand, kein Budget. `totalBalance` summiert aktive Konten. |
| Neues Konto per `config.js` | Vorhanden, mit Sync-Grenze | [`config.js` `accounts.list`](../../src/js/config.js#L27), [`db.js` `ensureSeed`](../../src/js/db.js#L136), [`app.js` `init`](../../src/js/app.js#L1201) | Ja: Ein weiterer Eintrag `{ name: "…", startEuro: 0.00 }` in `accounts.list` wird beim nächsten App-Start ergänzt. Der Abgleich erfolgt über den **Namen**. Vorhandene Konten bleiben bei unverändertem Namen unangetastet; bestehende Anfangsbestände werden durch den Config-Wert nicht überschrieben. `accounts.default` setzt den Standard nur bei neuem/ungültigem `defaultAccountId`. Keine Kontoänderung ist Teil dieses Auftrags. |
| Buchungen, Kategorien, Transfers | Vorhanden | [`db.js` Stores/Methoden](../../src/js/db.js#L14), [`app.js` `saveCapture`](../../src/js/app.js#L742), [`app.js` `saveTransfer`](../../src/js/app.js#L775), [`app.js` `txAccountId`](../../src/js/app.js#L108) | Ausgaben/Einnahmen sind je Konto und Blatt-Kategorie zugeordnet. Transfers sind getrennte Datensätze und dürfen im Budgetverbrauch nicht als Ausgabe zählen. Altbuchungen ohne `accountId` werden dem aktuellen Default-Konto zugerechnet. |
| Wiederkehrende Buchungen | Teilweise für Planung nutzbar | [`db.js` `recurring`](../../src/js/db.js#L83), [`app.js` `generateDueRecurring`](../../src/js/app.js#L183), [`app.js` `saveRecur`](../../src/js/app.js#L1002) | Regeln kennen Betrag, Typ, Kategorie, Konto, Intervall und Zeitraum. Fällige Regeln erzeugen echte Buchungen; Regeln sind keine Budgetgrenzen oder frei änderbaren Planwerte. |
| Monatsstatistik | Teilweise für Budgetvergleich nutzbar | [`app.js` `renderStatistics`](../../src/js/app.js#L424), [`renderTrend`](../../src/js/app.js#L503), [`renderTopCats`](../../src/js/app.js#L527), [`index.html` Statistikansicht](../../src/index.html#L87) | Monatliche Einnahmen, Ausgaben, Saldo, Kategorieverteilung, Tagesbalken und Sechsmonatstrend existieren. Aggregation läuft über **alle** Konten; kein Budget-Soll, Restbetrag, Kontofilter oder Plan/Ist-Vergleich. Kategorien werden teils auf Blatt-, teils auf Elternebene summiert. |
| Dreimonatsprognose | Teilweise für Planung nutzbar | [`app.js` `computeForecast`/`renderForecast`](../../src/js/app.js#L554), [`index.html` Prognoseplatz](../../src/index.html#L65) | Prognostiziert den Gesamtbestand ab aktuellem Istsaldo nur aus aktiven wiederkehrenden Regeln. Keine frei geplanten Einzelposten, Budgetlimits, Kontoprognose oder Berücksichtigung weiterer erwarteter Zahlungen. |
| Backup und CSV | Vorhanden für Ist-Daten, Budget-Erweiterung erforderlich | [`db.js` `exportAll`/`importAll`](../../src/js/db.js#L236), [`exporter.js` `toCSV`/`exportBackup`](../../src/js/exporter.js#L10), [`app.js` Export/Import](../../src/js/app.js#L1047) | JSON enthält Settings, Konten, Kategorien, Buchungen, Transfers und Regeln; Import ersetzt die Stores und seeded danach aus Config. Budgetdaten sind derzeit nicht enthalten. CSV enthält Buchungen mit Konto, aber weder Transfers noch Budgetwerte. |
| Geräte-Sync | Vorhanden für bisheriges Datenmodell, Budget-Erweiterung erforderlich | [`sync.js` `push`/`pullImport`/`syncNow`](../../src/js/sync.js#L71), [`sync.js` `markDirty`](../../src/js/sync.js#L126), [`app.js` `init`](../../src/js/app.js#L1201) | Sync überträgt den kompletten `DB.exportAll()`-Stand als eine JSON-Datei und importiert ihn vollständig. SHA-Abgleich und Konfliktdialog; keine datensatzweise Zusammenführung. Neue Budgetdaten müssten in Export/Import und `markDirty`-Pfad einbezogen werden. |
| Eigenständige Budgetverwaltung | Neu erforderlich | [`db.js` Store-Liste](../../src/js/db.js#L14), [`config.js` Struktur](../../src/js/config.js#L13), [`index.html` Ansichten](../../src/index.html#L87), Suche nach `budget`/`Budget` in `src/js` und `src/index.html` | Es gibt keinen Budget-Store, keine Budgetdefinition und keine Budgetansicht. Ein Istsaldo oder eine Prognose ist keine Budgetobergrenze. |

## Kritische Abhängigkeiten und Grenzen

1. **Bestehende Konten erhalten.** Budgetdaten sollten bestehende Konto-IDs nur referenzieren und Kontorecords, Startsalden und Buchungen nicht umschreiben. Ob Limits pro Konto, kontoübergreifend oder beides gelten, ist eine spätere Produktentscheidung. Die vier vorhandenen Konten bleiben unverändert.
2. **Begriffe und Aggregation festlegen.** Ein Budget braucht mindestens Zeitraum, Betrag in Cent, Geltungsbereich (Kategorie/Elternkategorie und optional Konto) sowie Regeln für archivierte Kategorien, Umbuchungen und Einnahmen. Für Elternkategorien darf eine Buchung nur einmal gezählt werden. Bestehende Monatsstatistik und Prognose enthalten keine solche Semantik.
3. **Datenmodell und Migration.** Für persistente Budgetpläne wäre eine IndexedDB-Schemaerweiterung nötig (`DB_VERSION` aktuell 2). `exportAll`/`importAll` müssen alte Backups ohne Budgetdaten weiter akzeptieren und neue vollständig sichern. Eine Budget-ID darf nicht von einem Kontonamen abhängen.
4. **Sync und Config-Seeding.** Neue Konten werden beim App-Start vor `Sync.syncNow` lokal angelegt. `ensureSeed` markiert diese Ergänzung selbst nicht mit `Sync.markDirty`; ohne weitere Datenänderung wird sie daher nicht zwingend hochgeladen. Auf zwei Geräten erzeugt derselbe neue Config-Kontoname zunächst verschiedene UUIDs; ein vollständiger Sync-Import kann einen lokalen Stand ersetzen und danach fehlende Config-Konten per Namen ergänzen. Für künftige kontobezogene Budget-Referenzen braucht es eine geprüfte Start-/Sync-Reihenfolge und stabile Referenzierung. Das ist eine aus dem Code abgeleitete Integrationsgrenze, kein beobachteter Produkttest.
5. **Konflikte und Rücksicherung.** Der bestehende Sync ersetzt bei Pull den gesamten lokalen Bestand; beim gleichzeitigen Ändern entscheidet ein Dialog über den ganzen Stand. Budgetpläne würden ohne gesonderte Zusammenführung dieselbe Konfliktlogik erben. Backup-Import ersetzt ebenfalls den Gesamtbestand. Vor Umsetzung ist das gewünschte Konfliktverhalten für private Planung festzulegen.
6. **Offline-Auslieferung.** Wenn später neue UI-/JS-Dateien hinzukommen, müssen sie gemäß [`CLAUDE.md`](../../CLAUDE.md) im Service-Worker-Cache und in dessen Version berücksichtigt werden. Reine Analyse benötigt dies nicht.

## Naheliegende Funktionsbausteine zur späteren Auswahl

- Monatslimit je Kategorie oder Kategoriegruppe, optional je Konto; Restbetrag und Plan/Ist-Anzeige.
- Wiederkehrende Budgetvorlagen und Anpassung einzelner Monate, getrennt von tatsächlichen Buchungen.
- Planbare Einnahmen und Ausgaben für eine Liquiditätsvorschau, mit klarer Trennung von den bestehenden wiederkehrenden Istbuchungen.
- Hinweise bei frei wählbaren Schwellen; Umgang mit Übertrag in den Folgemonat als eigene Entscheidung.
- Budgetdaten in JSON-Backup und Geräte-Sync; optional erweiterter CSV-Export.

Diese Punkte sind **Vorschläge**, keine vorhandenen Funktionen und keine Freigabe zur Implementierung.

## Prüfung

- Statische Quellprüfung der oben genannten Funktionen und Stores sowie Abgleich mit `README.md`, `CLAUDE.md`, `ITERATION.md` und `docs/KONZEPT.md` abgeschlossen.
- Kein Build und kein App-/Browser-Test ausgeführt, weil ausschließlich Analyse beauftragt ist. Insbesondere das neue Konto wurde nicht in einer laufenden App erprobt.
- Vor Arbeitsbeginn zeigte `git status --short` bereits Änderungen an `src/js/money.js`, `src/service-worker.js` und die unversionierte Datei `docs/chef-bereitschaft-2026-12-03.md`; alle blieben unangetastet.
