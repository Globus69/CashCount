# Ordnungsschema (Zweck · Händler · Ort · Schlagworte) – Umsetzungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Jede Ausgabe lässt sich nach Zweck (COICOP), Geschäftsart, Händler/Ort und Schlagwort auswerten, ohne den bestehenden Kategorienbaum oder das Sync-Format zu brechen.

**Architecture:** Der Kategorienbaum bleibt die feine, persönliche Ebene. Jede Kategorie bekommt ein optionales Feld `coicop` (Abteilung „01“–„13“); der Zweck einer Buchung ergibt sich aus ihrer Kategorie (eigene Angabe, sonst die der Elternkategorie). Händler, Geschäftsarten und Belegpositionen existieren schon im Mac-Kern (`catalog`, `receipts`, `annotations`) und werden nur um Ortsbezug und Zweck ergänzt. Schlagworte kommen als optionales `tags`-Feld an die Buchung, damit das iPhone sie setzen kann.

**Tech Stack:** Vanilla JS (PWA, kein Build), ES-Module im Mac-Kern, `node --test`, Swift (CashCountKit) für das Beleg-Schema.

**Spec:** Beratung im Chat vom 2026-12-12 (Ordnungsschema mit getrennten Merkmalen); kurz gefasst im Abschnitt „Konzept“ unten. Datenmodell-Grundlagen: [docs/KONZEPT.md](../KONZEPT.md), [docs/receipts/DATENMODELL.md](../receipts/DATENMODELL.md), [docs/import/DATENMODELL.md](../import/DATENMODELL.md).

## Konzept (verbindlich für alle Tasks)

| Merkmal | Hängt an | Quelle/Standard | Status heute |
|---|---|---|---|
| Zweck | Kategorie (`coicop`) → Buchung, Belegposition | COICOP 2018, 13 Abteilungen | fehlt |
| Geschäftsart | Händler (`storeTypeId`) | `STORE_TYPES` in `desktop/core/catalog.mjs`, ergänzt um OSM-Tag | vorhanden (ohne OSM) |
| Händler | Beleg (`merchantId`), Ort (`placeIds`) | `catalog.merchants` | vorhanden, ohne Ortsbezug |
| Ort | Buchung (`place`, iPhone-GPS) | `src/js/places.js` | vorhanden |
| Schlagworte | Buchung (`tags`) und Notiz am Mac (`annotations.tags`) | frei (Boot, Urlaub 2026 …) | nur am Mac |
| Warenart / Artikel | Belegposition (`product`, `categoryId`) | Produktkatalog | vorhanden |

Entscheidungen:
- **Kein Umbau des Baums.** Bestehende Kategorien-IDs bleiben, die Spalten (Einkauf, Boot, Sonstiges) auch. „Boot“ bleibt erlaubt, die Auswertung nach Zweck läuft über `coicop`, die nach Lebensbereich über Schlagworte.
- **Ein Händler hat genau eine Hauptgeschäftsart.** Gemischte Händler (Lidl) brauchen keine zweite: Der Zweck kommt aus den Positionen.
- **Kein Sprung von `meta.version`** (bleibt 2). Nur optionale, tolerante Felder (siehe docs/import/DATENMODELL.md:135, :437).

## Global Constraints

- Geldbeträge nur als Integer in Cent (`amountCents`); IDs UUID-Strings; Datum `YYYY-MM-DD`.
- Kein Framework, kein Build-Step.
- `meta.version` bleibt `2`; neue Felder sind optional, fehlende Felder sind gültig.
- COICOP-Codes sind Strings mit zwei Ziffern: `"01"` … `"13"`.
- `tags`: höchstens 12 je Buchung, je 1–40 Zeichen, getrimmt, ohne Dubletten (Vergleich `toLocaleLowerCase('de-DE')`).
- Neue ausgelieferte PWA-Datei → in `APP_SHELL` von `src/service-worker.js` aufnehmen und `CACHE_VERSION` erhöhen (heute `cashcount-v18`); `desktop/release/mobile-sources.json` nachziehen.
- COICOP-Tabelle doppelt: iPhone `src/js/coicop.js`, Mac-Kern `desktop/core/coicop.mjs` (eigene Kopie, weil `build-mac.sh` nichts aus `src/` mitnimmt; ein Test prüft die Gleichheit). Der Mac-Kern importiert nie aus `src/`.
- Reihenfolge der Umsetzung: Task 1 → 2 → 3 → 4 → 6 → 5 (mit Gerätetest). Danach Belege-Etappe 2.
- `syncConfigCategories` verändert bestehende Kategorien nie (ITERATION.md:170). Das Nachtragen von `coicop` ist eine eigene Funktion, die nur fehlende Felder setzt.
- Vor jedem Commit: `cd desktop && npm test`; bei Swift-Änderung zusätzlich `cd desktop/native/CashCountKit && swift test`; am Ende `cd desktop && ./scripts/verify-release.sh` → `STATUS=PASS`.

