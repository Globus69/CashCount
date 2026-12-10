# CashCount · Projektaufgaben

**Stand: 09.12.2026 · Ziel: native macOS-App.** Mobile App später; privater iPhone-Sync ist bereits Teil der Desktop-Abnahme. Maßgeblich sind [12-ENTSCHEIDUNG](docs/budget-planung-2026-12-09/12-ENTSCHEIDUNG.md), [Desktop-Vertrag](desktop/CONTRACT.md), [UI-Vertrag](desktop/UI-CONTRACT.md) und [Sync-Vertrag](desktop/SYNC.md). Die Entscheidungsvorlage empfahl ursprünglich nur Paket A; Stefan hat inzwischen **alle elf Funktionen** sowie **F12–F16** (Ausgaben-Zuordnung, Kontokalibrierung, Startmaske, gemeinsame Kategorien und iOS-Ortslernen) beauftragt. `[x]` unten bedeutet belegte **Modul- und UI-Implementierung**, keine Gesamtfreigabe.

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

## Ausbaustufe technisch abgeschlossen; persönliche Abnahme offen

- [x] **F12 Ausgaben & Zuordnung** · Einzelbuchungsansicht mit Fokus Ausgaben und optionalem Einnahmen-/Alle-Filter; Desktop-Zuordnung je Buchung in `annotations[]` für Kostenart (Fix/Variabel/Einmalig), Bereich (Privat/Beruflich), Geschäft, Ort, freie Tags und Desktop-Notiz; Anzeige von Umschlag-, Plan- und Erstattungsbezug; Multifilter und Gruppierung mit Brutto/Erstattung/Netto; Inline-Einzelzuordnung mit Vorschlägen; Auswertungen für Top-Geschäfte, Top-Orte und Kostenart; GitHub-Sync ausschließlich über `cashcount-budget-desktop.json` bei unverändertem mobilem Ledger `cashcount-data.json`.

## Ergänzungen vom 09.12.2026

- [x] **F13 Kontokalibrierung** · Konto und tatsächlichen Kontostand zu Beginn eines Stichtags in Einstellungen prüfen und bestätigen; historische Buchungen bleiben erhalten.
- [x] **F14 Startseite Erfassen** · Neue Buchungen für Ausgaben/Einnahmen/Transfers, Konten/Kategorien, Datum/Notiz und optionale Zuordnung; Kategorieanlage über normale Eingabe.
- [x] **F15 Mac-/iOS-Kategorien** · Gemeinsame IDs/Records über Ledger v2; v2-Import/Neustart ohne abweichende CONFIG-Neuanlage, atomarer Import, bewusste Konfliktwahl mit echtem Abbruch.
- [x] **F16 iOS-Ortslernen** · Position nach Freigabe mit Ausgabe speichern, bei erneutem Besuch letzte Kategorie/Konto/Typ/Ort/Notiz vorschlagen. Betrag leer, Datum heute. Notiz rot mit Prüfhinweis bis zur Bearbeitung. Manuelle Eingabe bei fehlender Position.

## Verteilungsmatrix (Welle 2 abgeschlossen am 10.12.2026)

