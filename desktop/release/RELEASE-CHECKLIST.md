# CashCount · Releaseprüfung Mac und iOS

**10.12.2026 · F01–F17.** Technischer Abschluss mit vollständiger [Prüfevidenz](../build/verify/final-20261210-sync-v5/report.json); persönliche Freigabe und Live-Veröffentlichung offen.

## Technische Gates

- [x] F01–F12 integriert; Tag-Roundtrip und Auswertungen geprüft.
- [x] F13 Kontokalibrierung zum Tagesbeginn, Vorschau/Abbruch, atomarer Save und Neustart mit Zusatzkonten.
- [x] F14 „Erfassen“ als Startseite; Ausgaben, Einnahmen, Transfers und explizite Kategorieanlage.
- [x] F15 gemeinsamer v2-Kategoriebestand: iOS-Import und Neustart ohne CONFIG-Neuanlage, atomarer Import, Konfliktabbruch und Dirty-Erhalt.
- [x] F16 iOS-Ortslernen: aktuelle Position, letzter Kauf, Betrag leer, Datum heute, Notiz rot und frei änderbar; manuelle Eingabe bei fehlender Position.
- [x] F17 Verteilungsmatrix: Screen „Verteilung“ mit den Reitern Verteilung, Monats-Matrix, Prioritäts-Matrix und Jahr; reine Planung ohne Buchung; UX-Befunde B-01–B-07 geschlossen; native Matrix-Validierung an den JS-Kern angeglichen.
- [x] Node **501/501**, Native **487 Assertions**, keine ausgelassenen Tests; alle drei Native-Abschlussmarker.
- [x] Native Mac-App gestartet; Screen „Verteilung“ **visuell im echten Fenster** geprüft: alle vier Reiter per Bildschirmaufnahme belegt (Leerzustand der App, Dateien `10-app-*.png` bis `13-app-jahr.png`) und per AX-Position vermessen; die belegten Ansichten zusätzlich im WebKit-Renderer abfotografiert (Abzüge unter `build/screenshots/verteilung-2026-12-10/`). Drei dabei gefundene Fehler behoben und abgesichert: „[object HTMLSpanElement]“ in der Kennzahlenbeschriftung, dunkles Erscheinungsbild des Screens im hellen Fenster (Systemfarbregeln entfernt) sowie vom `hidden`-Attribut überstimmte Reiter-Panels (Platzbelegung und Sichtbarkeit im Screenreader-Baum).
- [x] Releaseprüfung `PASS`, alle neun Checks Exit 0, Desktop-/iOS-Quellen vor/nach unverändert.
- [x] iOS: 10 unveränderte und 8 beauftragte geänderte/neue Quellen durch [exaktes Hashmanifest](mobile-sources.json) gebunden; Offline-Shell vollständig, Cacheversion **v15**.
- [x] Regulärer Mac-Build mit Ressourcenmanifest und strenger Codesign-Prüfung.
- [x] Deterministisches Quellpaket (147 Quellen) sowie unveränderlicher App-/iOS-[Freeze](../build/releases/20261210-sync-v5/SHA256-MANIFEST.json) auf gleichem Quellstand.
- [x] Browser-Bedienläufe mit synthetischen Daten und simulierter Position.
- [x] **Live-PWA mit neuem iOS-Stand veröffentlicht (10.12.2026, 14:44 Uhr):** `https://globus69.github.io/CashCount/` liefert HTTP 200 (HTTPS erzwungen, HSTS) aus dem Pages-Run `48548481950` (success, SHA `57a3286d`, `last-modified` 10.12.2026 12:43:17 GMT). Alle **18/18** Dateien aus `src/` sind online **bytegleich** (SHA-256, 0 Abweichungen, 0 HTTP-Fehler), die Cache-Version ist lokal wie online **`cashcount-v15`**, ein unbekannter Pfad liefert HTTP 404 (kein SPA-Fallback). Das ist der **erste echte neue iOS-Stand** — vorher war `src/` unverändert.
- [x] **Geräteabgleich iOS ↔ Mac end-to-end geprüft (10.12.2026):** die echten Implementierungen `src/js/sync.js` und `core/sync.mjs` laufen in **8 Kopplungstests** gegeneinander über eine gemeinsame Fake-GitHub (Push/Lesen inklusive `place`, Desktop-Push → iPhone-Pull ohne Datenverlust, echter Konflikt mit Nachfrage ohne ungefragtes Überschreiben, CAS gegen veralteten Stand, Kategorie-Löschung hält das Ledger gültig, kein Schreibvorgang ohne Änderung, präzise Fehlermeldung, Rohlesen über 1 MB). Vier Fehler behoben: Kategorie-Löschung blockierte den Mac-Sync dauerhaft, Scheinkonflikt „beide geändert“ durch `meta.exportedAt`, Dateien über 1 MB auf beiden Seiten, unbrauchbare Fehlermeldung. Die native Suite deckt den Rohinhalt-Zweig zusätzlich ab.
- [x] **Live-PWA geprüft (10.12.2026, 13:25 Uhr):** `https://globus69.github.io/CashCount/` liefert HTTP 200 (HTTPS erzwungen, HSTS), `last-modified` 10.12.2026 11:24:37 GMT aus dem Pages-Run `48535038983` (success, 24 s; Deployment-Record `github-pages`, SHA `f5992367`). Alle **18/18** Dateien aus `src/` sind online **bytegleich** (SHA-256, 0 Abweichungen, 0 HTTP-Fehler), die Cache-Version ist lokal wie online `cashcount-v14`, alle **16/16** App-Shell-Einträge liefern HTTP 200, ein unbekannter Pfad liefert HTTP 404 (kein SPA-Fallback). Manifest: „CashCount — Kassenbuch“, `start_url` `./index.html`, `display` standalone, 3 Icons, Theme `#0f766e`; Apple-Metadaten und Service-Worker-Registrierung vorhanden. Der ausgelieferte Inhalt ist unverändert gegenüber dem vorherigen Deployment, weil `src/` zwischen beiden Deployments bytegleich ist.

