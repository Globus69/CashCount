# Konzept · Belege: Ort, Lernen, Nacharbeit, Preisvergleich

Stand: 12.12.2026 · **nur Konzept, kein Code** · baut auf `DATENMODELL.md` und `ENTSCHEIDUNGEN.md` auf.

## 1. Ziel

Ein Beleg soll mit jedem erfassten Beleg **weniger Arbeit** machen. Das System lernt Händler, Orte,
Produkte und Kategorien und bucht bekannte Einkäufe am Ende fast von selbst. Gleichzeitig werden so
viele Einzelheiten erfasst, dass sich Ausgaben **vom Groben zum Feinen** auswerten lassen – bis zum
Preisvergleich eines Produkts zwischen Geschäften.

Leitprinzipien:
1. **Wo – Wofür – Was.** Ein Beleg ist ein Besuch an einem Ort; Ort und Anlass bestimmen die
   Vorgabe, nur Ausnahmen werden bearbeitet.
2. **Nur Ungeklärtes zeigen.** Was das System sicher weiß, wird nicht zur Bearbeitung angeboten.
3. **Jede Korrektur ist Lernstoff.** Eine Änderung gilt sofort und für alle künftigen Belege.
4. **Nichts raten, was man nicht weiß.** Unbekanntes bleibt sichtbar offen statt falsch belegt.
5. **Alles lokal.** Ort, Historie und Preise bleiben in den eigenen Daten und im privaten Sync.

## 2. Befunde aus dem Gerätetest (12.12.2026)

| Befund | Stand |
|---|---|
| Originaltext fehlt (griechischer Lidl-Bon): Sprache `el` erkannt, `originalName` in keiner Position | Ursache offen; Verdacht: strukturierte Ausgabe greift nicht, Rückfallweg ohne Schema. Zuerst prüfen. |
| Beim Zusammenfassen springt die Liste zu einem anderen Produkt | Fehler der neuen Ansicht; entfällt mit der Nacharbeits-Oberfläche (§6), feste Reihenfolge. |
| Zuordnung je Produkt ist mühsam | Grundsätzlich neu: Vorgabe aus Ort/Art, nur Ausnahmen (§4, §6). |
| Lesbarkeitsprüfung am iPhone, Übertragung | in Ordnung. |

## 3. Was erfasst wird – vom Groben zum Feinen

### 3.1 Ebenen
| Ebene | Beispiel | Quelle |
|---|---|---|
| 1. Art des Geschäfts | Supermarkt, Bäckerei, Tankstelle, Restaurant, Drogerie, Baumarkt, Apotheke | je Händler gelernt; erstmals Vorschlag von Claude |
| 2. Händler (Kette/Marke) | Lidl | Bon |
| 3. Filiale | Lidl Heraklion, Leoforos Knossou 12 | Bon-Adresse, sonst Standort |
| 4. Ort | Geopunkt, Stadt, Land | Bon-Adresse geokodiert, iPhone-Standort |
| 5. Besuch / Anlass | Einkauf, Mittagessen, Tanken | aus Art abgeleitet, änderbar |
| 6. Kategorie | Lebensmittel, Bekleidung | Vorgabe aus Art; Ausnahmen je Produkt |
| 7. Produkt | Weizenmehl Type 70, 1 kg | Produktstamm (§3.3) |
| 8. Position | 1 × 0,89 €, Originaltext „ΑΛΕΥΡΙ …“ | Bon |

### 3.2 Neue Stammdaten (lernen sich selbst)
- **Händler** `merchants[]`: Name, Schreibweisen auf Bons (Aliasse), Art des Geschäfts,
  Standard-Kategorie, Standard-Anlass, Standard-Konto/Zahlart.
- **Filiale** `branches[]`: Händler, Adresse, Geopunkt, Umkreis (z. B. 100 m), zuletzt besucht.
- **Produktstamm** `products[]`: normierter deutscher Name, Kategorie (+ Flags), Einheit und Menge
  (kg, l, Stück), Marke falls erkennbar, **Aliasse je Händler** (Originaltexte wie „BIO VOLLM. 3,8%“
  bei Rewe), später EAN (Barcode).
