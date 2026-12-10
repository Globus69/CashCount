# Abnahme · Kontostart, Erfassen, Kategorien und Ortslernen

**09.12.2026.** Ausschließlich synthetische Finanzdaten und simulierte Positionen. Gesamtbelege im [Projektfortschritt](../release/PROJEKT-FORTSCHRITT.md).

## Kontokalibrierung

`account-calibration.test.mjs` prüft ein unabhängiges Cent-Orakel: Anfang 10000 + frühere Einnahme 2000 − Ausgabe 1500 + Transfer 500 = 11000 Cent zu Tagesbeginn. Gewünschte 25000 Cent ergeben einen neuen Anfangsoffset von 24000 Cent; die Ausgabe am Stichtag 700 ergibt 24300, eine spätere Einnahme 300 ergibt 24600. Andere Konten und jede Buchung bleiben unverändert. Weitere Fälle: Wiederholung ohne zweite Korrektur, Null/negativer Stand, Überlauf/Datum/Referenzfehler, strikte Metadaten und Neustart mit ursprünglicher Zusatzkontenkonfiguration.

UI-Prüfungen belegen Vorschau ohne Write, ausdrückliche Bestätigung, Abbruch, Speicherfehler mit erhaltenem Entwurf und Ablehnung einer veralteten Vorschau. Die Native-Journal-Suite akzeptiert negative Kalibrierungswerte über Neustart und verwirft ungültige Tage, unsichere Centwerte, fremde Felder und doppelte Kontobelege.

## Startseite Erfassen

Die Shell startet mit der Buchungsmaske. Getestet sind Ausgaben mit Annotation in einem Root-Write, Einnahmen und neutrale Transfers, neue Blattkategorien, strikte aktive Referenzen, Cent-Parsing ohne Gleitkommafehler, doppelte Buchungs-ID, Speicherfehler und Entwurferhalt. Neue Desktop-Buchungen vor einem kalibrierten Starttag werden mit Hinweis abgewiesen; bestehende Historie bleibt lesbar.

Der Browser-Bedienlauf hat eine synthetische Ausgabe von 12,34 € gespeichert und den Kontostand genau entsprechend verändert. Danach wurde die Kontokalibrierung mit Vorschau und Bestätigung in der Oberfläche bedient.

## Gemeinsame Kategorien und Sync

`mobile-categories.test.mjs` führt die tatsächlichen Quellen `src/js/db.js` und `src/js/sync.js` in isolierten Browser-Globals aus, mit einem transaktionalen IndexedDB-Mock und einem gemeinsamen GitHub-CAS-Mock für beide Clients. Geprüft: v2-Import und Neustart ohne Neuseeding, absichtlich leerer Kategoriebestand, weiterhin funktionierender Erststart/v1-Migration, fehlerhafter Import ohne Teilersatz, Mac → iOS → Mac mit Namen, IDs, Hierarchie, Archivierung, Löschung einer unreferenzierten Kategorie, neuer Buchung, Kalibrierung und Ortsmetadaten. Ebenso Konfliktabbruch ohne Write und Kategorieänderung während eines Uploads mit sicherem Folgesync.

Es gibt keinen stillen Feld-Merge konkurrierender Gesamtstände. Ungültige Referenzen aus Änderungen an anderweitig verwendeten Kategorien werden als Fehler abgefangen, ohne Daten zu überschreiben. Echte Geräte und ein Live-Repository bleiben persönlich zu prüfen.

## iOS-Ortslernen und Notiz

`places.test.mjs` prüft Distanz, letzte Buchung je Ort, geänderte Bäckerei-Kategorie (Lebensmittel → Kaffee), heutiges Datum, letzte Notiz/Konto/Typ und ausdrücklich **kein Betrag** im Preset. Ungenaue oder mehrdeutige Standorte werden nicht still vorausgewählt; archivierte/fehlende Referenzen sind ausgeschlossen. Standortfreigabe ist optional und eine einmalige Positionsabfrage, kein Watch/Tracking. Ortsdaten überstehen den gemeinsamen v2-Rundlauf und erscheinen in Desktop-Vorschlägen und Auswertungen.

