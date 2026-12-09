# CashCount · Projektaufgaben

**Stand: 09.12.2026 · Ziel: native macOS-App.** Mobile App später; privater iPhone-Sync ist bereits Teil der Desktop-Abnahme. Maßgeblich sind [12-ENTSCHEIDUNG](docs/budget-planung-2026-12-09/12-ENTSCHEIDUNG.md), [Desktop-Vertrag](desktop/CONTRACT.md), [UI-Vertrag](desktop/UI-CONTRACT.md) und [Sync-Vertrag](desktop/SYNC.md). Die Entscheidungsvorlage empfahl ursprünglich nur Paket A; Stefan hat inzwischen **alle elf Funktionen** beauftragt, ergänzt um die neue Ausbaustufe **F12 Ausgaben & Zuordnung** (noch `[ ]` solange die Gesamtabnahme läuft). `[x]` unten bedeutet belegte **Modul- und UI-Implementierung**, keine Gesamtfreigabe.

## Bereits implementiert: Modul und Oberfläche

- [x] **F01 Gesamtmonatslimit** · Sichere Centwerte; Ausgaben aller Konten im gebuchten Monat.
- [x] **F02 Kategorielimits** · Ausgabe-Blätter begrenzen; unbudgetierte Ausgaben bleiben im Gesamt-Ist.
- [x] **F03 Soll/Ist/Rest** · Fehlendes und Null-Limit, negative Reste und Rückdatierung unterscheidbar.
- [x] **F04 Monatsvorlagen/Historie** · Kopie nur bewusst; frühere Monatspläne lesbar.
- [x] **F05 Jahreskosten/Rücklagen/Ziele** · Monatsrate und virtuelle Zuweisung bleiben Plan; Zweck, Fälligkeit und einmalige Ist-Zahlung zählen zusammen nur einmal. Nur ein ausdrücklich verknüpfter, gedeckter Umschlag wird als Finanzierung angezeigt.
- [x] **F06 Planposten/Fälligkeitskalender** · Plan getrennt vom Ist; expliziter Buchungsabgleich.
- [x] **F07 Prognose 30/90 Tage** · Ist-Startsaldo, offene Termine, Konten und Transfers.
- [x] **F08 Budgetübertrag** · Aus, nur positiver Rest oder vorzeichenbehaftet bewusst wählbar.
- [x] **F09 Was-wäre-wenn** · Betrag/Termin nur in der Vorschau geändert.
- [x] **F10 Gedecktes Umschlagbudget** · Zuweisung prüft den Istbestand ausgewählter Konten; Defizit und ungedeckter Betrag bleiben sichtbar. Ein optionaler Zielbezug verwendet dieselbe Deckung nur einmal.
- [x] **F11 Erstattungszuordnung** · Explizite Teilbeträge; getrennt beschriftetes Netto im Erstattungsmonat.

## Neue Ausbaustufe (in Umsetzung / Abnahme läuft)

- [ ] **F12 Ausgaben & Zuordnung** · Einzelbuchungsansicht mit Fokus Ausgaben und optionalem Einnahmen-/Alle-Filter; Desktop-Zuordnung je Buchung in `annotations[]` für Kostenart (Fix/Variabel/Einmalig), Bereich (Privat/Beruflich), Geschäft, Ort, freie Tags und Desktop-Notiz; Anzeige von Umschlag-, Plan- und Erstattungsbezug; Multifilter und Gruppierung mit Brutto/Erstattung/Netto; Inline-Einzelzuordnung mit Vorschlägen; Auswertungen für Top-Geschäfte, Top-Orte und Kostenart; GitHub-Sync ausschließlich über `cashcount-budget-desktop.json` bei unverändertem mobilem Ledger `cashcount-data.json`.

## Automatisch geprüft, noch keine Gesamtfreigabe