## Review Focus

1. **Ein älteres Gerät verliert neue Felder:** Sync ist „ganzer Stand gewinnt“. Ein Mac-Kern, dessen Validator `coicop`/`tags` ablehnt, würde den ganzen Ledger verwerfen. → Task 2 prüft, dass der Kern beide Felder annimmt und beim Speichern behält.
2. **Kategorie ohne Zweck:** Die Auswertung muss „Ohne Zweck“ als eigene Zeile zeigen, nicht verschlucken. → Test in Task 4.
3. **Kind ohne, Eltern mit Zweck:** Das Kind erbt. → Test in Task 1.
4. **Schlagworte in anderer Schreibweise** („Boot“ und „boot “): als eines zählen. → Test in Task 5.
5. **Einnahmen und Umbuchungen** gehören nicht in die Zweck-Auswertung. → Test in Task 4.

---

### Task 1: COICOP-Tabelle und Zweck-Auflösung

**Files:**
- Create: `src/js/coicop.js` (gleiches Modulmuster wie `src/js/places.js`: IIFE, globales `Coicop`, `module.exports` für Node)
- Create: `desktop/core/coicop.mjs` (ES-Modul, gleiche 13 Einträge und Funktionen; Exporte `COICOP_DIVISIONS`, `isCoicopCode`, `coicopName`, `purposeOf`)
- Modify: `src/service-worker.js:5-23` (Datei in `APP_SHELL`, `CACHE_VERSION` → `cashcount-v19`), `src/index.html`, `src/kategorien.html` (Script-Tag vor `db.js`), `desktop/release/mobile-sources.json`
- Test: `desktop/tests/coicop.test.mjs`

**Interfaces:**
- Produces:
  - `Coicop.DIVISIONS: ReadonlyArray<{code: string, name: string}>`. Genau diese 13 Einträge:
    `01` Nahrungsmittel & alkoholfreie Getränke · `02` Alkohol & Tabak · `03` Bekleidung & Schuhe · `04` Wohnen & Energie · `05` Hausrat & Haushaltsführung · `06` Gesundheit · `07` Verkehr · `08` Information & Kommunikation · `09` Freizeit, Sport & Kultur · `10` Bildung · `11` Gaststätten & Beherbergung · `12` Versicherungen & Finanzdienste · `13` Körperpflege & Sonstiges
  - `Coicop.isCode(value: unknown): boolean`
  - `Coicop.nameOf(code: string): string | null`
  - `Coicop.purposeOf(categoryId: string, categories: Array<{id, parentId?, coicop?}>): string | null` gibt die eigene Angabe zurück, sonst die der Elternkategorie, sonst `null`.

- [ ] **Step 1: Write the failing test** `desktop/tests/coicop.test.mjs` (Laden wie in `places.test.mjs:7` per `createRequire`):
  - `DIVISIONS hat 13 Einträge, Codes "01".."13" in Reihenfolge`
  - `isCode`: `"09"` → true; `"9"`, `"14"`, `9`, `null` → false
  - `purposeOf erbt vom Elternteil`: Kategorien `[{id:'p',coicop:'01'},{id:'k',parentId:'p'}]` → `purposeOf('k', …) === '01'`
  - `purposeOf: eigene Angabe schlägt Elternteil`: Kind `coicop:'03'` → `'03'`
  - `purposeOf ohne Angabe und unbekannte ID` → `null`
  - `Mac-Kopie gleich iPhone-Tabelle`: `COICOP_DIVISIONS` aus `desktop/core/coicop.mjs` deepEqual `Coicop.DIVISIONS`; `purposeOf` beider Module liefert für die Fälle oben dasselbe
