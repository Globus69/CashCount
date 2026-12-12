# Prüfung: Umsetzungsplan Ordnungsschema gegen Code, Belege-Konzept und TODO

Stand: 12.12.2026 · geprüft: [UMSETZUNGSPLAN-2026-12-12.md](UMSETZUNGSPLAN-2026-12-12.md) (Ordnungsschema)
gegen den Code nach Commit `87daf15`, [receipts/KONZEPT-LERNEN-NACHARBEIT-2026-12-12.md](receipts/KONZEPT-LERNEN-NACHARBEIT-2026-12-12.md),
[receipts/UMSETZUNGSPLAN-2026-12-12.md](receipts/UMSETZUNGSPLAN-2026-12-12.md) (Etappen B0–B7) und `desktop/core/todo.mjs`.
Nur lesend geprüft, nichts umgesetzt.

## Ausgangslage

- Etappe 0 und B1.1–B1.7 sind im Code (Commits bis `87daf15`), Abnahme am Gerät offen.
- Der neue Plan setzt `catalog` (Händler, Geschäftsarten, `STORE_TYPES`), `receipts[].merchantId`
  und die Buchung je Kategorie bereits voraus – das ist jetzt erfüllt.

## Bestätigt (Plan stimmt mit dem Code)

- `src/js/places.js` existiert (IIFE-Muster), `desktop/tests/places.test.mjs` lädt per `createRequire`.
- `CACHE_VERSION = 'cashcount-v18'` in `src/service-worker.js`.
- `summarizeAnnotationBreakdowns` steht in `desktop/core/analytics.mjs:115`; `annotationForTransaction`
  in `desktop/core/expenses.mjs:52`; `annotations.tags` wird am Mac schon ausgewertet.
- Review-Fokus 1 (älteres Gerät verwirft neue Felder): Der Mac-Kern prüft Kategorien und Buchungen
  ohne Feld-Allowlist (`model.mjs:205–270`) – unbekannte Felder wie `coicop`/`tags` werden heute schon
  toleriert. Die neuen Prüfungen in Task 2 müssen also nur Werte prüfen, nicht freischalten.
- `renameEntryCategory` (`entries.mjs:94`) ändert nur `name` am vorhandenen Objekt – `coicop` bleibt erhalten.

## Abweichungen und Lücken im Plan (vor der Umsetzung korrigieren)

1. **Task 5, `placeIds` am Händler – Dateien fehlen.** Der Händler wird an drei Stellen mit
   Feld-Allowlist geprüft: `desktop/core/sync.mjs:133` (im Plan), aber auch
   `desktop/core/model.mjs:670` (`rows(c.merchants, …, ['id','name','storeTypeId','aliases'])`) und
   `desktop/native/Storage.swift` (`validateCatalog`, ~Zeile 291–320). Ohne diese beiden würde ein
   Händler mit `placeIds` als ungültig abgewiesen (Mac-Speicher und Journal). → In Task 5 ergänzen,
   inkl. Swift-Test in `desktop/native/Tests/main.swift`.
2. **Task 5, Funktionssignatur.** `linkPlaceToMerchant(data, …): void` passt nicht zu `catalog.mjs`
   (alle Funktionen rein, geben `data` zurück). → `linkPlaceToMerchant(data, merchantId, placeId) → data`.
3. **Task 6, `suggestReceiptCategory`.** Steht nicht mehr bei Zeile 360 und wurde in B1.7 umgebaut
   (lernt aus Belegpositionen + alten Einzelbuchungen). Außerdem hat der Prüfbildschirm seit B1.5/B1.6
   eine feste Reihenfolge: Produktstamm → `categoryHint` → Lernen → Vorgabe-Kategorie der Geschäftsart.
   → Der COICOP-Vorschlag gehört **zwischen Lernen und Vorgabe der Geschäftsart** (Lidl: Vorgabe
   „Lebensmittel“, aber Position „Duschgel“ mit `coicop 13` soll nicht Lebensmittel werden).
   Merker `categorySource` in `receipts-ui.mjs` um `'purpose'` erweitern.