- **Zuhause** (eine Einstellung): Ort, an dem der Scan-Standort nicht als Einkaufsort gilt.

### 3.3 Einzelheiten je Beleg und Position
Beleg zusätzlich zu heute: Uhrzeit, Filiale, Adresse wie auf dem Bon, Zahlart (bar, Karte, Kartenende),
Belegnummer, MwSt.-Sätze und -Beträge, Trinkgeld, Währung und Kurs bei Auslandseinkäufen.

Position zusätzlich: Produktstamm-Bezug, Menge **und** Einheit, Einzelpreis, **Grundpreis**
(€/kg, €/l – Grundlage des Preisvergleichs), Rabatt/Aktion, Pfand (eigene Art, nicht Produkt),
MwSt.-Satz, Konfidenz je Feld.

Claude liest diese Felder mit aus (Prompt + Schema erweitern). Was auf dem Bon fehlt, bleibt leer.

### 3.4 Buchung (entschieden: Variante A)
**Eine Buchung je Kategorie und Beleg.** Händler, Filiale, Art, Ort und die Positionen hängen über
`receiptId` daran. Lidl-Einkauf → 2 Buchungen (Lebensmittel, Bekleidung). Restaurant → 1 Buchung.
Die Positionen bleiben vollständig in `receipts[]` – jede Auswertung bis zum Produkt bleibt möglich.

Offen: Umgang mit den bisher je Position gebuchten Belegen (Migration oder unverändert lassen, §10).

## 4. Das Lernsystem

### 4.1 Was woraus gelernt wird
| Signal | lernt | Beispiel |
|---|---|---|
| Händlername + Adresse auf dem Bon | Filiale | „LIDL HELLAS … KNOSSOU“ → Lidl Heraklion |
| Geopunkt im Umkreis einer Filiale | Filiale (ohne Bon) | Barzahlung beim Stammbäcker |
| Originaltext **beim selben Händler** | Produkt | „ΜΠΟΞΕΡ ΑΝΔΡΙΚΟ“ bei Lidl → Boxershorts |
| Produkt | Kategorie | Boxershorts → Bekleidung |
| Art des Geschäfts | Vorgabe-Kategorie | Bäckerei → Lebensmittel |
| Wiederkehrende Warenkörbe | typische Produkte | Bäcker Müller: 2 Brötchen, 1 Brezel |
| Jede Korrektur | alles oben | Umbenennen, Verschieben, Art ändern |

Der Treffer **Originaltext + Händler** ist der stärkste: derselbe Kassentext beim selben Händler ist
fast immer dasselbe Produkt – unabhängig davon, wie Claude ihn übersetzt.

### 4.2 Vertrauensstufen statt Ja/Nein
Jede Zuordnung bekommt eine Stufe, die die Oberfläche steuert:

| Stufe | Bedingung (Vorschlag) | Anzeige |
|---|---|---|
| **sicher** | Alias bekannt und ≥ 2 × ohne Korrektur bestätigt | ausgeblendet, nur gezählt („14 sicher“) |
| **wahrscheinlich** | 1 × bestätigt, oder Claude-Vorschlag passt zur Art des Geschäfts | vorbelegt, dezent markiert |
| **offen** | neu, widersprüchlich oder Konfidenz niedrig | hervorgehoben, braucht eine Entscheidung |

Eine Korrektur setzt die Stufe zurück. Die Schwellwerte sind einstellbar und werden am echten
Bestand kalibriert.

### 4.3 Claude bekommt das Gelernte mit
Bei einem bekannten Händler schickt der Mac die bekannten Aliasse und Kategorien als Kontext mit
(„bei diesem Händler bedeutet ‚BIO VOLLM.‘ Bio-Vollmilch“). Das verbessert Namen und spart Korrekturen.
Es reisen nur Produktnamen und Kategorien, keine Beträge oder Orte.

### 4.4 Ziel: Ein-Tipp- und Null-Tipp-Belege
- Alle Positionen **sicher** → der Beleg erscheint als „bereit“, ein Tipp auf **Buchen** genügt.
- Später, auf Wunsch: bekannte Stammbelege werden automatisch gebucht, mit Rückgängig und
  Tagesübersicht („3 Belege automatisch gebucht“). Standardmäßig aus.

