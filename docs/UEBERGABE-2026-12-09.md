# Übergabepunkt · CashCount Budget (macOS)

**Stand:** 09.12.2026 · **Branch:** `master`

---

## 1. Zuletzt abgeschlossene Arbeiten (verifiziert & gebaut)

1. **Import-/Dateidialog- & Datenkompatibilitäts-Fixes**
   - [Host.swift](../desktop/native/Host.swift): `WKUIDelegate` (`runOpenPanelWith` für `<input type="file">`) sowie asynchrone Dialogbehandlung (`beginSheetModal`).
   - [Storage.swift](../desktop/native/Storage.swift): Legacy-`accountId` (`null` oder leer `""`) wird beim nativen Backup-Import sauber auf ein gültiges Standardkonto überführt.
   - [model.mjs](../desktop/core/model.mjs) & [CONTRACT.md](../desktop/CONTRACT.md): Historische Buchungen mit gelöschter `categoryId` oder `recurringId` bleiben als Provenienz gültig.
2. **Grafische Auswertungen & Statistiken**
   - [analytics.mjs](../desktop/core/analytics.mjs): Reine Cent-Logik (`monthSeries`, `summarizeStatistics`, `computePlanningAids`).
   - [charts.mjs](../desktop/ui/charts.mjs) & [styles.css](../desktop/ui/styles.css): CSP-konforme reine SVG-Diagramme (`buildDonutChart`, `buildTrendBarChart`, `buildDailyBarChart`, `buildForecastLineChart`).
   - [analytics-ui.mjs](../desktop/ui/analytics-ui.mjs) & [main.mjs](../desktop/ui/main.mjs): Eigener Screen **„Auswertungen“** mit Monatsnavigation, 5 Kennzahl-Karten, 4 SVG-Diagrammen, Detailtabelle, Kontoständen und Planungshilfe-Zusammenfassung.
3. **Planungshilfen in Budgets & Vorschau**
   - [budgets-ui.mjs](../desktop/ui/budgets-ui.mjs): Abschnitt „Planungshilfe: Richtwerte aus bisherigen Monaten“ inkl. Button zum Befüllen der Monatsplan-Felder ohne automatisches Speichern.
   - [planning-ui.mjs](../desktop/ui/planning-ui.mjs): Eingebettetes 30-/90-Tage-Liquiditätsdiagramm und Panel für wiederkehrende Fixkosten & Puffer-Check.
4. **`? Hilfe`-Buttons in den Einstellungen**
   - [settings-ui.mjs](../desktop/ui/settings-ui.mjs): 8 aufklappbare `? Hilfe`-Toggles (`aria-expanded`, `aria-controls`, `aria-label`) an jeder Einstellungsoption ohne Einfluss auf Entwürfe oder Sync-Zustand.

### Verifizierter Prüfstand (vor Commit dieses Übergabepunkts)
- **Node-Testsuite (`npm --prefix desktop test`):** **234/234 PASS**, Exit 0 ([analytics.test.mjs](../desktop/tests/analytics.test.mjs), [budgets-ui.test.mjs](../desktop/tests/budgets-ui.test.mjs), [settings-ui.test.mjs](../desktop/tests/settings-ui.test.mjs), [all-screens.test.mjs](../desktop/tests/acceptance/all-screens.test.mjs), [model.test.mjs](../desktop/tests/model.test.mjs)).
- **Release-Verifizierung (`desktop/scripts/verify-release.sh`):** `STATUS=PASS` (`FAILED_CHECKS=0`, Report `desktop/build/verify/run.Uiom766R/report.json`), Native **197** Assertions (`HOST_COMPLETE=True`, `GITHUB_COMPLETE=True`), mobile `src/`-Baseline **17/17** unverändert.
- **`JournalStorage`-Tests:** **38/38 PASS**.
- **App-Build & Freeze:** [build-mac.sh](../desktop/scripts/build-mac.sh) (`desktop/build/CashCount Budget.app`), Quellpaket `desktop/build/CashCount-Budget-v1-source-20261209T110944Z.zip` (95 Quellen), Freeze `desktop/build/releases/20261209T110944Z-37d15dd5ad68`.

