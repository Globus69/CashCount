# CashCount · Releaseprüfung Mac und iOS

**10.12.2026 · F01–F17.** Technischer Abschluss mit vollständiger [Prüfevidenz](../build/verify/final-20261210-matrix/report.json); persönliche Freigabe und Live-Veröffentlichung offen.

## Technische Gates

- [x] F01–F12 integriert; Tag-Roundtrip und Auswertungen geprüft.
- [x] F13 Kontokalibrierung zum Tagesbeginn, Vorschau/Abbruch, atomarer Save und Neustart mit Zusatzkonten.
- [x] F14 „Erfassen“ als Startseite; Ausgaben, Einnahmen, Transfers und explizite Kategorieanlage.
- [x] F15 gemeinsamer v2-Kategoriebestand: iOS-Import und Neustart ohne CONFIG-Neuanlage, atomarer Import, Konfliktabbruch und Dirty-Erhalt.
- [x] F16 iOS-Ortslernen: aktuelle Position, letzter Kauf, Betrag leer, Datum heute, Notiz rot und frei änderbar; manuelle Eingabe bei fehlender Position.
- [x] F17 Verteilungsmatrix: Screen „Verteilung“ mit den Reitern Verteilung, Monats-Matrix, Prioritäts-Matrix und Jahr; reine Planung ohne Buchung; UX-Befunde B-01–B-07 geschlossen; native Matrix-Validierung an den JS-Kern angeglichen.
- [x] Node **491/491**, Native **484 Assertions**, keine ausgelassenen Tests; alle drei Native-Abschlussmarker.
- [x] Native Mac-App gestartet; Screen „Verteilung“ mit allen vier Reitern in WebKit geprüft (leer und mit Daten, Abzüge unter `build/screenshots/verteilung-2026-12-10/`). Dabei gefundener Fehler („[object HTMLSpanElement]“ in der Kennzahlenbeschriftung) behoben und durch einen Regressionstest abgesichert.
- [x] Releaseprüfung `PASS`, alle neun Checks Exit 0, Desktop-/iOS-Quellen vor/nach unverändert.
- [x] iOS: 10 unveränderte und 8 beauftragte geänderte/neue Quellen durch [exaktes Hashmanifest](mobile-sources.json) gebunden; Offline-Shell vollständig, Cacheversion v14.
- [x] Regulärer Mac-Build mit Ressourcenmanifest und strenger Codesign-Prüfung.
- [x] Deterministisches Quellpaket sowie unveränderlicher App-/iOS-[Freeze](../build/releases/20261209-complete/SHA256-MANIFEST.json) auf gleichem Quellstand.
- [x] Browser-Bedienläufe mit synthetischen Daten und simulierter Position.

## Persönliche und externe Gates

- [ ] **PERS-01:** native Fenster, Dateidialoge, Importvorschau/Abbruch, Export und Neustart.
- [ ] **PERS-02 / SYNC-01 / SYNC-02:** Mac/iPhone, beide Dateien, identische Kategorien und referenzierte Buchungen, Konfliktwahl/-abbruch, Repository-Wechsel, Teilabschluss/Retry.
- [ ] **PERS-03:** echter iPhone-Standort, Freigabe/Ablehnung, zweiter Besuch, leeres Betragsfeld, rote Notiz.
- [ ] **FREIGABE-01:** persönliche Gesamtentscheidung nach [SELBSTTEST](../SELBSTTEST.md).
- [ ] **DEPLOY-01:** iOS-Update nach bewusster Freigabe veröffentlichen. Die bestehende Live-Seite wurde hier nicht aktualisiert.

Lokale Ad-hoc-Signatur, keine Apple-Notarisierung. Synthetische Prüfungen ersetzen weder native Dateidialoge noch echten GPS-/Zwei-Geräte-Betrieb.