- [x] **F17 Verteilungsmatrix** (im Auftrag als „F13“ bezeichnet; die Nummer F13 ist oben durch die Kontokalibrierung belegt, daher hier F17 — Nummerierung von Stefan zu bestätigen) · **Ziel:** den verfügbaren Monatsbetrag (`budget.months[].limitCents`) auf Bereiche, Rücklagen sowie dauernde und wiederkehrende Ausgaben verteilen, mit grafischer Übersicht. **Sichten:** Verteilung (Bereiche, gestapelter Balken, nicht Verplantes), Monats-Matrix (Bereich × Monat, Plan/Ist) und Prioritäts-Matrix (Kostenart × Muss/Soll/Kann). Reine Planung: keine Buchung, kein Kontostand, kein Eingriff in das mobile Ledger.
  - [x] **Welle 1, committed in `a47e479`** (Berichte unter `desktop/build/chef-round/matrix-*/`): Datenmodell `budget.areas[]`/`budget.allocations[]` samt Validierung in `core/model.mjs` und Vertrag ([CONTRACT](desktop/CONTRACT.md)); Rechenlogik `core/distribution.mjs` (Verteilung, Prioritäts-Matrix, Monatsraster, Vorschläge, Anteile in Basispunkten); native Validierung in `native/Storage.swift` (Store und Sync-Journal); Sync-Verträglichkeit in `core/sync.mjs` (Budgetdatei `cashcount-budget-desktop.json`, Ledger unberührt); vier SVG-Diagramme in `ui/charts.mjs` mit `ui/charts-distribution.css`. Eigene Tests der Teilbereiche laut Berichten grün: Modell 13, Rechenlogik 15, Diagramme 17, Sync 14 Node-Tests; native Headless-Lauf 475 PASS (davon 142 Matrix).
  - [x] **Welle 2, abgeschlossen am 10.12.2026:** Bearbeitungsfunktionen `core/distribution-edit.mjs` (Betrag zur Verfügung, Bereiche, Posten, Vorschläge, Übernahme aus dem Vormonat) und Jahresmodul `core/distribution-year.mjs`; der Screen `ui/distribution-ui.mjs` mit vier Reitern (**Verteilung**, **Monats-Matrix**, **Prioritäts-Matrix**, **Jahr**), Navigationseintrag „Verteilung“ direkt nach „Budget“, eigenes Stylesheet `ui/distribution.css` (Token `--cc-*`, hell und dunkel), Einbindung von `ui/distribution-months.mjs` und Bereichs-Farben je Art (`chartColorForKind` in `ui/charts.mjs`). Der Budget-Screen weist ein Gesamtlimit unter der Summe der im Screen „Verteilung“ geplanten Posten ab und verweist auf diesen Screen. Die UX-Befunde B-01–B-07 aus `desktop/build/chef-round/matrix-ux/review.md` sind geschlossen: kein erzeugtes `<style>` und kein Inline-`style` (CSP-konform), Fokusring und Rahmen kontraststark, genau eine `h1` je Seite, Screenreader-Texte vom sichtbaren Text getrennt, Sprunglink zum Hauptbereich.
  - [x] **Prüfung (10.12.2026):** `cd desktop && npm test` **491/491** grün (dreimal hintereinander wiederholt), `zsh native/test-headless.sh` **484 Assertions** grün, `sh scripts/verify-release.sh` → `STATUS=PASS` mit allen neun Checks auf Exit 0; Mac-Build, Quellpaket (146 Quellen) und Freeze `20261210-matrix-v2` erstellt. Zusätzlich wurde die **native Mac-App gestartet** und der Screen „Verteilung“ mit allen vier Reitern (Verteilung, Monats-Matrix, Prioritäts-Matrix, Jahr) in WebKit geprüft, mit und ohne Daten. Dabei fiel ein echter Fehler auf: die Kennzahlenbeschriftung verkettete ein DOM-Element mit Text und zeigte „[object HTMLSpanElement]“; das Statuszeichen ist jetzt dekorativ per CSS-Maske, der Beschriftungstext bleibt reiner Textknoten, damit Screenreader den Namen der Kennzahl vorlesen. Der Fehler ist durch einen Regressionstest abgesichert. Die native Matrix-Validierung ist an den JS-Kern angeglichen: `null` bei Bezugsfeldern/Priorität/Kostenart heißt „nicht gesetzt“.
  - **Nicht geprüft / Vorbehalt:** kein App-Start und keine GUI-Prüfung (WebKit/Safari, VoiceOver, Zoom 200 %, Hochkontrast); alle Prüfungen mit synthetischen Daten, ohne echte Profile, Zugangsdaten, Koordinaten oder Finanzdaten. Die persönlichen Gates PERS-01 bis DEPLOY-01 und die Veröffentlichung bleiben offen (kein Push ausgeführt).
  - **Von Stefan zu bestätigen:** die Nummerierung „F17“ (siehe oben). Verhalten beim Entfernen des Monatslimits: der Kern verweigert das Entfernen, solange im Monat Posten verplant sind (`REFERENCE`), statt sie zu kürzen oder zu löschen — keine stillschweigende Datenänderung.

## Automatisch geprüft, noch keine Gesamtfreigabe