- [x] **QS-01 Fachfunktionen** · 118 synthetische Node-Tests für Modell, Budget, Ziele, Planung, Prognose, Umschläge, Erstattungen, Konten und Finanzintegration bestanden (09.12.2026; Befehl und Grenze im [Fortschritt](desktop/release/PROJEKT-FORTSCHRITT.md)).
- [x] **QS-02 Persistenz/Sync-Core** · 55 synthetische Node-Tests für Backup, mobile-v2-Importe, getrennte Dateien, Konflikte, Teil-Upload und Settings-UI bestanden (09.12.2026).
- [x] **QS-05 F05/F10-Integration und UI** · 35 gezielte Core-/Integrations-/Finanztests und 46 UI-Tests bestanden (09.12.2026; Befehle und Grenze im [Fortschritt](desktop/release/PROJEKT-FORTSCHRITT.md)).
- [x] **QS-03 Gesamtsuite** · `cd desktop && npm test` vollständig grün (**234/234**, Exit 0, 09.12.2026).
- [x] **QS-04 Native Headless-Prüfung** · Host, Bridge, Speicher, `JournalStorage` (**38/38 PASS**) und GitHub-Transport mit temporären synthetischen Daten vollständig grün (`desktop/build/verify/run.Uiom766R/report.json`: `STATUS=PASS`, Node **234/234**, Native **197** Assertions + beide Abschlussmarker, mobile Baseline **17/17**).

## Volle End-to-End-Abnahme noch offen

- [x] **BUILD-01** · Regulärer Headless-App-Build (`desktop/scripts/build-mac.sh`), deterministisches Quellpaket (`desktop/build/CashCount-Budget-v1-source-20261209T110944Z.zip`, 95 Quellen) und unveränderlicher Freeze (`desktop/build/releases/20261209T110944Z-37d15dd5ad68`) auf dem verifizierten Stand erzeugt und geprüft.
- [ ] **SYNC-01** · Desktop-Root getrennt speichern; mobiles `cashcount-data.json` bleibt Ledger-v2, Budget ausschließlich `cashcount-budget-desktop.json`. Echte Zwei-Geräte-Freigabe bleibt persönlich.
- [ ] **SYNC-02** · Konflikt, Abbruch, Repository-Wechsel und `partial`-Retry über Neustart in der fertigen App prüfen; kein Teilabschluss als Erfolg.
- [ ] **PERS-01** · Stefan prüft App-Fenster, Importvorschau, Abbruch, Export und Neustart anhand [Selbsttest](desktop/SELBSTTEST.md).
- [ ] **PERS-02** · Stefan prüft mit eigenen Sicherungen Mac/iPhone-Sync, beide Dateien und Konfliktentscheidung; Zugangsdaten bleiben außerhalb von Tests und Bericht.
- [ ] **FREIGABE-01** · F01–F11 fachlich und im Gesamtfluss abnehmen; technische und persönliche Gates dokumentieren.

**Schutzgrenze:** `src/**`, mobile Formate, Cache, Workflows und Live-Deployment bleiben unangetastet. Bestehende Konten und Ledger-Referenzen bleiben erhalten. Nur freiwillige zusätzliche Desktop-Konfigurationskonten mit späterer ID, Name und Cent-Startwert; kein automatisch erzeugter Bestand. Keine echten Profile, Keychain-, Token- oder Finanzdaten für Prüfungen.

**Plan-/zuletzt zuständige Rollen, kein Laufzeitstatus:** CashCount-Terminals 1–6: T1 Modell/Vertrag, T2 Budgets, T3 Ziele, T4 Prognose, T5 Umschläge, T6 Erstattungen/Einstellungen. Terminal 7–9 gehören zu einem anderen Projekt. Separate App-Arbeitsstränge T7 Persistenz/Sync, T8 Mac-Host und T9 Haupt-UI/Integration bezeichnen hier keine Terminalbelegung und keine erledigte Freigabe. Die expliziten Fxx-IDs bleiben eindeutig und stehen gemäß Terminal-Zentrale-Vertrag am Anfang jedes Planpunkts; Prozentwerte werden nicht aus Laufzeiten abgeleitet.