## Persönliche und externe Gates

- [ ] **PERS-01:** native Fenster, Dateidialoge, Importvorschau/Abbruch, Export und Neustart.
- [ ] **PERS-02:** Mac/iPhone mit eigenen Sicherungen, beide Dateien, identische Kategorien und referenzierte Buchungen.
- [x] **SYNC-01 / SYNC-02 (technisch, 10.12.2026):** echter Lauf gegen das private Repository `Globus69/CashCount-Sync` mit echtem Token, fertiger Mac-App und live veröffentlichter PWA — Push/Pull in beiden Richtungen, identische Git-SHA, Konflikt **mit** Abbrechen ohne Schreibvorgang, ausdrückliche Übernahme, Repository-Wechsel ohne fremde Checkpoints. Offen: physisches iPhone (Developer Mode) und `partial`-Retry über Neustart.
- [ ] **PERS-03:** echter iPhone-Standort, Freigabe/Ablehnung, zweiter Besuch, leeres Betragsfeld, rote Notiz.
- [ ] **FREIGABE-01:** persönliche Gesamtentscheidung nach [SELBSTTEST](../SELBSTTEST.md).
- [ ] **DEPLOY-01:** iOS-Update nach bewusster Freigabe veröffentlichen. Push und Pages-Deploy sind technisch durch (10.12.2026, 14:44 Uhr); mit dem Geräteabgleich-Fix ist `src/` erstmals inhaltlich geändert und die Cacheversion auf **v15** erhöht — der Push hat damit **einen echten neuen iOS-Stand** veröffentlicht (18/18 Dateien bytegleich, Run `48548481950`). Offen bleibt die persönliche Prüfung des Updates auf dem iPhone.

Lokale Ad-hoc-Signatur, keine Apple-Notarisierung. Synthetische Prüfungen ersetzen weder native Dateidialoge noch echten GPS-/Zwei-Geräte-Betrieb.