- [ ] **Step 2:** `node --test desktop/tests/coicop.test.mjs`. Erwartung: FAIL (Modul fehlt).
- [ ] **Step 3:** `src/js/coicop.js` und `desktop/core/coicop.mjs` umsetzen. Eltern-Rekursion höchstens 2 Ebenen; ungültige `coicop`-Werte gelten als fehlend.
- [ ] **Step 4:** Den Test erneut ausführen → PASS. Danach `cd desktop && npm test`, auch `mobile-offline.test.mjs` grün (neuer Shell-Eintrag).
- [ ] **Step 5: Commit** `feat(kategorien): COICOP-Tabelle und Zweck-Auflösung`

### Task 2: Datenmodell nimmt `coicop` und `tags` an (Mac-Kern + PWA-Import)

**Files:**
- Modify: `desktop/core/model.mjs:205-211` (Kategorie: optional `coicop` prüfen), `desktop/core/model.mjs:219-270` (Buchung: optional `tags` prüfen), `src/js/db.js` (`validateRecords`: `tags` prüfen, falls vorhanden)
- Test: `desktop/tests/model.test.mjs`, `desktop/tests/sync.test.mjs`

**Interfaces:**
- Consumes: `isCoicopCode` aus `desktop/core/coicop.mjs` (Task 1)
- Produces: gültige Ledger-Felder `categories[].coicop?: string` und `transactions[].tags?: string[]`; Fehlercodes `ENUM` (ungültiger Code), `ARRAY` (mehr als 12 Schlagworte oder Nicht-Array), `STRING` (leeres oder zu langes Schlagwort), `DUPLICATE` (Schlagwort doppelt bei Vergleich in Kleinschreibung)

- [ ] **Step 1: Failing tests** in `model.test.mjs`:
  - `Kategorie mit coicop "09" ist gültig`; `Kategorie mit coicop "99" → Fehler ENUM`
  - `Buchung mit tags ["Boot","Urlaub 2026"] ist gültig`; 13 Schlagworte → `ARRAY`; `["Boot","boot"]` → `DUPLICATE`; `[""]` → `STRING`
  - in `sync.test.mjs`: `coicop und tags überstehen parseLedger → serialisieren → parseLedger unverändert`
- [ ] **Step 2:** `cd desktop && npm test`. Erwartung: die neuen Tests schlagen fehl (bzw. die Fehlerfälle werden nicht erkannt).
- [ ] **Step 3:** Der Kern prüft Kategorien und Buchungen schon heute ohne Feld-Allowlist (`model.mjs:205-270`), `coicop` und `tags` werden also bereits toleriert. Hier kommen nur Wertprüfungen dazu. Der Swift-Speicher prüft das Ledger nur grob und braucht keine Änderung. Prüfungen mit den vorhandenen Helfern (`optional`, `enumValue`, `array`, `fail`) ergänzen. Den Mac-Code, der Kategorien neu baut (`desktop/core/entries.mjs`: `addEntryCategory`, `renameEntryCategory`), darauf prüfen, dass er unbekannte Felder per Spread behält. Falls nicht: Spread ergänzen und testen (`renameEntryCategory behält coicop`).
- [ ] **Step 4:** `cd desktop && npm test` → PASS.
- [ ] **Step 5: Commit** `feat(modell): optionale Felder coicop (Kategorie) und tags (Buchung)`

### Task 3: Zweck pflegen (PWA + Mac) und Startwerte

**Files:**
- Modify: `src/js/config.js:58-91` (jeder Eintrag von `categoryTree` bekommt `coicop`: Lebensmittel `01`, Haushalt `05`, Kleidung `03`, Sonstiges ohne, Boot/Energie und Boot/Technik `09`, Geschenk `13`)
- Modify: `src/js/db.js` (neue Funktion `fillMissingCoicop(config)` am Ende von `ensureSeed`, nach `syncConfigCategories`)
- Modify: `src/js/app.js:1041-1120` (Kategorie-Dialog: Auswahl „Zweck“ mit „— ohne —“ + 13 Abteilungen; `saveCat` schreibt `coicop` oder entfernt das Feld)
- Modify: `src/js/catconfig.js`, `src/kategorien.html` (gleiche Auswahl im Editor)
- Modify: `desktop/ui/categories-ui.mjs` (gleiche Auswahl am Mac)
- Test: `desktop/tests/categories-ui.test.mjs`, neuer Test `desktop/tests/mobile-coicop-seed.test.mjs`

