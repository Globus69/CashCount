# CashCount · Abschluss und Übergabe Mac/iOS

**09.12.2026 · Branch `master` · F01–F16 lokal technisch abgeschlossen.** Persönliche GUI-/GPS-/Zwei-Geräte-Freigabe und Live-Veröffentlichung offen. Dieses Protokoll ersetzt den früheren Übergabepunkt.

## Kontokalibrierung

Einstellungen → Konto, Startdatum und tatsächlichen Kontostand **zu Beginn des Tages** wählen → Kalibrierung prüfen → speichern oder abbrechen. Frühere Buchungen/Transfers bleiben erhalten und werden im Anfangsoffset gegengerechnet. Buchungen am Stichtag zählen danach. Der normale Anfangsbestand synchronisiert mit iOS; `budget.calibrations` hält den datierten Beleg in der Desktop-Datei. Negative/Null-Bestände, wiederholte Kalibrierung und Zusatzkonten-Neustart sind geprüft.

## Startseite Erfassen

Die Mac-App startet mit einer normalen Buchungsmaske für Ausgaben, Einnahmen und Umbuchungen, Konto/Kategorie/Datum/Notiz sowie optionaler Zuordnung. Kategorieanlage ist direkt möglich. Speicherung erfolgt erst nach vollständiger Validierung; Fehler erhalten den Entwurf. F01–F12 (Budgets, Ziele, Planung, Umschläge, Erstattungen, Ausgaben-Zuordnung, Diagramme und Hilfen) bleiben integriert. Tags mit Komma/Quotes werden nicht mehr unbeabsichtigt aufgeteilt.

## Gemeinsame Kategorien Mac/iOS

Beide Apps nutzen dieselben Kategorie-IDs und Records in `cashcount-data.json`. Die iOS-App baut einen synchronisierten v2-Bestand weder nach Import noch beim Neustart aus CONFIG um. Flache Kategorien bleiben sichtbar; Import ist atomar. Gleichzeitige Änderungen verlangen eine bewusste vollständige Standwahl; echter Abbruch schreibt nichts. Änderungen während eines Uploads bleiben für den nächsten Sync vorgemerkt. Referenzverletzende Stände werden ohne Write abgewiesen.

## iOS-Ortslernen und Vorbelegung

Nach Aktivierung und Standortfreigabe speichert die Ausgabe Ort/Koordinaten. Den Geschäftsnamen einmal selbst benennen (z. B. Lidl, Tankstelle, Bäckerei). Beim nächsten Besuch erscheinen letzte Kategorie, Konto, Buchungsart, Ortsname und Notiz. **Kein Betrag; Datum heute.** Die übernommene **Notiz ist rot** mit Prüfhinweis, bis sie bearbeitet wird. Alle Werte bleiben änderbar. Radius 50 m, höchstens 75 m gemeldete Ungenauigkeit für automatische Vorschläge; nahe mehrdeutige Orte werden zur Auswahl angeboten. Ohne Position bleiben manuelle Eingabe und Speichern möglich.

Ortsdaten bleiben als `transactions[].place` im Ledger und reisen mit dem eingerichteten privaten GitHub-Sync; die Freigabeoberfläche weist darauf hin. Kein Geotracking und keine externe Karten-/Geschäftsabfrage. Ortsnamen erscheinen auch am Mac in Ausgaben/Auswertungen; ausdrückliche Desktop-Zuordnungen haben Vorrang.

## Prüfstand und nutzbare Ergebnisse

- Node **302/302**, Exit 0, keine ausgelassenen Tests.
- Native **272 Assertions**, davon Journal **55**, alle drei Abschlussmarker und Exit 0.
- Vollständige Release-Verifikation **PASS**, alle neun Checks Exit 0, Desktop-/iOS-Quellsnapshot stabil. [Prüfbericht](../desktop/build/verify/final-20261209-complete/report.json).
- iOS: **18 Quellen**; 10 bytegleich zur Baseline, 8 beauftragte Änderungen/Ergänzungen exakt im [SHA-256-Manifest](../desktop/release/mobile-sources.json). Die ursprüngliche reine Desktop-Schutzgrenze wurde durch die späteren ausdrücklichen iOS-Aufträge erweitert. Workflows und Live-Deployment bleiben unberührt.
- Browser-Bedienläufe: Mac-Erfassen, Kalibrierung, Ausgaben und Auswertungen; iOS mit **simulierter** Position, leerem Betrag, roter Notiz und Lernen der zuletzt gespeicherten Kategorie. Keine echten Profile, Standort-/Finanzdaten oder Live-API benutzt.

Pakete:

- [Mac-App-ZIP](<../desktop/build/releases/20261209-complete/CashCount Budget.zip>) und [native App](<../desktop/build/releases/20261209-complete/CashCount Budget.app>)
- [iOS-PWA-Paket](<../desktop/build/releases/20261209-complete/CashCount iOS.zip>) für die bestehende HTTPS-Auslieferung
- [Freeze-Hashmanifest](../desktop/build/releases/20261209-complete/SHA256-MANIFEST.json)
- [Quellarchiv](../desktop/build/CashCount-Budget-v1-source-20261209T175040Z.zip) und [Quell-Hashbericht](../desktop/build/CashCount-Budget-v1-source-20261209T175040Z.sha256.json)
- Lokale synthetische Vorschauen: [Mac](http://127.0.0.1:8766/desktop/build/preview-final/) und [iOS mit simulierter Position](http://127.0.0.1:8766/desktop/build/mobile-preview/). Vorschauen benötigen den lokalen Server; keine echten Daten verwenden.

Mac starten:

```sh
open "/Users/SWS/DEVELOP/CashCount/desktop/build/releases/20261209-complete/CashCount Budget.app"
```

Falls eine alte App läuft, selbst mit Cmd+Q beenden und den neuen Build starten. Der Abschluss hat keine laufende App beendet, keinen echten Bestand importiert und keine Live-Seite aktualisiert. Lokale Ad-hoc-Signatur, keine Apple-Notarisierung.

## Offene persönliche/externe Gates

**PERS-01:** native Fenster, Dateidialoge, Importvorschau/Abbruch, Export, Neustart. **PERS-02 / SYNC-01 / SYNC-02:** Mac/iPhone mit eigenen Sicherungen, identische Kategorien, beide Dateien, Konfliktabbruch, Repository-Wechsel und Teilabschluss/Retry. **PERS-03:** echte iPhone-Standortfreigabe und erneuter Ortsbesuch. **FREIGABE-01:** persönliche Gesamtfreigabe. **DEPLOY-01:** iOS-Update nach bewusster Freigabe auf der bestehenden Hosting-Adresse veröffentlichen. Diese Gates wurden nicht als erledigt markiert.

Details und reproduzierbare Prüfbefehle: [Projektfortschritt](../desktop/release/PROJEKT-FORTSCHRITT.md), [Erfassungs-/iOS-Abnahme](../desktop/review/ERFASSUNG-IOS-ABNAHME.md), [Selbsttest](../desktop/SELBSTTEST.md). Die Source-Verifikation benötigt lokale Testsockets und einen stabilen Quellstand; ein Sandbox-EPERM oder SNAPSHOT_CHANGED ist kein PASS.
