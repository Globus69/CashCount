# Gerätetest 13.12.2026

Stand: Mac-App und iOS-App gebaut am 12.12.2026, PWA Version v22. Mac und GitHub sind abgeglichen (4 Konten, 38 Kategorien, 82 Buchungen).
Ergebnis je Punkt: ok / Fehler (kurz beschreiben).

## 1. iPhone einrichten
- [ ] Oben steht „Version v22 · Stand 13.12.2026“.
- [ ] Mehr → Sync (GitHub): Repo `Globus69/cashcount-daten` + Token eintragen, einschalten.
- [ ] Oben rechts erscheint ↻; Sync läuft ohne Fehler.
- [ ] Die Kategorien „Discounter“, „Neya - Verrechnung“ und die Namen „Supermarkt / Lebensmittel“, „Bäcker / Kaffee“ sind da.

## 2. iPhone: Zweck und Schlagworte
- [ ] Mehr → Kategorien → Lebensmittel antippen: Feld „Zweck (optional)“ zeigt Nahrungsmittel (01).
- [ ] Unterkategorie ohne eigenen Zweck zeigt „erbt: …“.
- [ ] Einnahme-Kategorie: kein Zweck-Feld.
- [ ] Neue Ausgabe mit Schlagwort (z. B. „Boot“) erfassen; Chips der letzten Schlagworte erscheinen und lassen sich antippen.
- [ ] Buchung bearbeiten: Schlagworte sind vorbelegt, lassen sich entfernen.
- [ ] CSV-Export: Spalte „Schlagworte“ vorhanden.
- [ ] Sync.

## 3. iPhone: Etappe 0 (B0.4)
- [ ] PIN-Kopplung bleibt nach App-Neustart erhalten.
- [ ] Beleg scannen und senden, während die App im Vordergrund bleibt.
- [ ] Sync-Rückfrage erscheint nur bei echtem Unterschied.
- [ ] Export / Teilen-Sheet funktioniert.
- [ ] Hinweise und Meldungen sind verständlich.

## 4. Mac
- [ ] Sync: kein Konfliktdialog; Zweck und Schlagworte vom iPhone sind angekommen.
- [ ] Menü links: Erfassen, Buchungen, Auswerten, Planen, Einrichten; Layout kompakter.
- [ ] Kategorien: Spalte „Zweck“ gefüllt, änderbar, „— ohne —“ löscht.
- [ ] Einstellungen → Geschäftsarten: Vorgabe-Kategorie für Supermarkt und Discounter setzen.
- [ ] Auswertungen: „Nach Zweck“ und „Nach Geschäftsart“ zeigen Zeilen.
- [ ] Buchung mit Ort bearbeiten: Knopf „Ort diesem Händler zuordnen“ erscheint und wirkt.

## 5. Mac: Belege
- [ ] Bon vom iPhone senden; er wird genau einmal ausgewertet.
- [ ] Positionen haben Originaltext; Infozeile mit Uhrzeit, Zahlart, Adresse.
- [ ] Kopf: „Händler: neu“ mit Auswahl der Geschäftsart.
- [ ] Kategorie setzen: Liste springt nicht, Zeile wird kurz hervorgehoben.
- [ ] Vorschläge: Zweck von Claude bzw. Vorgabe der Geschäftsart greift.
- [ ] Vor dem Buchen: „Wird als N Buchung(en) gebucht“; danach N Buchungen je Kategorie.
- [ ] Zweiter Bon vom selben Händler: „bekannt“, Produkte und Kategorien vorbelegt.
- [ ] Alten Testbeleg löschen.

## Rückmeldung
Neue Sitzung: „Gerätetest-Ergebnis: <Stichworte> – Fehler beheben, danach Belege-Etappe 2“.
