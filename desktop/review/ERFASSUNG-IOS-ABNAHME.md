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

`mobile-offline.test.mjs` prüft die Vollständigkeit sämtlicher lokaler HTML-Ressourcen im Offline-Cache einschließlich `places.js`. Cacheversion ist v14. Physisches iPhone-GPS und Live-Auslieferung bleiben offene Gates.