## 5. Ort

- **Vorrang hat die Adresse auf dem Bon** (Claude liest sie mit, Geokodierung auf dem Gerät über
  Apple-Dienste).
- Sonst der **Standort beim Scan**, aber nur, wenn er nicht „Zuhause“ ist und der Scan zeitnah
  (z. B. < 2 h) nach der Belegzeit liegt.
- Sonst bleibt der Ort leer – nichts wird geraten.
- iOS-Freigabe „beim Verwenden der App“; ohne Freigabe funktioniert alles, nur ohne Ort.
- Zusätzlich: beim Öffnen der Schnelleingabe schlägt der Standort die nahe Filiale vor (§7).

## 6. Nacharbeit am Mac (neue Oberfläche)

### 6.1 Aufbau
```
┌ Eingang (3) ─┬───────────────── Beleg ──────────────────────────────────┐
│ ● Lidl  47,80│ [Bonbild]   Lidl · Supermarkt · Einkauf          47,80 € │
│   Bäcker 4,80│ (Zeile      Heraklion, Knossou 12 · 12.12. 11:42 · Karte  │
│   Shell 61,20│  wird beim                                                │
│              │  Wählen     14 Positionen sicher ✓  (einblenden)          │
│              │  markiert)                                                │
│              │             ▾ Lebensmittel        2 offen       38,82 €   │
│              │               ? Kokosraspel 250 g        1,49 €           │
│              │                 ΚΑΡΥΔΑ ΤΡΙΜΜΕΝΗ 250G                      │
│              │             ▾ Bekleidung (Vorschlag)            8,98 €    │
│              │               ? Boxershorts ×2           8,98 €           │
│              │                 ΜΠΟΞΕΡ ΑΝΔΡΙΚΟ                            │
│              │                                                           │
│              │   Summe stimmt ✓            [ Buchen  ⏎ ]                 │
└──────────────┴───────────────────────────────────────────────────────────┘
```

### 6.2 Regeln der Oberfläche
- **Eingang links**, Beleg rechts; ein gebuchter Beleg verschwindet, der nächste öffnet sich.
- **Bonbild daneben**; die gewählte Position wird im Bild markiert (Koordinaten liefert die
  Texterkennung auf dem iPhone oder Claude).
- **Kopf zuerst**: Händler, Art, Anlass, Ort – eine Änderung dort belegt alle Positionen neu.
- **Gruppen nach Kategorie**, darin gleiche Produkte als eine Zeile (×n), Originaltext klein darunter.
- **Sichere Positionen eingeklappt**; sichtbar ist nur, was offen oder wahrscheinlich ist.
- **Feste Reihenfolge**: nichts springt; eine verschobene Position erscheint in der Zielgruppe an
  der Stelle des Bons und wird kurz hervorgehoben.
- **Verschieben** per Ziehen, per Kategorie-Wahl oder per Tastatur; Mehrfachauswahl möglich.
- **Tastatur**: ↑/↓ Position, Ziffern bzw. Tippen der Anfangsbuchstaben für die Kategorie,
  `R` umbenennen, `⏎` buchen, `⌫` Position entfernen.
- **Restaurant-Modus**: bei Art „Restaurant/Café/Imbiss“ keine Gruppen, nur Kopf + Positionsliste
  zur Info + Trinkgeld.
- Hinweise statt Fehlerwänden: „Summe weicht um 0,30 € ab – Pfand?“ mit Ein-Klick-Lösung.

## 7. Eingabe am iPhone

### 7.1 Ohne Bon (Schnelleingabe)
1. App öffnen → **Standort schlägt die Filiale vor** („Bäckerei Müller?“), daneben die letzten Händler.
2. Ein Tipp auf den Händler → Kategorie, Konto und **üblicher Betrag** sind vorbelegt.
3. Betrag bestätigen oder ändern → fertig. Ziel: **2 Tipps** für einen Stammeinkauf.

### 7.2 Mit Bon
Scannen → Lesbarkeitsprüfung (vorhanden) → senden. Optional zeigt das iPhone direkt die erkannte
Filiale und Summe zur Bestätigung; die Nacharbeit bleibt am Mac.