4. **Task 6, Swift.** Die Positionsstruktur heißt `RawPosition` (bzw. `ExtractedPosition`), nicht
   `Position`; `ReceiptService.dictionary` in `desktop/native/Receipts.swift` muss `coicop` weiterreichen;
   Belegposition in `model.mjs`, `sync.mjs` und `Storage.swift` (Allowlists `positionAllowed`) um `coicop`
   erweitern, sonst wird der gespeicherte Beleg abgewiesen. Fehlt im Plan.
5. **Task 4, Belegbuchungen.** Seit B1.7 trägt eine Belegbuchung die Kategorie ihrer Gruppe – der Test
   „Belegbuchung mit mehreren Positionsgruppen zählt je Buchung nach deren Kategorie“ ist damit richtig;
   alte Einzelbuchungen zählen ebenso je Buchung. Kein Umbau nötig.
6. **Task 1/2, Laden des PWA-Moduls im Mac-Kern.** `createRequire('../../src/js/coicop.js')` im
   Kern (`desktop/core`) ist neu: Bisher importiert der Kern nichts aus `src/`. Geprüft:
   `desktop/scripts/build-mac.sh` kopiert nichts aus `src/` in die App – das Modul fehlte in der
   gebauten Mac-App (Tests wären grün, die App bricht). Alternative: kleine Kopie der 13 Codes als
   `desktop/core/coicop.mjs` mit Gleichheitstest gegen `src/js/coicop.js`. **Empfehlung: Alternative.**
7. **Schlagworte vom iPhone – Swift-Speicher.** `tags` an Buchungen: Der Swift-Speicher prüft das
   Ledger nur grob (`walk`); kein Hindernis. Die PWA `db.js` `validateRecords` (`src/js/db.js:312`)
   muss `tags` annehmen (im Plan genannt).

## Überschneidungen mit dem Belege-Plan (B0–B7)

| Neuer Plan | Belege-Plan | Empfehlung |
|---|---|---|
| Task 5 Händler kennt Orte (`placeIds`, iPhone-Ort) | Etappe 4 Ort: `branches[]` (Filiale mit Adresse, Geopunkt, Umkreis), B4.2–B4.4 | **Zusammenführen:** `placeIds` ist der einfache Anfang von B4.4 („Filiale aus Ort wiedererkennen“). Später werden aus `placeIds` Filialen. Etappe 4 entsprechend kürzen. |
| Task 4/5 Auswertung nach Zweck und Geschäftsart | Etappe 7 B7.1 Drilldown Art → Händler → Filiale → Kategorie → Produkt; Frage **F5** (zwei Kategorie-Ebenen) | **F5 ist mit COICOP beantwortet** (Zweck als zweite Achse statt tieferer Baum). B7.1 baut auf `summarizeByPurpose`/`summarizeByStoreType` auf. |
| Task 6 Zweck-Vorschlag je Position | Etappe 2 B2.1–B2.4 (Lernen, Vertrauensstufen, Kontext an Claude) | Task 6 vor B2.2 einplanen; COICOP ist eine Vertrauensquelle der Stufe „wahrscheinlich“. |
| Task 5 `STORE_TYPES` + `osm` | B1.4 (fertig, 23 Arten) | Nur Feld ergänzen; Swift-Liste `ClaudeReceiptExtractor.storeTypeList` bleibt unverändert (Gleichheitstest auf IDs besteht). |
| Schlagworte (`tags`) | Belege-Konzept „Anlass“ im Kopf (§6) | Anlass = Schlagwort. Im Prüfbildschirm später ein Feld „Anlass/Schlagworte“ für alle Gruppenbuchungen. |

## Reihenfolge-Vorschlag

1. Task 1 (mit Korrektur 6) → 2 → 3 → 4: reiner Zweck-Strang, unabhängig von Belegen.
2. Task 6 (mit Korrekturen 3 und 4): nutzt den neuen Prüfbildschirm.
3. Task 5 (mit Korrekturen 1 und 2): berührt PWA, Sync und Swift – zuletzt, mit Gerätetest.
4. Danach Belege-Etappe 2, dann Etappe 3; Etappe 4 auf Filialen aus `placeIds` umplanen.

## Offene Fragen an Stefan (einzeln stellen)

- ~~Korrektur 6~~ **Entschieden 12.12. (Stefan): A** – eigene Kopie `desktop/core/coicop.mjs`, Gleichheitstest gegen `src/js/coicop.js`.
- Etappe 4 auf `placeIds` umplanen (empfohlen) oder beide Wege getrennt lassen?
