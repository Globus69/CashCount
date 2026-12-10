# CashCount · technischer Abschluss Mac und iOS

**Stand: 10.12.2026 · F01–F17.** Die native Mac-App und die angepasste iOS-PWA sind lokal fertiggestellt. Persönliche App-/GPS-/Zwei-Geräte-Abnahme und Veröffentlichung des iOS-Updates stehen aus. Maßgeblicher [Prüfbericht](../build/verify/final-20261209-complete/report.json).

## Kontokalibrierung

Unter Einstellungen wird pro Konto ein tatsächlicher Kontostand **zu Beginn des Stichtags** festgelegt. Eine Vorschau zeigt bisherigen Stand, Zielstand und Korrektur. Erst „Kalibrierung speichern“ ändert den Anfangsbestand. Frühere Buchungen/Transfers bleiben unverändert und werden im Anfangsoffset gegengerechnet; Buchungen am Stichtag zählen danach. Die datierte Beleginformation steht optional in `budget.calibrations`. Der normale Ledger-Anfangsbestand wird mit iOS synchronisiert. Kalibrierte Zusatzkonten bleiben nach Neustart mit ihrer ursprünglichen Konfiguration ladbar.

## Startseite Erfassen

Die Mac-App öffnet mit „Erfassen“. Ausgaben, Einnahmen und Umbuchungen werden direkt gespeichert; Konto, Kategorie, Datum und Notiz sind normale Formularfelder. Geschäft, Ort, Kostenart, Bereich und Tags sind optional. Neue Kategorien können ausdrücklich angelegt werden. Eine Buchung samt Desktop-Zuordnung wird in einem bestätigten Root gespeichert. Fehler erhalten den Entwurf; der Betrag wird erst nach Erfolg geleert.

## Kategorienabgleich Mac/iOS

Beide Apps verwenden dieselben Kategorie-IDs und Records in `cashcount-data.json`. Ein synchronisiertes v2-Kassenbuch wird auf iOS weder nach Import noch bei Neustart aus CONFIG ergänzt oder als flacher Altbestand umgedeutet. Kategorien ohne Spalte sind in beiden mobilen Auswahloberflächen sichtbar. V2-Import ersetzt alle Stores atomar; Fehler lassen den vorherigen Stand bestehen. Gleichzeitige Änderungen verlangen eine bewusste vollständige Standwahl; Abbrechen schreibt nichts. Änderungen während eines Uploads bleiben für den nächsten Sync vorgemerkt. Referenzverletzende Stände werden sicher abgewiesen, nicht stillschweigend repariert.

## Standort und Vorbelegung auf iOS

Nach Aktivierung von „Standort merken & Auswahl vorbelegen“ und Standortfreigabe speichert eine Ausgabe `place` mit Orts-ID, selbst gewähltem Namen, Koordinaten und Genauigkeit. Beim nächsten Besuch werden **Kategorie, Konto, Buchungsart, Ortsname und Notiz** aus dem letzten Kauf vorgeschlagen. **Betrag bleibt leer, Datum ist heute.** Die übernommene Notiz erscheint rot samt Prüfhinweis; Bearbeiten entfernt die Markierung. Alle Werte bleiben änderbar.

Erkennung im Umkreis von 50 m bei höchstens 75 m gemeldeter Ungenauigkeit. Mehrere ähnlich nahe Orte werden zur Auswahl angezeigt. Bei verweigerter oder ungenauer Position bleiben manuelle Eingabe und Speichern möglich. Keine laufende Positionsüberwachung oder externe Karten-/Geschäftsabfrage. Präzise Koordinaten werden mit dem Backup und beim privaten GitHub-Sync mit übertragen; die Aktivierungsoberfläche erklärt dies. Der Ortsname erscheint nach Sync auch in Desktop-Ausgaben und Auswertungen; eine ausdrückliche Desktop-Zuordnung hat Vorrang.

## Verteilungsmatrix