Der Browser-Bedienlauf nutzte ausschließlich `(0,0)` als simulierte Position und erfundene Buchungen: Ort „Test Bäckerei“ erkannt, Kategorie Kaffee vorgeschlagen, Betrag leer, heutiges Datum, rote Notiz mit Prüfhinweis. Nach Änderung auf Lebensmittel und neuer Notiz wurde gespeichert; die nächste Eingabe schlug Lebensmittel und die neue Notiz rot vor, weiterhin bei leerem Betrag. Das Bearbeiten entfernte die rote Markierung. Keine echte Geolocation-Freigabe wurde angefordert.

`mobile-offline.test.mjs` prüft die Vollständigkeit sämtlicher lokaler HTML-Ressourcen im Offline-Cache einschließlich `places.js`. Cacheversion ist v15. Physisches iPhone-GPS und Live-Auslieferung bleiben offene Gates.

## Geräteabgleich iOS ↔ Mac (10.12.2026)

`mobile-desktop-sync.test.mjs` koppelt die **echten** Quellen `src/js/sync.js` und `core/sync.mjs` über eine gemeinsame Fake-GitHub mit CAS, Journal und Konfliktdialog; die bisherige Prüfung `mobile-categories.test.mjs` verband nur einen simulierten mobilen Schreiber mit dem Desktop-Kern. Acht Tests belegen: Push und Lesen sind kompatibel (einschließlich `place`), ein Desktop-Push wird vom iPhone ohne Datenverlust gezogen, ein echter Ledger-Konflikt fragt nach und überschreibt ohne Bestätigung nichts, ein veralteter Remote-Stand wird per CAS abgewiesen, das Löschen einer Kategorie hinterlässt ein gültiges Ledger (die Regeln zeigen nicht auf eine fehlende Kategorie), ein unveränderter Bestand erzeugt **keinen** Schreibvorgang, die Fehlermeldung nennt Ursache und Pfad, und eine Datei über 1 MB wird über dieselbe Contents-Adresse roh gelesen. Die native Suite prüft den Rohinhalt-Zweig zusätzlich mit zwei Assertions (Inhalt und Adresse).

Vier Fehler wurden dabei behoben: die Kategorie-Löschung blockierte den Mac-Sync dauerhaft (Regeln ohne Kategorie machten das gemeinsame Ledger ungültig), jeder mobile Push erzeugte durch `meta.exportedAt` eine neue SHA und damit einen Scheinkonflikt „beide geändert“, Dateien über 1 MB brachen beide Seiten, und „Remote-Daten sind ungültig“ nannte keine Ursache. Alle Prüfungen liefen mit synthetischen Daten; echte Geräte, echtes Repository und echter iPhone-Standort bleiben persönlich zu prüfen.

## Echter Abgleich mit dem privaten Repository (10.12.2026)

Der mobile Client wurde **real** gegen das private Repository `Globus69/CashCount-Sync` gestellt: echtes Token, echte Contents-API, live veröffentlichte PWA (`https://globus69.github.io/CashCount/`). Der Zug holte den vom Mac veröffentlichten Bestand (gleiche Git-Blob-SHA `c7a1d429…` auf beiden Seiten), veröffentlichte anschließend eine Buchung samt Ortsangabe (`place`, 450 Cent) und zog sie auf dem Mac zurück. Beide Konfliktfälle wurden durchlaufen: die Nachfrage „Sync-Konflikt: Auf diesem Gerät UND in der Cloud gibt es Änderungen“ verwirft die lokale Änderung erst nach ausdrücklicher Bestätigung („Cloud-Stand übernehmen“). Nach dem Wechsel auf ein zweites privates Repository meldet die App „Noch kein Remote-Ledger vorhanden.“ — fremde Checkpoints werden nicht übernommen.

Belegt ist damit der Geräteabgleich **in einem Browser gegen die veröffentlichte PWA**; das **physische iPhone** war nicht bedienbar (iPhone Mirroring in dieser Region gesperrt, Developer Mode am Gerät nicht aktiviert). Es wurden ausschließlich synthetische Fixture-Daten übertragen; die echten Nutzerdaten der Desktop-App blieben byteidentisch (SHA-256 `9fe6918c…` vor und nach dem Lauf).