**Interfaces:**
- Consumes: iPhone `Coicop.DIVISIONS`, `Coicop.isCode`; Mac (`categories-ui.mjs`) `COICOP_DIVISIONS`, `isCoicopCode` aus `desktop/core/coicop.mjs` (Task 1)
- Produces: `DB.fillMissingCoicop(config): Promise<number>` setzt `coicop` nur bei Kategorien ohne das Feld, abgeglichen wie in `syncConfigCategories` (Name + Spalte bzw. Elternteil). Rückgabe: Anzahl geänderter Kategorien.

- [ ] **Step 1: Failing tests:**
  - `mobile-coicop-seed.test.mjs` mit der Kategorie-Abgleichslogik als reine Funktion `matchConfigCoicop(categories, config) → Array<{id, coicop}>` (in `db.js` exportiert und von `fillMissingCoicop` genutzt):
    - Bäcker unter Lebensmittel ohne `coicop` → `{id, coicop:'01'}`
    - Kategorie mit vorhandenem `coicop:'11'` → keine Änderung
    - archivierte Kategorie → keine Änderung
  - `categories-ui.test.mjs`: Speichern mit Zweck „09“ setzt `coicop:'09'`; mit „— ohne —“ fehlt das Feld.
- [ ] **Step 2:** `cd desktop && npm test` → neue Tests FAIL.
- [ ] **Step 3:** Umsetzen. Im Dialog steht der geerbte Zweck als Hinweis („erbt: Freizeit“), wenn die Kategorie selbst keinen hat.
- [ ] **Step 4:** `cd desktop && npm test` → PASS. PWA kurz im Browser prüfen (`cd src && python3 -m http.server 8080`): Kategorie bearbeiten → Zweck wählen → speichern → neu laden → Wert bleibt.
- [ ] **Step 5: Commit** `feat(kategorien): Zweck (COICOP) in PWA und Mac pflegen`

### Task 4: Auswertung nach Zweck (Mac)

> Seit B1.7 trägt jede Belegbuchung die Kategorie ihrer Gruppe; die Zählung je Buchung braucht keinen Umbau.

**Files:**
- Modify: `desktop/core/analytics.mjs` (neue Funktionen neben `summarizeAnnotationBreakdowns`, Zeile 115)
- Modify: `desktop/ui/analytics-ui.mjs` (neuer Abschnitt „Nach Zweck“)
- Test: `desktop/tests/analytics.test.mjs`

**Interfaces:**
- Consumes: `purposeOf`, `coicopName` aus `desktop/core/coicop.mjs` (Task 1)
- Produces:
  - `summarizeByPurpose(data, { month, asOfDate }) → Array<{code: string|null, name: string, totalCents: number, count: number}>`, absteigend nach `totalCents`; `code:null` heißt „Ohne Zweck“.

- [ ] **Step 1: Failing tests:**
  - `summarizeByPurpose summiert Kinder über den Zweck der Eltern`: Bäcker 300 + Supermarkt 1200 (Elternteil `01`) → `{code:'01', totalCents:1500, count:2}`
  - `Ausgabe ohne Zweck landet in "Ohne Zweck"`
  - `Einnahmen und Umbuchungen zählen nicht`
  - `Belegbuchung mit mehreren Positionsgruppen zählt je Buchung nach deren Kategorie`
- [ ] **Step 2:** `cd desktop && npm test` → FAIL.
- [ ] **Step 3:** Umsetzen. Zeitraum und Filter wie in `summarizeAnnotationBreakdowns`.
- [ ] **Step 4:** `cd desktop && npm test` → PASS.
- [ ] **Step 5: Commit** `feat(auswertung): Ausgaben nach Zweck`

### Task 5: Händler kennt seine Orte, Auswertung nach Geschäftsart, Schlagworte vom iPhone