- [x] **QS-01 Fachfunktionen** · 118 synthetische Node-Tests für Modell, Budget, Ziele, Planung, Prognose, Umschläge, Erstattungen, Konten und Finanzintegration bestanden (09.12.2026; Befehl und Grenze im [Fortschritt](desktop/release/PROJEKT-FORTSCHRITT.md)).
- [x] **QS-02 Persistenz/Sync-Core** · 55 synthetische Node-Tests für Backup, mobile-v2-Importe, getrennte Dateien, Konflikte, Teil-Upload und Settings-UI bestanden (09.12.2026).
- [x] **QS-05 F05/F10-Integration und UI** · 35 gezielte Core-/Integrations-/Finanztests und 46 UI-Tests bestanden (09.12.2026; Befehle und Grenze im [Fortschritt](desktop/release/PROJEKT-FORTSCHRITT.md)).
- [x] **QS-03 Gesamtsuite** · `cd desktop && npm test` vollständig grün (**491/491**, Exit 0, 10.12.2026; davor 302/302 am 09.12.2026).
- [x] **QS-04 Native Headless-Prüfung** · Host, Bridge, Speicher, `JournalStorage` (**55/55 PASS**, im regulären Native-Lauf enthalten) und GitHub-Transport mit temporären synthetischen Daten vollständig grün (`desktop/build/verify/final-20261210-matrix-v2/report.json`: `STATUS=PASS`, Node **491/491**, Native **484** Assertions + alle drei Abschlussmarker, mobile Quellen: 10 unverändert + 8 beauftragte Änderungen/Ergänzungen per Hashmanifest).

## Volle End-to-End-Abnahme noch offen

- [x] **BUILD-01** · Regulärer Headless-App-Build (`desktop/scripts/build-mac.sh`), deterministisches Quellpaket mit Hashmanifest und unveränderlicher Freeze (`desktop/build/releases/20261209-complete`) auf dem verifizierten Stand erzeugt und geprüft.
- [ ] **SYNC-01** · Desktop-Root getrennt speichern; mobiles `cashcount-data.json` bleibt Ledger-v2, Budget ausschließlich `cashcount-budget-desktop.json`. Echte Zwei-Geräte-Freigabe bleibt persönlich.
- [ ] **SYNC-02** · Konflikt, Abbruch, Repository-Wechsel und `partial`-Retry über Neustart in der fertigen App prüfen; kein Teilabschluss als Erfolg.
- [ ] **PERS-01** · Stefan prüft App-Fenster, Importvorschau, Abbruch, Export und Neustart anhand [Selbsttest](desktop/SELBSTTEST.md).
- [ ] **PERS-02** · Stefan prüft mit eigenen Sicherungen Mac/iPhone-Sync, beide Dateien und Konfliktentscheidung; Zugangsdaten bleiben außerhalb von Tests und Bericht.
- [ ] **PERS-03** · Echte iPhone-Standortfreigabe, Ablehnung, erneuter Besuch, letzter Kategorie-/Notizvorschlag mit leerem Betrag prüfen.
- [ ] **DEPLOY-01** · iOS-Update auf der bestehenden Hosting-Adresse veröffentlichen; noch kein Push/Live-Deploy.
- [ ] **FREIGABE-01** · F01–F16 fachlich und im Gesamtfluss abnehmen; technische und persönliche Gates dokumentieren.

**Schutzgrenze:** Der spätere ausdrückliche Nutzerauftrag erweitert die frühere reine Desktop-Grenze um acht exakt per [Hashmanifest](desktop/release/mobile-sources.json) gebundene iOS-Quellenänderungen/-ergänzungen. Ledger-v2-Root, Konten- und Kategorie-IDs bleiben kompatibel; Workflows und Live-Deployment bleiben unberührt. Keine echten Profile, Keychain-, Token-, Standort- oder Finanzdaten in Prüfungen. Anfangsbestände bestehender Konten werden ausschließlich durch die bewusste Stichtagskalibrierung geändert.

**Plan-/zuletzt zuständige Rollen, kein Laufzeitstatus:** CashCount-Terminals 1–6: T1 Modell/Vertrag, T2 Budgets, T3 Ziele, T4 Prognose, T5 Umschläge, T6 Erstattungen/Einstellungen. Terminal 7–9 gehören zu einem anderen Projekt. Separate App-Arbeitsstränge T7 Persistenz/Sync, T8 Mac-Host und T9 Haupt-UI/Integration bezeichnen hier keine Terminalbelegung und keine erledigte Freigabe. Die expliziten Fxx-IDs bleiben eindeutig und stehen gemäß Terminal-Zentrale-Vertrag am Anfang jedes Planpunkts; Prozentwerte werden nicht aus Laufzeiten abgeleitet.