---

## 2. Verbindliche Produkt- und Architekturentscheidungen

- **Sync-Strategie:** Kein Apple Developer Account / kein iCloud-Sync. Das Projekt bleibt dauerhaft bei der **privaten GitHub-Sync-Lösung** (`cashcount-data.json` für mobiles Ledger v2, `cashcount-budget-desktop.json` für Desktop-Budgets).
- **Schutzgrenze `src/**`:** Die 17 Dateien unter `src/` bleiben byte-identisch zur Baseline (`16cdb72`).
- **Sicherheit:** Keine Finanzdaten, Kontosalden oder Tokens in Tests, Commits oder Dokumentationen ablegen.

---

## 3. Geplantes nächstes Arbeitspaket (noch nicht implementiert)

### Ziel: Darstellung von Ausgaben mit Zuordnung von Art, Ort, Geschäft und allen relevanten Parametern
- **Iststand-Befund:** Im Desktop existiert bisher noch keine Einzelbuchungs-Ansicht (`ledger.transactions`). Im mobilen Ledger v2 besitzt eine Buchung `id`, `date`, `amountCents`, `type`, `categoryId`, `accountId`, `note`, `recurringId`, `createdAt` — strukturierte Felder für `Ort`, `Geschäft/Händler` oder eine erweiterte `Art` gibt es noch nicht.
- **Empfohlener Umsetzungsansatz:**
  1. **Desktop-seitige Zuordnung je `transactionId`** im Desktop-Budget-Datensatz (Erweiterung von `CONTRACT.md`, `desktop/core/model.mjs`, `desktop/core/sync.mjs` und `Storage.swift`), sodass diese Zuordnungen per **GitHub-Sync** abgeglichen werden und das mobile `cashcount-data.json` unverändert bleibt.
  2. **Neuer Desktop-Screen „Ausgaben“** (neben „Auswertungen“): Multifilter (Zeitraum, Suche, Art/Kategorie, Ort, Geschäft, Konto, Umschlag, „Unklassifiziert“), Gruppierung nach Geschäft/Ort/Kategorie/Konto mit Brutto-/Erstattungs-/Nettosummen und Anzeige aller Parameter (Umschlag-, Plan- und Erstattungsbezug).
  3. **Schnelle Zuordnung & Sammelzuordnung:** Inline-Editor mit `<datalist>`-/Chip-Vorschlägen und optionaler Übernahme auf ähnliche Buchungen; Integration von Top-Geschäften/-Orten in `analytics.mjs` / `analytics-ui.mjs`.
- **Vor Codierstart noch beim Nutzer klären:**
  1. Was soll unter **„Art“** zusätzlich zur Kategorie abgebildet werden (z. B. *Fix / Variabel / Einmalig*, *Privat / Beruflich*, *Steuerrelevant* oder freie Tags)?
  2. Fokus nur auf **Ausgaben** oder auch **Einnahmen**?
  3. Soll eine **Sammelzuordnung** (mehrere ähnliche Buchungen auf einmal) direkt in die erste Ausbaustufe?

---

## 4. Weiterhin offene persönliche Abnahme-Gates

Siehe [AUFGABEN.md](../AUFGABEN.md):
- `SYNC-01`, `SYNC-02`
- `PERS-01` (GUI-Selbsttest in der App gemäß [SELBSTTEST.md](../desktop/SELBSTTEST.md))
- `PERS-02` (Zwei-Geräte-Sync Mac ↔ iPhone über GitHub)
- `FREIGABE-01`

---

## 5. Schneller Wiedereinstieg

```sh
git status -sb
npm --prefix desktop test
sh desktop/scripts/verify-release.sh
```

Bei lokal laufender App im DevDashboard vor dem Testen neuer Builds einmal mit `Cmd + Q` beenden und neu über das DevDashboard starten.