**Files:**
- Modify: `desktop/core/catalog.mjs` (`STORE_TYPES` je Eintrag um `osm` ergänzen, z. B. `bakery` → `shop=bakery`, `restaurant` → `amenity=restaurant`, `gasstation` → `amenity=fuel`; Merchant optional `placeIds: string[]` (≤50); neue Funktionen)
- Modify: `placeIds` in allen drei Händler-Allowlists: `desktop/core/sync.mjs:133`, `desktop/core/model.mjs:670`, `desktop/native/Storage.swift:311` (`validateCatalog`; je Eintrag nicht leerer String, höchstens 50)
- Modify: `desktop/core/analytics.mjs`, `desktop/ui/analytics-ui.mjs` (Abschnitt „Nach Geschäftsart“)
- Modify: `desktop/core/expenses.mjs:52` (`annotationForTransaction`: `tx.tags` und `annotation.tags` vereinen)
- Modify: `desktop/ui/receipts-ui.mjs` bzw. die Händleransicht (Knopf „Ort diesem Händler zuordnen“)
- Modify: `src/js/app.js` (Erfassung: Feld „Schlagworte“ mit Chips der zuletzt benutzten), `src/js/exporter.js:12-39` (CSV-Spalte `Schlagworte`, durch `, ` getrennt)
- Create: `src/js/tags.js` (Modulmuster wie `places.js`; in `APP_SHELL`, `CACHE_VERSION` erneut erhöhen, `mobile-sources.json` nachziehen)
- Test: `desktop/native/Tests/main.swift` (Händler mit `placeIds` wird gespeichert; 51 Einträge → abgewiesen), `desktop/tests/catalog.test.mjs`, `desktop/tests/analytics.test.mjs`, `desktop/tests/expenses.test.mjs`, neuer Test `desktop/tests/mobile-tags.test.mjs`

**Interfaces:**
- Produces:
  - `linkPlaceToMerchant(data, merchantId: string, placeId: string) → data` (rein wie alle Funktionen in `catalog.mjs`: gibt die geänderten Daten zurück; idempotent; entfernt die `placeId` bei einem anderen Händler)
  - `merchantForTransaction(data, tx): Merchant | null`: zuerst über `tx.place.id` in `placeIds`, dann über `findMerchant` mit `tx.place.name`
  - `Tags.normalize(input: string | string[]): string[]` in `src/js/tags.js`: trennt Text an Kommas, trimmt, entfernt Leere und Dubletten (Kleinschreibung `de-DE`, erste Schreibweise gewinnt) und begrenzt auf 12 Einträge zu je höchstens 40 Zeichen.
  - `summarizeByStoreType(data, { month, asOfDate }) → Array<{storeTypeId: string|null, name: string, totalCents: number, count: number}>` in `analytics.mjs`. Der Händler wird über `merchantForTransaction` bestimmt, bei Belegbuchungen über `receipts[].merchantId`. `null` heißt „Unbekannt“.

- [ ] **Step 1: Failing tests:**
  - `catalog.test.mjs`: `linkPlaceToMerchant verschiebt einen Ort vom alten zum neuen Händler`; `merchantForTransaction findet über placeId vor Name`
  - `mobile-tags.test.mjs`: `Tags.normalize(" Boot, boot ,Urlaub 2026,,") → ["Boot","Urlaub 2026"]`; 15 Einträge → 12
  - `analytics.test.mjs`: `summarizeByStoreType`: Buchung mit `place.id`, der einem Händler mit `storeTypeId:'bakery'` zugeordnet ist → Zeile „Bäckerei“; Buchung ohne Händler → „Unbekannt“
  - `expenses.test.mjs`: `annotationForTransaction vereint tx.tags ["Boot"] und annotation.tags ["boot","Werft"] → ["Boot","Werft"]`
- [ ] **Step 2:** `cd desktop && npm test` → FAIL.
- [ ] **Step 3:** Umsetzen. Die PWA speichert `tags` nur, wenn das Array nicht leer ist.
- [ ] **Step 4:** `cd desktop && npm test` → PASS. PWA im Browser: Ausgabe mit Schlagwort erfassen, CSV exportieren, die Spalte ist vorhanden.
- [ ] **Step 5: Commit** `feat(händler): Orte am Händler, Schlagworte bei der Erfassung`

### Task 6: Beleg-Positionen bekommen einen Zweck-Vorschlag