### 7.3 Preis-Check im Geschäft
- Suche nach Produkt (Tippen oder später Barcode am Regal).
- Anzeige: letzter Preis **hier**, bester Preis **anderswo**, je mit Datum und Grundpreis.
  ```
  Weizenmehl Type 405, 1 kg
  hier (Lidl Heraklion)   0,89 €   12.12.
  Aldi Neuhof             0,79 €   02.12.   −11 %
  Edeka Neuhof            1,19 €   20.11.
  ```
- Läuft offline aus den eigenen Daten.
- Barcode: Bons tragen selten EAN; die Zuordnung EAN → Produkt wird beim ersten Regal-Scan einmal
  bestätigt und dann gelernt.

## 8. Auswertungen und Statistik

- **Drilldown**: Art des Geschäfts → Händler → Filiale → Kategorie → Produkt, jeweils mit Summe,
  Anteil, Anzahl Besuche, Durchschnittsbon.
- **Karte**: Ausgaben nach Ort (Zuhause, Urlaub, Arbeitsweg), Filter nach Zeitraum.
- **Zeit**: Wochentag, Uhrzeit, Monat; Häufigkeit je Händler.
- **Produkte**: Preisverlauf je Produkt und Händler (Grundpreis), meistgekaufte Produkte,
  **persönliche Teuerung** des eigenen Warenkorbs.
- **Geschäftswechsel**: „Dein Warenkorb der letzten 3 Monate wäre bei Aldi ca. 8 % günstiger“ –
  nur aus tatsächlich gekauften Produkten mit bekannten Preisen in beiden Geschäften.
- **Steuer**: MwSt.-Summen je Satz (falls je gebraucht).

## 9. Daten, Sync, Datenschutz

- Händler, Filialen, Produktstamm und Preise liegen in der Desktop-Budgetdatei
  (`cashcount-budget-desktop.json`), wie heute `receipts[]`; die mobile Ledger-Datei bleibt schlank.
- Für Schnelleingabe und Preis-Check braucht das iPhone einen **Auszug** (Händler, Filialen,
  Produkte mit letzten Preisen). Form und Größe sind in Etappe 5 zu klären.
- Ort und Kaufhistorie verlassen die eigenen Geräte nur über den privaten Sync. An Claude gehen
  weiterhin das Bild und – neu – bekannte Produktnamen als Kontext, keine Orte.

## 10. Umsetzung in Etappen (Vorschlag)

| Etappe | Inhalt | Ergebnis für dich |
|---|---|---|
| 0 | Fehler: Originaltext fehlt, Liste springt | Bon zeigt Originaltext, nichts springt |
| 1 | Datenmodell: Händler, Filiale, Produktstamm, Art des Geschäfts; Buchung je Kategorie; Prompt/Schema erweitert | Belege werden granular gespeichert |
| 2 | Lernsystem mit Vertrauensstufen, Kontext für Claude | sichere Positionen erscheinen nicht mehr |
| 3 | Neue Nacharbeits-Oberfläche am Mac (§6) | 1–3 Klicks je Beleg |
| 4 | Ort: Bon-Adresse, Standort beim Scan, Zuhause | Filialen und Karte |
| 5 | iPhone: Schnelleingabe mit Standort, Auszug der Stammdaten | 2-Tipp-Eingabe ohne Bon |
| 6 | Preis-Check im Geschäft, Grundpreise | Preisvergleich vor Ort |
| 7 | Auswertungen und Statistik (§8) | Drilldown, Karte, Teuerung |

Jede Etappe ist für sich nutzbar und wird einzeln geprüft und am Gerät getestet.

## 11. Offene Entscheidungen
1. **Bestehende Buchungen je Position**: in Buchungen je Kategorie umwandeln oder so lassen?
2. **Automatisches Buchen** sicherer Stammbelege (§4.4): grundsätzlich gewünscht, später einschalten?
3. **Barcode am Regal** (§7.3): in Etappe 6 oder später?
4. **Liste der Geschäftsarten**: feste Liste oder frei erweiterbar?
5. **Kategorien**: reichen die heutigen zwei Ebenen für die gewünschte Granularität?