Der Screen **„Verteilung“** steht in der Navigation direkt nach „Budget“. Er verteilt den verfügbaren Monatsbetrag (`budget.months[].limitCents`) auf Bereiche, Rücklagen sowie dauernde und wiederkehrende Ausgaben und zeigt die Planung in vier Reitern: **Verteilung** (Bereiche, gestapelter Balken, nicht Verplantes), **Monats-Matrix** (Bereich × Monat, Plan/Ist), **Prioritäts-Matrix** (Kostenart × Muss/Soll/Kann) und **Jahr** (Jahresplanung aus einem Monat). Oberhalb der Reiter stehen Monatswahl und vier Kennzahlen (Zur Verfügung, Verplant, Rest/Überplant, Muss-Posten).

Bearbeiten läuft ausschließlich über `core/distribution-edit.mjs` und `core/distribution-year.mjs`: Betrag zur Verfügung, Bereiche anlegen/umbenennen/löschen, Posten anlegen/ändern/löschen, Vorschläge übernehmen, Übernahme aus dem Vormonat, Jahresplanung mit Anteilen oder Summen. **Reine Planung:** keine Buchung, kein Kontostand, kein Eingriff in das mobile Ledger; Allokationen sind reine Planmarkierungen. Priorität und Kostenart bleiben „nicht gesetzt“, bis sie ausdrücklich gewählt werden. Ein Limit lässt sich nur entfernen, wenn im Monat keine Posten verplant sind; sonst verweigert der Kern das Entfernen mit einer Meldung, statt Daten stillschweigend zu kürzen. Der Budget-Screen verweigert dasselbe: Ein Gesamtlimit unter der Summe der im Screen „Verteilung“ geplanten Posten wird abgewiesen, mit einem Hinweis auf den Screen „Verteilung“.

Die UX-Befunde B-01 bis B-07 aus `desktop/build/chef-round/matrix-ux/review.md` sind geschlossen: kein erzeugtes `<style>` und kein Inline-`style` (CSP-konform), Fokusring und Rahmen kontraststark, genau eine `h1` je Seite, Screenreader-Texte vom sichtbaren Text getrennt, Sprunglink zum Hauptbereich, eigene Token `--cc-*` in `ui/distribution.css` für Hell und Dunkel. Hell ist dabei der Standard wie in den übrigen Screens der App; die dunklen Werte gelten nur auf ausdrückliche Freigabe (`data-theme="dark"`). Die native Validierung der Matrix ist an den JS-Kern angeglichen: `null` bei Bezugsfeldern, Priorität und Kostenart heißt „nicht gesetzt“.

## Prüfbelege und Pakete