**Files:**
- Modify: `desktop/native/CashCountKit/Sources/CashCountKit/ClaudeReceiptExtractor.swift` (`schema`, Position: optional `coicop` als Enum `"01"`…`"13"`; `prompt`: ein Satz, dass der Code die COICOP-Abteilung des Artikels ist; `RawPosition` um `coicop: String?`)
- Modify: `desktop/native/CashCountKit/Sources/CashCountKit/ReceiptModels.swift` (`ExtractedPosition` um `coicop: String?`)
- Modify: `desktop/native/Receipts.swift:275` (`ReceiptService.dictionary` reicht `coicop` weiter wie `categoryHint`)
- Modify: `coicop` in allen drei Positions-Allowlists: `desktop/core/model.mjs`, `desktop/core/sync.mjs:157`, `desktop/native/Storage.swift:149` (`positionAllowed`); Wert muss ein gültiger Code sein
- Modify: `desktop/ui/receipts-ui.mjs` (Vorschlagskette und Merker `categorySource` um `'purpose'`)
- Test: `desktop/native/CashCountKit/Tests/CashCountKitTests/ClaudeReceiptExtractorTests.swift`, `desktop/native/Tests/main.swift`, `desktop/tests/receipts-ui.test.mjs`, `desktop/tests/receipts-model.test.mjs`

**Interfaces:**
- Consumes: `purposeOf`, `isCoicopCode` aus `desktop/core/coicop.mjs` (Task 1)
- Produces: `categoryForPurpose(data, coicop: string, type = 'expense') → string | null` in `desktop/core/receipts.mjs`: erste nicht archivierte Blatt-Kategorie passender Art, deren `purposeOf` gleich `coicop` ist (Reihenfolge `order`); ungültiger Code → `null`.
- Vorschlagskette im Prüfbildschirm (fest seit B1.5/B1.6, nur ein Glied kommt dazu): Produktstamm → `categoryHint` → Gelerntes (`suggestReceiptCategory`) → **Zweck (`categoryForPurpose`, `categorySource:'purpose'`)** → Vorgabe der Geschäftsart (`defaultCategoryFor`). `suggestReceiptCategory` bleibt unverändert.

- [ ] **Step 1: Failing tests:**
  - Swift: `testSchemaPositionHasCoicopEnum` (13 Werte), `testDecodesPositionCoicop`; in `desktop/native/Tests/main.swift`: Beleg mit Position `coicop:"13"` wird gespeichert, `coicop:"99"` abgewiesen, `dictionary` enthält `coicop`
  - JS `receipts-model.test.mjs`: Position mit `coicop` übersteht Speichern und Sync; ungültiger Code → Fehler
  - JS `receipts-ui.test.mjs`: Lidl-Bon (Geschäftsart `discounter`, Vorgabe „Lebensmittel“), Position „Duschgel“ ohne Gelerntes mit `coicop:"13"` → Kategorie mit Zweck 13, `categorySource:'purpose'`; dieselbe Position mit gelernter Kategorie → `'learned'`; ohne `coicop` → Vorgabe der Geschäftsart
- [ ] **Step 2:** `cd desktop/native/CashCountKit && swift test`, `desktop/native/test-headless.sh`, `cd desktop && npm test` → neue Tests FAIL.
- [ ] **Step 3:** Umsetzen.
- [ ] **Step 4:** Dieselben drei Befehle → alle PASS.
- [ ] **Step 5: Commit** `feat(belege): Zweck-Vorschlag je Position`

### Abschluss

- [x] `cd desktop && ./scripts/verify-release.sh` → `STATUS=PASS` (12.12.2026)
- [x] ITERATION.md: Abschnitt „Ordnungsschema“ mit Verweis auf diese Datei; docs/KONZEPT.md: Felder `coicop`, `tags`, `placeIds` im Datenmodell nachtragen
- [ ] Gerätetest auf dem iPhone (Stefan): Schlagwort erfassen → Sync → Mac zeigt es in „Nach Zweck“ bzw. bei den Schlagworten

## Bewusst nicht enthalten

- Kein MCC: Der Revolut-Export liefert keinen (siehe `desktop/core/statements/normalize.mjs:33-44`).
- Keine OpenStreetMap-Abfrage aus der App (wäre ein externer Dienst mit Standortdaten). Das Feld `osm` ist nur eine Zuordnung für später.
- Keine zweite Geschäftsart je Händler und keine COICOP-Ebenen unterhalb der Abteilung. Beides lässt sich nachrüsten, wenn die Auswertung es verlangt.
