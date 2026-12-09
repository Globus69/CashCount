# CashCount · Projektaufgaben

**Stand: 09.12.2026 · Ziel: native macOS-App.** Mobile App später; privater iPhone-Sync ist bereits Teil der Desktop-Abnahme. Maßgeblich sind [12-ENTSCHEIDUNG](docs/budget-planung-2026-12-09/12-ENTSCHEIDUNG.md), [Desktop-Vertrag](desktop/CONTRACT.md), [UI-Vertrag](desktop/UI-CONTRACT.md) und [Sync-Vertrag](desktop/SYNC.md). Die Entscheidungsvorlage empfahl ursprünglich nur Paket A; Stefan hat inzwischen **alle elf Funktionen** beauftragt. `[x]` unten bedeutet belegte **Modul- und UI-Implementierung**, keine Gesamtfreigabe.

## Bereits implementiert: Modul und Oberfläche

- [x] **F01 Gesamtmonatslimit** · Sichere Centwerte; Ausgaben aller Konten im gebuchten Monat.
- [x] **F02 Kategorielimits** · Ausgabe-Blätter begrenzen; unbudgetierte Ausgaben bleiben im Gesamt-Ist.
- [x] **F03 Soll/Ist/Rest** · Fehlendes und Null-Limit, negative Reste und Rückdatierung unterscheidbar.
- [x] **F04 Monatsvorlagen/Historie** · Kopie nur bewusst; frühere Monatspläne lesbar.
- [x] **F06 Planposten/Fälligkeitskalender** · Plan getrennt vom Ist; expliziter Buchungsabgleich.
- [x] **F07 Prognose 30/90 Tage** · Ist-Startsaldo, offene Termine, Konten und Transfers.
- [x] **F08 Budgetübertrag** · Aus, nur positiver Rest oder vorzeichenbehaftet bewusst wählbar.
- [x] **F09 Was-wäre-wenn** · Betrag/Termin nur in der Vorschau geändert.
- [x] **F11 Erstattungszuordnung** · Explizite Teilbeträge; getrennt beschriftetes Netto im Erstattungsmonat.

## In Arbeit: Integrationsnachweis fehlt

- [ ] **F05 Jahreskosten/Rücklagen/Ziele** · Zielmodul und Ziel-UI sind synthetisch geprüft; die laufende Ziel- und Zweckintegrationsarbeit ist noch abzunehmen. Monatsrate, Zweck und einmalige Ist-Zahlung müssen zusammen nur einmal zählen.
- [ ] **F10 Gedecktes Umschlagbudget** · Umschlagmodul und UI sind synthetisch geprüft; die laufende Deckungsintegration ist noch abzunehmen. Zuweisung darf Istmittel nicht übersteigen; Defizit und Zweckreserven müssen sichtbar bleiben.

## Automatisch geprüft, noch keine Gesamtfreigabe

- [x] **QS-01 Fachfunktionen** · 118 synthetische Node-Tests für Modell, Budget, Ziele, Planung, Prognose, Umschläge, Erstattungen, Konten und Finanzintegration bestanden (09.12.2026; Befehl und Grenze im [Fortschritt](desktop/release/PROJEKT-FORTSCHRITT.md)).
- [x] **QS-02 Persistenz/Sync-Core** · 55 synthetische Node-Tests für Backup, mobile-v2-Importe, getrennte Dateien, Konflikte, Teil-Upload und Settings-UI bestanden (09.12.2026).
- [ ] **QS-03 Gesamtsuite** · Nach Abschluss aller Quellautoren `cd desktop && npm test` vollständig grün; Fehler beheben und erneut ausführen.
- [ ] **QS-04 Native Headless-Prüfung** · Host, Bridge, Speicher und GitHub-Transport mit temporären synthetischen Daten vollständig grün.

## Volle End-to-End-Abnahme noch offen

- [ ] **BUILD-01** · Regulärer Headless-App-Build nach T8-Freigabe; Bundle-Ressourcen, Signatur und Quellpaket nach [Release-Checkliste](desktop/release/RELEASE-CHECKLIST.md) prüfen.
- [ ] **SYNC-01** · Desktop-Root getrennt speichern; mobiles `cashcount-data.json` bleibt Ledger-v2, Budget ausschließlich `cashcount-budget-desktop.json`. Echte Zwei-Geräte-Freigabe bleibt persönlich.
- [ ] **SYNC-02** · Konflikt, Abbruch, Repository-Wechsel und `partial`-Retry über Neustart in der fertigen App prüfen; kein Teilabschluss als Erfolg.
- [ ] **PERS-01** · Stefan prüft App-Fenster, Importvorschau, Abbruch, Export und Neustart anhand [Selbsttest](desktop/SELBSTTEST.md).
- [ ] **PERS-02** · Stefan prüft mit eigenen Sicherungen Mac/iPhone-Sync, beide Dateien und Konfliktentscheidung; Zugangsdaten bleiben außerhalb von Tests und Bericht.
- [ ] **FREIGABE-01** · F01–F11 fachlich und im Gesamtfluss abnehmen; technische und persönliche Gates dokumentieren.

**Schutzgrenze:** `src/**`, mobile Formate, Cache, Workflows und Live-Deployment bleiben unangetastet. Bestehende Konten und Ledger-Referenzen bleiben erhalten. Nur freiwillige zusätzliche Desktop-Konfigurationskonten mit späterer ID, Name und Cent-Startwert; kein automatisch erzeugter Bestand. Keine echten Profile, Keychain-, Token- oder Finanzdaten für Prüfungen.

**Kurze Zuordnung (Metadaten, kein Laufzeitstatus):** CashCount T1 Native · T2 QA-Helfer · T3 Settings · T4 Budgets/Goals/Envelopes · T5 DOM-Abnahme · T6 Fortschrittsdoku. Älteres T9 Shell läuft nur aus; keine neuen Jobs dort. Die separaten App-Aufträge T7 Persistenz/Sync, T8 Mac-Host und T9 Haupt-UI/Integration sind hier keine erledigten Freigaben. Keine Prozentwerte aus Agentenlaufzeiten abgeleitet.