- **Node: 493/493**, Exit 0, keine ausgelassenen Tests; wiederholt ausgeführt.
- **Native: 484 Assertions**, Exit 0; Host, GitHub und Journal, alle drei Abschlussmarker.
- **Release-Verifikation: PASS**, Vollmodus, alle neun Checks Exit 0 und stabile Quellhashes einschließlich iOS-Quellen.
- Mobile Grenze: **18 Quellen**, davon **10 bytegleich** mit Baseline `16cdb72`, **8 ausdrücklich beauftragte Änderungen/Ergänzungen** laut [SHA-256-Manifest](mobile-sources.json), keine unerwarteten Änderungen. Ledger-v2-Root und getrennte Desktop-Budgetdatei bleiben erhalten.
- **Native App gestartet und visuell geprüft:** Die gebaute Mac-App wurde auf diesem Mac gestartet; der Screen „Verteilung“ wurde **im echten Fenster** mit allen vier Reitern abgefahren (Bildschirmaufnahmen `10-app-verteilung.png` bis `13-app-jahr.png`, jeder Reiter per AX-Position vermessen) und die belegten Ansichten zusätzlich im WebKit-Renderer abfotografiert (Abzüge unter `desktop/build/screenshots/verteilung-2026-12-10/`: Verteilungsbalken mit Legende, Monats- und Prioritäts-Matrix mit Summenzeilen, Jahresplan mit Jahreskennzahlen und Planungskarte). Drei dabei gefundene Fehler sind behoben und abgesichert: **(1)** Die Kennzahlenbeschriftung zeigte „[object HTMLSpanElement]“ — Ursache war die Verkettung eines DOM-Elements mit Text; das Statuszeichen ist jetzt eine dekorative CSS-Maske, die Beschriftung bleibt reiner Textknoten (der Name der Kennzahl wird wieder vorgelesen), abgesichert durch einen Regressionstest. **(2)** Das Stylesheet folgte den Systemfarben, während die App fest hell ist — der Screen erschien im echten Fenster dunkel; die Systemregeln sind entfernt, die dunklen Werte bleiben als ausdrückliche Freigabe `:root[data-theme="dark"]` erhalten. **(3)** Die eigene Regel `.vm-panel{display:grid}` hob das `hidden`-Attribut der Reiter-Panels auf: jedes inaktive Panel belegte 24 px Platz (der Inhalt rückte mit jedem Reiter nach rechts tiefer) und blieb im Screenreader-Baum sichtbar; jetzt gilt `.vm-panel[hidden]{display:none}`, alle vier Panels beginnen auf gleicher Höhe, die Leerzustände der Reiter stehen bündig. Die Nutzerdaten der App wurden dabei nicht verändert (SHA-256 vor und nach dem Lauf gleich); für die Datenansicht lief eine zweite Instanz mit eigenem Datenverzeichnis.
- Browser-Bedienläufe mit erfundenen Daten: Mac-Erfassen, Speichern, Kalibrierungsvorschau/-bestätigung und Auswertungen; iOS mit simulierter Position, leerem Betrag, roter Notiz, Bearbeiten und Lernen der letzten Kategorie. Kein echter Standort, kein Live-Repository.
- [Mac-App-ZIP](<../build/releases/20261210-matrix-v4/CashCount Budget.zip>), [native App](<../build/releases/20261210-matrix-v4/CashCount Budget.app>), [iOS-PWA-ZIP](<../build/releases/20261210-matrix-v4/CashCount iOS.zip>) und [Freeze-Hashmanifest](../build/releases/20261210-matrix-v4/SHA256-MANIFEST.json).
- Deterministisches Quellpaket mit SHA-256-Bericht im Build-Verzeichnis (`CashCount-Budget-v1-source-<UTC-Zeitstempel>.zip`, 146 Quellen); der Prüfbericht zum Freeze liegt unter `desktop/build/verify/final-20261210-matrix-v4/report.json`, das Übergabeprotokoll der ersten Welle unter [UEBERGABE-2026-12-09](../../docs/UEBERGABE-2026-12-09.md).

F01–F12 (Budgets, Ziele, Planung, Umschläge, Erstattungen, Ausgaben-Zuordnung, Auswertungen und Hilfen) bleiben integriert. Der Tag-Datenverlust bei Kommas/Quotes ist durch drei Regressionstests abgesichert; Einzelbuchungs-Netto und Monats-Netto sind beschriftet unterschieden. Details: [Erfassungs-/iOS-Abnahme](../review/ERFASSUNG-IOS-ABNAHME.md) und [F12-Abnahme](../review/F12-ABNAHME.md).

## Persönliche Restgates

**PERS-01:** Stefan prüft native App-Fenster, Datei-Import/Abbruch/Export und Neustart. **PERS-02 / SYNC-01 / SYNC-02:** Er prüft Mac ↔ iPhone, beide GitHub-Dateien, Kategorien, Konfliktabbruch und Teilabschluss/Retry mit eigenen Sicherungen. **PERS-03:** echter iPhone-Standort, verweigerte Freigabe und erneuter Besuch desselben Orts. **FREIGABE-01:** persönliche Gesamtfreigabe. **DEPLOY-01:** iOS-Update auf der bestehenden Hosting-Adresse veröffentlichen; der lokale Abschluss hat keinen Push/Live-Deploy ausgeführt.

Die Mac-App ist lokal ad hoc signiert; keine Apple-Notarisierung. Keine echten Profile, Zugangsdaten, Koordinaten oder Finanzdaten wurden für die Prüfungen benutzt.
