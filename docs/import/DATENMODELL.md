# Datenmodell für den Revolut-CSV-Import (CashCount, Mac)

**Stand:** 2026-12-11 · **Zweig:** `revolut-import` · **Status: freigegeben am 2026-12-11 — P1–P5 umgesetzt**
**Vorgänger:** `desktop/CONTRACT.md`, `desktop/SYNC.md`, `desktop/UI-CONTRACT.md`
**Bezug:** Auftrag „Revolut-CSV-Import mit Zuordnung zu wiederkehrenden Zahlungen" (Paket P1–P8)

> **Dieses Dokument ist die Freigabevoraussetzung.** Es begründet, **wo** jedes neue Feld liegt
> (mobiles Ledger vs. Desktop-Datei) und **warum**. Erst nach deiner Freigabe wird P1 gebaut.

---

## 1. Kurzfassung der Entscheidungen

| # | Frage | Entscheidung | Fundstelle der Begründung |
|---|---|---|---|
| E1 | Import-Provenienz einer Buchung | `transactions[].import` → **mobiles Ledger** | Abschnitt 4.1 |
| E2 | Vertragsdaten (Versicherung, Abo, …) | **`recurring[]` erweitern** → mobiles Ledger | Abschnitt 4.2 |
| E3 | Zuordnungsregeln | `importRules[]` → **Desktop-Datei** (nicht Ledger) | Abschnitt 4.3 |
| E4 | Import-Batch / Rückgängig | Batch-ID lebt **in** `import.batchId`, `createdFrom` → **keine eigene Liste** | Abschnitt 4.4 |
| E5 | Intervall „quartalsweise / halbjährlich" | `interval`-Enum **erweitern** (nicht `intervalMonths`) | Abschnitt 5.1 |
| E6 | Doppelbuchung durch die iPhone-Materialisierung | optionales Flag `autoBook: false` → **eine** Zeile in `src/js/app.js` | Abschnitt 5.2 |
| E7 | Regeln top-level oder in `budget` | **top-level** neben `annotations` (Preis: 7 Stellen) | Abschnitt 5.4 |
| E8 | Dezimalwerte aus der CSV | **eigener** Parser, nicht `parseEuroCents` | Abschnitt 5.5 |
| E9 | Kontakte | **keine** — Empfänger bleiben normalisierter Text | Abschnitt 5.6 |
| E10 | Mehrere Währungen in einer Datei | **je Währung ein Konto**; der Adapter meldet die Währungen, es wird nie umgerechnet | Abschnitt 7.3 |

---

## 2. Ausgangslage: was der Bestand heute kann

Diese Belege tragen die Begründung. Jede Aussage ist am Quelltext geprüft.

### 2.1 Das Ledger ist auf Record-Ebene tolerant, auf Wurzel-Ebene nicht

| Ebene | Verhalten | Beleg |
|---|---|---|
| Ledger-**Wurzel** | **Whitelist** → ein siebter Abschnitt wird abgewiesen | `desktop/core/model.mjs:124` (Allowlist `ledgerKeys` `model.mjs:104`) |
| Ledger-**Record** (`transactions[]`, `recurring[]`) | **tolerant** — unbekannte Felder werden akzeptiert **und erhalten** | `model.mjs:131` (kein `fields()` je Record), `model.mjs:89-102` (`clone` kopiert alle eigenen Keys) |
| Vertrag | „Unbekannte Felder in Ledger-Datensätzen bleiben erhalten." | `desktop/CONTRACT.md:3` |
| Testbeleg | Fremdfeld `importedId: 'unchanged'` übersteht die Normalisierung | `desktop/tests/model.test.mjs:24`, `:77-78` |
| Testbeleg | „unbekannte harmlose Ledger-Metadaten blockieren keinen gültigen Bestand" | `desktop/tests/acceptance/mobile-v2.test.mjs:120` |

**Folgerung:** Ein optionales Feld auf `transactions[]` und Zusatzfelder auf `recurring[]`
sind **ohne Strukturumbau** moeglich. Ein neuer **Top-Level-Abschnitt** im Ledger waere es nicht.

### 2.2 Die PWA reicht neue Felder verlustfrei durch (Gegentest)

| Punkt | Beleg |
|---|---|
| Import legt den Record **verbatim** an | `src/js/db.js:310` — `const value = { ...row };` (Spread, kein Feldfilter) |
| Bearbeiten **mutiert in place** | `src/js/app.js:898-903` — `t.amountCents = cents; …` am geladenen Record, dann `putTransaction(t)` |
| Export liefert **vollständige** Records | `src/js/db.js:264` — `transactions: await listTransactions()` |
| Ledger-Version bleibt 2 | `src/js/db.js:280`; **Achtung:** `db.js:321` — eine unbekannte Version löst stillschweigend `ensureSeed` (Re-Seeding) aus |

> **Korrektur zu einer zwischenzeitlichen Fehleinschätzung:** Die Sorge, desktopseitig ergänzte
> Felder überlebten keinen mobilen Push, ist **nicht** belegt. Der Gegen-Test zeigt: Import per
> Spread, Edit in place, Export vollständig ⇒ ein Feld auf `transactions[]` übersteht den
> Round-Trip iPhone ↔ Mac. Der bestehende Integrationstest
> `desktop/tests/integration/mobile-categories.test.mjs:45` prüft genau das für `place`.

**Nicht verlustfrei (Anzeige/Export, kein Datenverlust im Sync-Pfad):**
`src/js/exporter.js:26` (CSV-Export mit fester 6-Spalten-Liste) und `src/js/app.js:385`
(Suche prüft nur `note`, `place?.name`, Kategorie, Konto).

### 2.3 Die Desktop-Datei weist Top-Level ab, kennt aber das „leere Liste"-Muster

| Punkt | Beleg |
|---|---|
| Desktop-Root-Whitelist | `model.mjs:229` — Allowlist `budgetDesktopVersion, ledger, budget, plans, goals, envelopes, refunds, annotations` |
| Budget-Gruppen-Whitelist | `model.mjs:244` — `copyArea(raw.budget, d.budget, 'budget', ['months','templates','carryovers','calibrations','areas','allocations'])` |
| Schreibgrenze der Datei | `desktop/core/sync.mjs:40` — `budgetPart` = `budget, plans, goals, envelopes, refunds, annotations` |
| Struktur-Prüfung der Datei | `sync.mjs:71-162` (`validateBudgetStructure`) |
| **Leere-Liste-Muster** | `sync.mjs:33-38` — `OPTIONAL_BUDGET_LISTS = ['areas','allocations']`; leere Listen werden **weder geschrieben noch gehasht** ⇒ Altstand byte-identisch, alte Checkpoint-Hashes gültig |
| Muster dokumentiert | `desktop/SYNC.md:81-83` („Verteilungsmatrix im Sync") |

**Das ist der entscheidende Hebel für E7:** Das Muster existiert bereits, ist an zwei Stellen
(JS `sync.mjs:33-38`, Swift `Storage.swift:758`) erprobt und verhindert genau den
Massenkonflikt, den eine naive neue Top-Level-Liste auslösen würde.

### 2.4 Die native Schicht hat eigene Allowlisten

| Punkt | Beleg | Folge für uns |
|---|---|---|
| Pflicht-Arrays der Wurzel | `desktop/native/Storage.swift:34` — `rootArrays = ["goals","refunds"]` | Eine neue Liste darf **nicht** in `rootArrays` (dann wäre sie Pflicht ⇒ Altstände brechen) |
| Gruppen der Wurzel | `Storage.swift:35-40` — `groups` | `budget`-Gruppe existiert bereits |
| Generische Prüfung | `Storage.swift:288-316` (`walk`) | unbekannte Felder werden **nicht** abgewiesen; nur Geheimnamen (`:293`) und `Cents`-Format (`:296`) |
| Journal-Kandidat | `Storage.swift:628-640` — `candidateRequired = ["budget","plans","goals","envelopes","refunds"]`; erlaubte Zusätze: nur `["annotations"]` | Eine neue Liste im Kandidaten ⇒ `beginSyncJournal` **schlägt fehl** ⇒ der Sync bricht vollständig |
| Kandidaten-Struktur | `Storage.swift:708-810` (`validateBudgetCandidate`); `budget`-Whitelist `:758` | Zusatzlisten in `budget` brauchen eine Ergänzung dort |

---

## 3. Warum nicht alles ins Ledger

| Kriterium | Ledger `cashcount-data.json` | Desktop `cashcount-budget-desktop.json` |
|---|---|---|
| Gelesen vom iPhone | **ja** | nein |
| Wurzel-Strenge | Whitelist (`model.mjs:124`) | Whitelist je Sektion (`sync.mjs:71-162`) |
| Vertrag | „bleibt Ledger v2" (`CONTRACT.md:103`) | `budgetDesktopVersion: 1` (`model.mjs:230`) |
| Zweck | **Buchungen** | **Desktop-Nebenbestand** (Plan, Ziele, Umschläge, Erstattungen, Zuordnungen) |

**Faustregel:** Was der iPhone **sehen** muss, kommt ins Ledger. Was nur der Mac **benutzt**,
kommt in die Desktop-Datei.

| Sache | iPhone muss sie sehen? | Ort |
|---|---|---|
| Die importierte Buchung selbst | **ja** — sie ist Geld | `ledger.transactions[]` |
| „Diese Buchung kam aus einem Revolut-Import, Batch X, Fingerprint Y" | ja, sonst ist der Dedupe beim nächsten Import unmöglich | `ledger.transactions[].import` |
| Der Vertrag (Allianz, Bootshaftpflicht, Kündigungsfrist) | **nein** — Auswertung ist eine Mac-Aufgabe | **hier liegt der Fall anders**, siehe 4.2 |
| Die Zuordnungsregel („ALLIANZ ⇒ Versicherung, Kategorie X") | **nein** — Regeln sind Mac-Werkzeug | Desktop-Datei |
| Der Batch-Status / Undo-Historie | nein | Provenienzfelder in Ledger + Desktop |

---

## 4. Platzierung jedes Feldes

### 4.1 `transactions[].import` → **mobiles Ledger** (E1)

~~~
transactions[]:
  … bestehende Felder …
  import?: {                      // optional, ganzes Objekt optional
    source: "revolut",            // pflicht innerhalb des Objekts
    batchId: "<uuid>",            // pflicht innerhalb des Objekts
    fingerprint: "<sha256-hex>",  // pflicht innerhalb des Objekts
    rawDescription: "…",          // Originaltext aus der CSV (max. 500 Zeichen)
    completedAt: "2026-03-15",    // Datum aus der CSV (lokaler Kalendertag)
    importedAt: "2026-03-15T10:00:00Z"  // Zeitpunkt des Imports (für Undo-Sicherung)
  }
~~~

**Warum ins Ledger:**

1. Es ist **Provenienz einer Buchung** und muss den Sync-Zyklus überleben. Liegt sie in der
   Desktop-Datei, ist sie beim nächsten mobilen Push weg und der Dedupe kaputt.
2. Ledger-Records sind tolerant (2.1) ⇒ keine Formatänderung, kein `meta.version`-Anheben.
3. Die PWA reicht das Feld nachweislich verlustfrei durch (2.2).
4. Das Feld ist **optional** ⇒ alte Stände bleiben lesbar, ohne Migration.

**Offene Punkte zu diesem Feld:**

* `fingerprint` = SHA-256 über **Begleitzeitstempel mit Sekunden, Typ, Produkt, Währung,
  Betrag in Cent, normalisierte Beschreibung** (siehe 7.4). Berechnung als reine Funktion in
  `desktop/core/import-rules.mjs`.
* `balanceCents` = Kontostand nach der Zeile — **nicht** Teil des Fingerprints, sondern nur
  ein **Zusatzhinweis** bei unklaren Treffern.
* Das Feld ändert den Ledger-Hash ⇒ beim nächsten Sync, wenn beide Seiten geändert haben,
  erscheint **einmalig** ein Konflikt. Das ist unvermeidbar, weil es echte neue Daten sind —
  aber es muss in der Import-Zusammenfassung und im Sync-Fenster erklärt werden.
* Ein Fingerprint allein erkennt **denselben** Import, nicht denselben Sachverhalt in einer
  anderen Datei (z. B. Januar und Februar derselben Abbuchung). Deshalb zusätzlich P2:
  „mögliches Duplikat" (gleicher Betrag, Datum ±2 Tage, gleiches Konto).

### 4.2 Vertragsdaten → `recurring[]` im Ledger (E2) — **mit einer Anpassung**

Der Auftrag will „`recurring[]` erweitern statt neuer Parallelliste". Das ist richtig, weil
`transactions[].recurringId` **bereits** der Verweis auf den Vertrag ist
(`model.mjs:190-191` — der Verweis wird bewusst **nicht** auf Existenz geprüft, damit die
Provenienz historischer Buchungen überlebt).

**Bestandsform von `recurring[]`** (`model.mjs:171-187`):
`id`, `type`, `amountCents`, `accountId`, `categoryId`, `interval`, `startDate`,
`anchorDay?`, `endDate?`, `lastRun?`, `active?`.

**Neue optionale Felder je Regel:**

~~~
  kind:              "insurance" | "subscription" | "rent" | "mooring"
                     | "utilities" | "telecom" | "loan"
                     | "membership" | "tax" | "other"
  provider?:         "Allianz"
  subtype?:          "Bootshaftpflicht"
  expectedAmountCents?:  12345
  amountToleranceCents?: 500
  toleranceDays?:    3
  match?:            { patterns: ["ALLIANZ*"], accountId?: "…" }
  attributes?:       { …freie Schlüssel nach Vorlage je kind… }
  status?:           "active" | "paused" | "ended"
  amountHistory?:    [ { date: "2026-01-01", fromCents: 12000, toCents: 12345 } ]
  autoBook?:         false
  createdFrom?:      "<batchId>"
~~~

**Warum trotzdem ins Ledger (und nicht in die Desktop-Datei):**

* `recurringId` sitzt auf der **Buchung** im Ledger. Ein Vertrag in einer anderen Datei wäre
  ein Verweis ins Leere.
* Der Vertrag ist fachlich eine **wiederkehrende Zahlung** — genau das Modell, das es schon gibt.
* Es gibt keine zweite Parallel-Liste, die auseinanderlaufen könnte.

**Pflichtbedingungen, die der Auftrag nicht nennt, aber die der Code erzwingt:**

| Bedingung | Beleg | Konsequenz |
|---|---|---|
| Eine Regel **braucht** eine Kategorie | `model.mjs:172` — `checkFlow(r,p,true)` ⇒ ohne Kategorie `REFERENCE` | Beim Anlegen eines Vertrags muss eine Kategorie gewählt werden |
| Die Kategorie muss ein **Blatt** sein (keine Eltern) und Typ `expense`/`both` haben | `model.mjs:105-107` (`leaf`), `:159-170` | Die Kategorie „Bankgebühren" muss existieren und ein Blatt sein |
| `interval` ist ein **harter Enum** | `model.mjs:173` — Enum `daily, weekly, monthly, yearly` | „quartalsweise"/„halbjährlich" brauchen eine Erweiterung → siehe 5.1 |
| `anchorDay` ist an das Intervall gebunden | `model.mjs:177-186` | Für Quartal/Halbjahr braucht es eine eigene Anker-Regel |

### 4.3 `importRules[]` → **Desktop-Datei** (E3)

~~~
importRules[]:                     // optional, top-level neben annotations
  {
    id: "<uuid>",
    pattern: "ALLIANZ VERSICHERUNG",   // normalisiert
    categoryId?: "<uuid>",
    accountId?: "<uuid>",
    recurringId?: "<uuid>",
    ignore?: false,
    createdFrom?: "<batchId>" | null
  }
~~~

**Warum nicht ins Ledger:**

1. Die Ledger-**Wurzel** ist eine Whitelist (`model.mjs:124`) — ein siebter Abschnitt würde
   **abgewiesen**. Das Ledger ist zudem vertraglich unveränderlich (`CONTRACT.md:103`).
2. Regeln sind ein **Mac-Werkzeug**: sie entstehen beim Zuordnen im Import-Dialog, nicht beim
   Buchen. Der iPhone bucht nie nach Regeln.
3. Regeln sind **Daten, die der Mac pflegt** — genau das Profil der Desktop-Datei
   (`plans`, `goals`, `envelopes`, `annotations`).

**Warum nicht in `budget`:** siehe 5.4 — es ist eine bewusste Abwägung, keine Versehenheit.

### 4.4 Batch-ID und Rückgängigmachen — **ohne** eigene Liste (E4)

Der Auftrag verlangt: „Jeder Import ist als Ganzes rückgängig zu machen (`importBatchId`)."

**Vorschlag:** Die Batch-ID lebt **in den Provenienzfeldern**:

* importierte Buchung → `transactions[].import.batchId`
* aus dem Import erzeugte Regel → `recurring[].createdFrom = "<batchId>"`
* aus dem Import erzeugte Zuordnungsregel → `importRules[].createdFrom = "<batchId>"`

**Rückgängig machen** = alle Records mit dieser Batch-ID entfernen, in **einer** atomaren
Operation (der Kern schreibt den ganzen Root in einem Zug über `replaceState` ⇒ `before-import.json`
als Sicherungskopie, `desktop/native/Storage.swift:455-463`).

**Warum keine eigene `importBatches[]`:**

* Eine zusätzliche Top-Level-Liste kostet weitere Allowlist-Eingriffe (siehe 6) und verändert den
  Budget-Hash **zusätzlich** zur `importRules`-Liste.
* Die Batch-ID ist über die Provenienz ohnehin ableitbar ⇒ die Liste wäre redundant.
* Der **Zeitpunkt** steht in `import.importedAt`, der Zustand ergibt sich aus der Existenz der
  Records.

**Umgesetzt mit P6.** `undoImport(data, batchId)` (`desktop/core/import-batch.mjs`) nimmt den Import
als Ganzes zurück: die Buchungen und Umbuchungen mit der Batch-ID, die Regeln und Verträge mit
dieser `createdFrom`-ID und die vom Import angelegte Kategorie. Die Planverknüpfungen
(`plans.links[]`) und Zuordnungen (`annotations[]`) der entfernten Buchungen werden mitgelöst,
weil das Modell sie sonst als ungültig zurückweisen würde.

**Erkennung nachträglicher Änderungen:** Beim Import schreibt die App den **Fingerabdruck der
Buchung** in die Provenienz (`import.recordHash`): SHA-256 über die vom Import geschriebenen
Felder (Datum, Art, Betrag, Konto, Kategorie, Vertrag, Notiz, bei Umbuchungen die beiden Konten) —
ohne das Feld `import` selbst. Fremde Felder (`place`, `createdAt`) zählen nicht mit. Beim
Rückgang wird der Abdruck neu berechnet: stimmt er nicht mehr, wurde die Buchung bearbeitet.

**Verweigerung statt Datenverlust:** Wurde eine Buchung nach dem Import bearbeitet, verweigert
der Rückgang den **ganzen** Import mit `IMPORT_EDITED` und nennt die betroffenen Buchungen
(Datum und Notiz). Eine Erstattung, die auf eine Importbuchung zeigt, verweigert den Rückgang
mit `IMPORT_REFUNDED`. Der Nutzer löst den Konflikt selbst — ein „trotzdem“-Knopf gibt es
bewusst nicht.

**Sicherung gegen nachträgliche Bearbeitung:** Wurde eine importierte Buchung nach dem Import
bearbeitet, darf der Undo sie nicht stillschweigend löschen. Deshalb wird zusätzlich
`import.importedAt` (ISO-Zeitstempel) geführt und der Undo **verweigert**, wenn eine Buchung des
Batches seither geändert wurde — mit klarer Meldung statt stillem Datenverlust.

### 4.5 Gesamtübersicht

| Feld | Ort | optional? | überlebt mobilen Push? | Eingriffe |
|---|---|---|---|---|
| `transactions[].import` | **Ledger** | ja (Feld + Objekt) | **ja** (belegt 2.2) | keine Struktur-Änderung |
| `transactions[].import.importedAt` | **Ledger** | ja | ja | — |
| `recurring[].kind/provider/subtype/…` | **Ledger** | ja, einzeln | ja | Enum-Erweiterung `interval` |
| `recurring[].autoBook` | **Ledger** | ja (Default: `true`) | ja | 1 Zeile `src/js/app.js` |
| `recurring[].createdFrom` | **Ledger** | ja | ja | — |
| `importRules[]` | **Desktop-Datei** | ja, top-level | **nein** (Mac-only, gewollt) | 7 Stellen (Abschnitt 6) |
| Batch-Status | implizit über die Provenienzfelder | — | — | 0 |

---

## 5. Anpassungen gegenüber dem Auftragsvorschlag (begründet)

### 5.1 Intervall: Enum erweitern statt `intervalMonths`

**Vorschlag des Auftrags:** `interval` (wochentlich, monatlich, quartalsweise, halbjährlich, jährlich).

**Befund:** `interval` ist ein **Pflichtfeld mit hartem Enum**
(`model.mjs:173`: `enumValue(r.interval, ['daily','weekly','monthly','yearly'], …)`).
Ein optionales `intervalMonths` wäre zwar additiv, hätte aber einen **Nebeneffekt**: die
iPhone-Materialisierung wüsste nicht, dass eine Regel quartalsweise läuft.

**Entscheidung (E5):** Das Enum wird erweitert um `quarterly` und `halfyearly`.

* **Warum das gefahrlos ist:** Die mobile `isDue` (`src/js/app.js:71-80`) ist eine
  `if`-Kette mit `return false` am Ende — ein unbekanntes Intervall wirft **nicht**, es wird
  schlicht nicht fällig. (Im Übrigen ist `yearly` heute schon auf der Mobilseite wirkungslos —
  dieselbe Wirkung.)
* **Was angepasst werden muss:** der Desktop-Kern (`desktop/core/forecast.mjs:78-133`
  `expandPlanEvents`, `desktop/core/distribution.mjs`) muss Quartal/Halbjahr verstehen.
* **Die Anker-Regel** (`model.mjs:177-186`) wird um Quartal/Halbjahr erweitert
  (Ankertag = Tag der ersten Fälligkeit im Quartal).

### 5.2 `autoBook` — die eine nötige Änderung auf der iPhone-Seite

**Problem:** Die iPhone-App materialisiert aktive Regeln selbst
(`src/js/app.js:192-214` `generateDueRecurring`). Eine **monatliche** Versicherungsregel,
die der Mac aus einem Import anlegt, würde auf dem iPhone eine Buchung erzeugen — und der
nächste Revolut-Import würde dieselbe Buchung **noch einmal** importieren ⇒ Doppelbuchung.

**Entscheidung (E6):** Neue optionale Regel `autoBook?: boolean`.

* Alte Regeln haben das Feld nicht ⇒ `undefined` ⇒ Verhalten **wie bisher** ⇒ rückwärtskompatibel.
* Import-erzeugte Regeln bekommen `autoBook: false` ⇒ die iPhone materialisiert sie **nicht**.
* **Die einzige nötige Änderung auf der Mobilseite** ist eine Zeile:
  `src/js/app.js:203` — neben `if (!r.active) continue;` ein `if (r.autoBook === false) continue;`.

Das ist **keine Import-UI** und kein Verlust von Feldern — die iPhone bewahrt alle neuen Felder
unverändert (`db.js:310`, `app.js:898-903`), sie benutzt nur keines davon.

**Warum nicht `active: false`:** `active: false` würde die Regel auch auf dem Mac deaktivieren
und damit die Vertragsauswertung (Fixkosten, Kündigungsfristen) verlieren. Vertrag und
Buchungsautomatik sind zwei verschiedene Dinge und brauchen zwei verschiedene Schalter.

### 5.3 Keine eigene `importBatches[]`

Siehe 4.4 — redundant, kostet Allowlist-Eingriffe und einen zusätzlichen Hash-Effekt.

### 5.4 `importRules`: top-level oder in `budget`? (E7)

| Kriterium | **top-level** (Empfehlung) | `budget.importRules` |
|---|---|---|
| Semantik | passt zu `annotations` (ebenfalls kein Budget-Sachverhalt, ebenfalls top-level) | wirkt falsch: `budget` = Monate, Templates, Carryovers, Verteilungsmatrix |
| JS-Eingriffe | 5 (`model.mjs:216-225`, `model.mjs:229`, `sync.mjs:40`, `sync.mjs:71-162`, Leeren-Behandlung) | 3 (`model.mjs:220`, `model.mjs:244`, `sync.mjs:33`) |
| Swift-Eingriffe | 2 (`Storage.swift:640`, Validierung) | 1 (`Storage.swift:758`) |
| **Leere Liste wird nicht gehasht** (kein Massenkonflikt) | braucht eine eigene Behandlung (~`budgetSection` für die Wurzel) | **automatisch** über `OPTIONAL_BUDGET_LISTS` |
| Reihenfolge/Lesbarkeit der Datei | `importRules` steht neben `annotations` — nachvollziehbar | `budget.importRules` zwischen `carryovers` und `areas` — irritierend |

**Empfehlung: top-level.** Der Aufwand ist einmalig, durch Tests abgesichert und ohnehin
fällig, weil P3 ohnehin Regeln braucht. Die „leere Liste wird nicht geschrieben/gehasht"-Regel
wird dabei **explizit** auf `importRules` angewandt — dieselbe Wirkung wie bei
`budget.areas`.

> **Alternative, falls die Semantik stört:** `budget.importRules` spart 3 Stellen und bringt die
> Hash-Erhaltung automatisch mit. Sie ist die pragmatische Wahl, wenn die Kosten zählen.

### 5.5 Eigener Dezimalparser (E8)

**Befund:** `desktop/core/entries.mjs:5-15` `parseEuroCents` ist ein **deutscher** Parser:
`1.234` gilt als Tausendertrennung → **1234,00 €** (`entries.mjs:11`). Revolut schreibt
**englische Dezimalpunkte** ohne Tausendertrennung (`12.34`).

**Folge:** `parseEuroCents` auf eine Revolut-CSV anzuwenden wäre ein **still falscher Betrag**
(für `1.234`). Revolut-Beträge haben zwei Nachkommastellen, das Risiko ist real, aber der
Fehler wäre unauffällig.

**Entscheidung:** Der CSV-Adapter bringt einen **eigenen** strikten Parser mit:
`±?\d+(\.\d{1,2})?` → Cent-Integer, **keine** Gruppierung, maximal zwei Nachkommastellen,
Ergebnis über `assertSafeCents` (`model.mjs:50-55`). Kein Float unterwegs.

### 5.6 Keine Kontakte (bestätigt)

Der Auftrag schließt Kontakte aus. Das Datenmodell folgt dem: Empfänger werden als
**normalisierter Text** in `match.patterns` und `provider` geführt — keine IDs, keine
Kontaktentitäten, keine fremden Personenverzeichnisse. Der Core-Import-Pfad kennt keine
Kontaktentität; die einzige Personensystem-Anbindung im Projekt ist der HealthKit-Import in
`HabitsHealth` (anderes Projekt, andere Entscheidung).

---

## 6. Änderungskatalog für P1–P3

Jede Zeile ist eine echte Codestelle. Der Katalog ist die Abnahme-Checkliste für „additiv".

### 6.1 JavaScript-Kern (`desktop/core`)

| # | Datei:Zeile | Änderung | Zweck |
|---|---|---|---|
| A1 | `model.mjs:229` | `importRules` in die Root-Whitelist | neue Top-Level-Liste zulassen |
| A2 | `model.mjs:216-225` | `importRules: []` in `createEmptyDesktopData` | Leerzustand |
| A3 | `model.mjs:173` | `interval`-Enum um `quarterly`, `halfyearly` erweitern | Vertragsintervalle |
| A4 | `model.mjs:177-186` | `anchorDay`-Regel um Quartal/Halbjahr erweitern | Anker |
| A5 | `model.mjs:171-187` | optionale Vertragsfelder validieren (Enum `kind`, `status`, `attributes` als freie Map, `autoBook` als Boolean) | Vertragsfelder |
| A6 | `sync.mjs:40` | `budgetPart` um `importRules` erweitern | Datei-Inhalt |
| A7 | `sync.mjs:33-38` | „leere Liste wird weder geschrieben noch gehasht" auf `importRules` anwenden | Hash-Erhaltung |
| A8 | `sync.mjs:71-162` | `validateBudgetStructure`: `importRules` zulassen und prüfen | Datei-Struktur |
| A9 | `forecast.mjs:78-133`, `distribution.mjs` | Quartal/Halbjahr verstehen | Planung/Vorschau |
| A10 | neu `desktop/core/statements/` | `adapter.mjs`, `csv.mjs`, `revolut.mjs` | Parser + Adapter-Interface |
| A11 | neu `desktop/core/import-rules.mjs` | `normalizeDescription`, `importFingerprint`, `importFileFingerprint`, `findDuplicates` (**P2: umgesetzt**); `normalizePattern`, `matchesPattern`, `matchRule`, `suggestCategory`, `createRule`, `applyRules`, `importProvenance` (**P3: umgesetzt**); `classifyRow`, `classifyRows`, `summarizeClasses`, `patternWorklist`, `separateFeeBooking`, `ensureFeeCategory` (**P4: umgesetzt**); `detectRecurring` (P5) | reine Funktionen, testbar |
| A13 | neu `desktop/core/hash.mjs` | `sha256Hex` über WebCrypto; `sync.mjs` nutzt es weiter und behält seine öffentliche `fingerprint()`-Funktion (**P2: umgesetzt**) | eine Hash-Implementierung für Kern und WebView |
| A12 | neu `desktop/core/import-batch.mjs` | `importRecordHash(record)`, `importBatches(data)`, `undoImport(data, batchId)` (**P6: umgesetzt**) | Rückgängig |
| A14 | neu `desktop/core/import-plan.mjs` | `buildImportPlan(...)`, `applyImportPlan(...)` (**P5: umgesetzt**) | aus Zeilen und Regeln werden die echten Buchungen |
| A15 | neu `desktop/ui/import-ui.mjs` | Screen „Import“ mit Statistik, Musterliste, Vorschau und Bestätigung (**P5: umgesetzt**) | der Import wird geprüft und nicht geraten |

### 6.2 Native Schicht (`desktop/native`)

| # | Datei:Zeile | Änderung | Zweck |
|---|---|---|---|
| B1 | `Storage.swift:640` | erlaubte Journal-Kandidaten-Zusätze um `importRules` erweitern (**P3: umgesetzt**) | sonst bricht `beginSyncJournal` ⇒ Sync-Ausfall |
| B2 | `Storage.swift:758` | `budget`-Whitelist — nur relevant, falls 5.4 „Alternative" gewählt wird | Struktur |
| B3 | `Storage.swift:34` | `importRules` **nicht** in `rootArrays` aufnehmen | sonst Pflicht ⇒ Altstände brechen |
| B4 | `Host.swift:117` | `panel.allowedContentTypes` um `.commaSeparatedText` erweitert (**P5: umgesetzt**) | **sonst ist die CSV im macOS-Panel unsichtbar** |
| B5 | `Host.swift:104-135` | Größenbegrenzung für CSV (10 MB / 50 000 Zeilen) (**P5: umgesetzt** in `CSV_LIMITS` und im Dateiinput) | Schutz |

> **B4 ist der wichtigste native Eingriff.** Der WebView-Dateiinput nutzt
> `runOpenPanel` (`Host.swift:104-135`), und dort steht `allowedContentTypes = [.json]`.
> Ein `<input type="file" accept=".csv">` würde im macOS-Panel **ausgeblendet** — der Import
> wäre unbenutzbar. Alle drei Panels (Import `:117`, Backup `:238`, Export `:278`) sind auf
> `.json` eingeschränkt.

**Kein weiterer Bridge-Eingriff nötig:** Die CSV wird über den WebView-Dateiinput gelesen
(`file.text()`, Muster `desktop/ui/settings-ui.mjs:339-364`) und muss **nicht** in den
Datenordner kopiert werden. Eine neue Bridge-Operation wäre nur nötig, wenn der Import
außerhalb der WebView bedienbar sein soll.

> **Stand nach P3:** A10 ist umgesetzt (Modul `desktop/core/statements/`, 25 Tests). A11 ist
> umgesetzt bis auf `detectRecurring` (Normalisierung, Fingerprint, Duplikaterkennung, Regeln,
> Vorschlag, Provenienz; zusammen 40 Tests in `tests/import-rules.test.mjs`). A12 (Undo) und
> A13 (Hash) sind umgesetzt. A1, A2, A6, A7, A8 und B1 sind umgesetzt; `importRules` ist
> zusätzlich in `model.mjs` (Root-Whitelist, Leerzustand, Regelprüfung), `sync.mjs`
> (`budgetPart`, `validateBudgetStructure`, Übernahme aus der Remote-Datei) und `Storage.swift`
> (`validateImportRules` im Root **und** im Journal-Kandidaten) verankert. `CONTRACT.md` und
> `SYNC.md` sind im selben Commit nachgezogen.

### 6.3 Mobile Seite (`src/`) — **genau eine** Änderung

| # | Datei:Zeile | Änderung | Zweck |
|---|---|---|---|
| C1 | `src/js/app.js:203` | `if (r.autoBook === false) continue;` neben `if (!r.active) continue;` | keine Doppelbuchung durch Materialisierung |

**Was auf der Mobilseite bewusst *nicht* geändert wird:**

| Stelle | Warum nicht |
|---|---|
| `src/js/db.js:280` (`meta.version` = 2) | Anheben löst in `db.js:321` stillschweigend `ensureSeed` (Re-Seeding) aus |
| `src/js/db.js:310` (Import-Spread) | **muss** so bleiben, sonst gehen neue Felder verloren |
| `src/js/app.js:898-903` (Edit in place) | **muss** so bleiben |
| `src/js/sync.js:23` (`LEDGER_SECTIONS`) | **muss** so bleiben, sonst sieht die Mobile sechs statt sieben Abschnitte |
| `src/js/exporter.js:26` (CSV-Export) | Darstellungsfrage, kein Datenverlust im Sync-Pfad — **nicht** Teil dieses Auftrags |
| `src/js/app.js:385` (Suche) | Darstellungsfrage — **nicht** Teil dieses Auftrags |

---

## 7. Parser- und Adapter-Entwurf

### 7.1 Schnittstelle

~~~
StatementAdapter {
  id: "revolut"
  detect(header: string[], sample: string[]): boolean
  parse(text: string): { rows: NormalizedRow[], warnings: Warning[] }
}
NormalizedRow {
  externalType: string        // normalisiert: lowercase, ohne Sonderzeichen
  externalState: string       // normalisiert
  product: string             // z. B. "Current", "Deposit"
  startedAt?: string          // YYYY-MM-DD
  completedAt?: string        // YYYY-MM-DD
  description: string         // Rohtext
  amountCents: number         // signiert: negativ = Ausgabe
  feeCents: number            // >= 0
  currency: string            // ISO 4217, uppercase
  balanceCents?: number
  rowIndex: number            // für Fehlermeldungen
}
~~~

**Erweiterbarkeit:** Weitere Banken kommen als eigene Datei in `desktop/core/statements/` dazu.
Der Kern kennt nur die Schnittstelle. `detect()` entscheidet, welcher Adapter zuständig ist —
bei Mehrdeutigkeit wird **nicht** geraten, sondern der Nutzer gefragt.

### 7.2 CSV-Leser — tolerant, wo es erlaubt ist, strikt, wo es zählt

| Anforderung | Umsetzung |
|---|---|
| BOM | `U+FEFF` am Dateianfang entfernen |
| Zeilenenden | CRLF, LF, CR |
| Trennzeichen | Komma (Revolut); der Adapter kann ein anderes Trennzeichen angeben (Semikolon für deutsche Banken) |
| Quotes | RFC 4180, doppeltes Anführungszeichen als escapes Anführungszeichen |
| **Zeilenumbruch in der Beschreibung** | der Parser liest **Felder**, nicht Zeilen — ein Feld darf Zeilenumbrüche enthalten |
| Dezimalformat | eigener strikter Parser (5.5), **kein** `parseEuroCents` |
| Datum | `YYYY-MM-DD` (Revolut) + tolerant: `DD.MM.YYYY`, `DD/MM/YYYY`; Ergebnis ist immer ein **lokaler Kalendertag** |
| Leere Pflichtspalte | Zeile wird **nicht** gebucht, sondern als Warnung in der Vorschau gezeigt |
| Unbekannter `Type` | Zeile wird **nicht** gebucht, Warnung „unbekannter Typ" |
| Größe | max. 10 MB / 50 000 Zeilen (B5) |

### 7.3 Revolut-Typen und Zustände — **gegen die echte Datei geprüft**

**Kopfzeile:** Die echte Datei ist **deutsch**:
`Art, Produkt, Datum des Beginns, Datum des Abschlusses, Beschreibung, Betrag, Gebühr, Währung, Status, Kontostand`.
Der Adapter erkennt die Spalten über **Aliaslisten je Spalte** (deutsch **und** englisch) statt
über eine feste Kopfzeile — die englische Fassung `Type, Product, Started Date, Completed Date,
Description, Amount, Fee, Currency, State, Balance` wird genauso erkannt.

**Datum:** Die echten Spalten enthalten **Zeitstempel** (`2026-04-29 09:46:36`), nicht nur einen
Tag. Der Adapter reduziert auf den lokalen Kalendertag; der Zeitanteil wird nicht ausgewertet.
Das **Abschlussdatum** ist das Buchungsdatum, mit **Rückfall auf das Begleitdatum** — bei
Kartenbezahlungen liegt der Abschluss oft einen Tag später (Beleg: 721 von 951 Zeilen).

**Zustand (`Status`):** Die deutsche Fassung schreibt `ABGESCHLOSSEN` (fertig) und
`STORNIERT` (storniert). Nur `ABGESCHLOSSEN` wird gebucht; die englische Entsprechung ist
`COMPLETED`. Alle übrigen Zustände erscheinen **in der Vorschau**, werden aber **nicht** gebucht.

**Typen** — der Vergleich ist **case-insensitiv und normalisiert** (Kleinschreibung, ohne
Umlaute, nur Buchstaben und Ziffern). Die echte Datei liefert neun deutsche Typen; die
englischen Entsprechungen kommen im selben Adapter dazu.

| Typ (deutsch) | Typ (englisch) | Behandlung | Ziel |
|---|---|---|---|
| `Kartenbezahlung` | `Card Payment` | Ausgabe | `transactions[]` (Typ `expense`) |
| `Geldautomat:` | `ATM`, `Cash Withdrawal` | Ausgabe | `transactions[]` |
| `Belastung` | `Direct Debit` | Ausgabe | `transactions[]` |
| `Rev Zahlung` | `Revolut Payment` | Ausgabe | `transactions[]` |
| `Gebühr` | `Fee` | Gebührenbuchung | `transactions[]`, Kategorie „Bankgebühren" |
| `Rückerstattung` | `Refund`, `Card Refund` | Einnahme | `transactions[]` (Typ `income`) |
| `Einzahlung` | `Topup` | **keine Ausgabe** | ignorieren (Geld kommt von außen) |
| `Umtausch` | `Exchange` | **keine Ausgabe** | `transfers[]` **oder** ignorieren — nach Regel |
| `Transfer` | `Transfer` | Umbuchung | `transfers[]` |
| unbekannt | — | **nicht** buchen | Warnung in der Vorschau |

> Der Typ `Geldautomat:` **mit Doppelpunkt** ist der Name der echten Datei. Die Normalisierung
> entfernt ihn, der Schlüssel lautet `geldautomat`.

**Gebühr (`Gebühr ≠ 0`):** eigene Buchung mit Kategorie „Bankgebühren" (Auftrag). Vorzeichen
und Semantik sind **an der echten Datei belegt**: die Gebühr ist **positiv** und belastet den
Kontostand **zusaetzlich** zum Betrag. Die Wirkung auf den Kontostand ist damit
**`Betrag − Gebühr`**. Der Adapter **prueft** das an jeder Zeile gegen den Kontostand der
Vorzeile **derselben Währung** und meldet `FEE_TREATMENT_UNCERTAIN`, wenn nichts passt.
Ergebnis an der echten Datei: **alle sieben Gebührzeilen bestätigt** (`separate`), null offen.

**Sonderfall `Belastung`:** Revolut bucht manche Abbuchungen mit `Betrag = 0,00` und dem
Betrag in der Gebührenspalte (in der echten Datei zwei Zeilen: „Metal-Abo Gebühr"). Solche
Zeilen ergeben **genau eine** Buchung über die Gebühr. Der Adapter liefert dafür die
abgeleiteten Felder `bookingAmountCents` (Betrag der Hauptbuchung) und `separateFeeCents`
(Betrag der getrennten Gebührenbuchung, 0 wenn die Gebühr selbst die Buchung ist).

**Mehrwährung — Korrektur der Annahme:** Die echte Datei enthält **zwei Währungen in einer
Datei** (946 Zeilen EUR, 5 Zeilen USD). Ein Revolut-Girokonto kann mehrere Währungen halten;
der Export ist **eine Datei je Konto**, nicht je Währung. Der **Kontostand läuft je Währung**
und springt beim Währungswechsel (in der echten Datei von 637,29 EUR auf 9.986,00 USD).

Konsequenz: Der Import braucht **je Währung ein Konto** (EUR → Konto A, USD → Konto B). Der
Adapter meldet alle vorgefundenen Währungen und warnt (`MULTIPLE_CURRENCIES`); eine stille
Umrechnung findet nicht statt (Auftrag). Die Zuordnung `Produkt` → CashCount-Konto erfolgt
einmalig je Datei im Import-Dialog, ergänzt um die Zuordnung Währung → Konto.

### 7.4 Fingerprint, Duplikate, Undo

**Fingerprint** = SHA-256 über

    Begleitzeitstempel mit Sekunden | Typ | Produkt | Währung | Betrag in Cent | normalisierte Beschreibung

(hex, 64 Zeichen), berechnet in `desktop/core/import-rules.mjs` und gespeichert in
`transactions[].import.fingerprint`.

> **Begründete Abweichung vom Auftrag (vom Nutzer bestätigt):** Der Auftrag nennt den
> **Kontostand** als Bestandteil. Der Kontostand läuft aber **über den Exportzeitraum**:
> Exportiert der Nutzer denselben Kontoauszug später mit einem anderen Zeitfenster, verschiebt
> sich **jeder** Kontostand. Ein Fingerprint mit Kontostand wäre damit **dateiübergreifend
> unbrauchbar** — genau die Fälle, die P2 erkennen soll, würden durchrutschen.
>
> Deshalb: der **gespeicherte** Fingerprint kommt **ohne** Kontostand aus. Der Kontostand wird
> als `import.balanceCents` mitgespeichert und **nur als Zusatzhinweis** bei unklaren Treffern
> verwendet.

**Innerhalb einer Datei:** Tritt derselbe Fingerprint mehrfach auf (zwei echte Vorgänge in
derselben Sekunde), bekommen die Zeilen eine **laufende Nummer** („#1", „#2"). Sie werden
**beide importiert** und **nicht** als Duplikat verworfen. Die Nummern sind dateibezogen und
bei einem erneuten Import derselben Datei stabil — derselbe Import wird also wieder als
Duplikat erkannt.

**Fehlt die Uhrzeit** (Formatabweichung): Der Fingerprint fällt auf **Datum + laufende Nummer**
zurück, und die Zeile wird in der Vorschau als **„Duplikatprüfung unsicher"** markiert.

**Normalisierung der Beschreibung** (in `desktop/core/import-rules.mjs`): Kleinbuchstaben, Umlaute
in der **deutschen Umschrift** (ä → ae, ö → oe, ü → ue, ß → ss), Kartenmasken und
Orts-/Referenzangaben nach einem Sternchen entfernt, Ziffern entfernt. Die Umschrift ist wichtig:
`Gebühr` und `Gebuehr` müssen denselben Regelschlüssel ergeben, sonst trifft ein von Hand
geschriebenes Muster die Beschreibung nicht.

**Änderung mit P5 (vor dem ersten Import):** Bis P5 wurde `ü` zu `u` umgeschrieben. Das führte
dazu, dass ein Muster `gebuehr` nicht auf `Gebühr` traf. Mit P5 gilt die deutsche Umschrift —
**bevor** es gespeicherte Fingerprints gab, also ohne einen einzigen ungültig zu machen. **Ab P5
ist die Normalisierung fix**: eine spätere Änderung würde alle gespeicherten Fingerprints
entwerten.

**Doppelter Import derselben Datei:** gleicher Fingerprint ⇒ bereits vorhanden ⇒ **nicht** buchen,
in der Vorschau als „Duplikat" markieren. Das gilt auch für einen **späteren Export** desselben
Vorgangs, weil der Fingerprint den Kontostand nicht enthält.

**Mögliches Duplikat (P2):** manuell erfasste Gegenstücke — gleicher Betrag, Datum ±2 Tage,
gleiches Konto, aber **anderer** Fingerprint ⇒ in der Vorschau als „mögliches Duplikat"
markieren, **nicht** automatisch aussortieren.

**Normalisierung der Beschreibung** (P3): Groß-/Kleinschreibung, Karten-Zusätze
(`*1234`, `XXXX`), Orte (`AMSTERDAM`), Referenznummern und Datumsfragmente entfernen;
Ergebnis ist der **Regelschlüssel**. Dasselbe gilt für das Regelmuster: es wird wie eine
Beschreibung normalisiert (deutsche Umschrift, ohne Ziffern), nur der Platzhalter `*` bleibt. Die Normalisierung ist eine reine Funktion in
`desktop/core/import-rules.mjs` und wird getestet.

**Regelwerk** (P3): Ein Regelmuster wird wie eine Beschreibung normalisiert (Kleinschreibung, ohne Umlaute, ohne Ziffern); der Platzhalter `*` bleibt dabei erhalten und steht für eine beliebige Zeichenfolge. Das Muster muss den normalisierten Zeilentext **vollständig** treffen — ein Teiltreffer (`abo` in `tabort`) ist kein Treffer. Bei mehreren passenden Regeln gewinnt die **jüngste** (zuletzt angelegte). Eine Regel mit `ignore: true` bucht die Zeile nicht; eine Regel ohne Kategorie fällt auf den Vorschlag zurück. Regeln werden **nie automatisch angelegt** — eine Bestätigung im Import-Dialog kann eine Regel auslösen, die danach in `importRules[]` der Desktop-Datei steht.

**Vorschlag aus bisherigen Buchungen** (P3): wenn keine Regel greift, wird die Kategorie aus
früheren Buchungen mit gleichem normalisiertem Empfänger vorgeschlagen (Häufigkeitsrang).
Bestehende Anzeige-Vorschläge (`desktop/core/expenses.mjs:375`, `:502-529`) sind **keine**
Regel-Engine — die wird neu gebaut.

**Wiederkehrende Zahlungen erkennen** (P4): gruppieren nach normalisiertem Empfänger, Intervall
erkennen (wöchentlich, monatlich ±3 Tage, quartalsweise, halbjährlich, jährlich), Betrag stabil
oder mit Stufen. **Ab 3 Treffern** (jährlich: 2) ein Vorschlag mit Konfidenz und Begründung.
Vorschlag für `kind`/`provider` aus Schlüsselwörtern
(`VERSICHERUNG`, `ALLIANZ`, `HUK`, `AXA`, `PANTAENIUS` → insurance;
`NETFLIX`, `SPOTIFY`, `APPLE.COM/BILL` → subscription; `MARINA` → mooring).
**Niemals automatisch anlegen** — der Nutzer bestätigt.


### 7.6 Einordnung der Umbuchungs- und Einzahlungszeilen (F7)

Die Transfer-Zeilen werden **nicht pauschal** behandelt. Jede Zeile wird nach Beschreibung und
Vorzeichen eingordnet; die Einordnung entscheidet, was gebucht wird.

| Klasse | Bedeutung | Buchung |
|---|---|---|
| `own` | eigenes Konto, Pocket, Vault, Sparkonto, Aufladung der eigenen Karte | `transfers[]` — **nur** wenn das Gegenkonto in CashCount existiert; sonst Vorschau: Konto zuordnen, anlegen oder ignorieren |
| `outgoing` | Zahlung an Dritte (ausgehend) | Ausgabe mit Kategorie; durchläuft die Regeln und die P4-Erkennung wiederkehrender Zahlungen |
| `incoming` | Eingang von Dritten (positiv) | Einnahme mit Kategorie; ebenfalls P4 |
| `exchange` | Währungstausch | **keine Buchung**, nur Vorschau mit dem Hinweis „Währungstausch“ — `transfers[]` kann keine zwei Währungsbeträge abbilden |
| `unclear` | nicht zuordenbar (Beschreibung ohne Empfänger, Betrag 0, fehlendes Gegenkonto) | keine Buchung; der Nutzer entscheidet in der Vorschau |
| `ignore` | Regel mit Ziel `ignore` | keine Buchung |

Das **Regelziel** `target` (`transfer`, `expense`, `income`, `ignore`) macht die Einordnung zur
Regel: „Muster X ist eine Umbuchung auf Konto Y“, „Muster X ist eine Ausgabe der Kategorie Z“.
Die Entscheidung des Nutzers in der Vorschau wird eine Regel — Regeln werden nie automatisch
angelegt.

**Vorschau:** `summarizeClasses(rows,classifications)` zeigt je Klasse Anzahl und Summe je
Währung, `patternWorklist(rows,classifications)` gruppiert die Zeilen nach Muster. Damit ist die
Einordnung **vor** dem Import prüfbar.

**Gebühren:** eine Gebühr (`Fee ≠ 0`) wird immer als eigene Ausgabe gebucht — auch auf einer
Umtauschzeile, die selbst nicht gebucht wird. Die Kategorie „Bankgebühren“ wird beim ersten
Import automatisch angelegt (F4).

**Offen (späteres Paket):** die Mehrwährungs-Umbuchung (`fromAmountCents`/`toAmountCents`). In
der echten Datei gibt es zwei Umtauschpaare (EUR hinein, USD heraus) — ohne Währungsdimension im
Ledger nicht darstellbar.

**Oberfläche.** Der Screen „Import“ (`desktop/ui/import-ui.mjs`) liest die CSV über den Dateiinput, zeigt die Statistik je Klasse und die Musterliste und bucht erst nach ausdrücklicher Bestätigung. Jede Musterzuordnung wird eine Regel; ohne zugeordnetes Muster bleibt die Zeile in der Vorschau. Die Schreiboperation läuft als `replaceState` mit der nativen Vorher-Sicherung.

**Belegte Description-Muster der echten Datei** (Auswertung, keine Rohdaten im Repository):
43 Muster bei 121 Transfer-Zeilen, davon 87 ausgehend (negative Beträge) und 34 eingehend
(positive Beträge). Die häufigsten: 21× „Überweisung von …“, 20× „Überweisung an …“, 8×
„To FIOR Digital GmbH“, 8× „To …“ (eigener Name), 6× „To BW BANK“, 4× „Auf Anlagekonto“ (eigenes
Konto), 4× „SWIFT- Überweisung an …“ (zwei davon mit Gebühr). Sonderfälle: 1× „Nicht verfügbar“
(−8.127,14 EUR) und 1× „Release“ (+8.127,14 EUR) am selben Tag — ein Paar, dessen Netto null ist;
beide landen in `unclear`. Die 71 Einzahlungs-Zeilen enthalten 63 Eingänge von Dritten
(„Zahlung von …“) und 8 Aufladungen der eigenen Karte („Einzahlung von *…“) — nach der
Einordnung 63× `incoming` und 8× `own`.

### 7.5 Prüfung gegen die echte Revolut-Datei

Der Adapter wurde gegen die bereitgestellte Datei (Giro-Konto, 951 Zeilen, Zeitraum 2025-04
bis 2026-10) geprüft. Ausgewertet wurden nur **Kennzahlen**; keine Zeile, kein Name und kein
Betrag aus der echten Datei ist ins Repository übernommen worden — die Fixtures sind
**synthetisch**.

| Kennzahl | Ergebnis |
|---|---|
| Gelesene Zeilen | **951 / 951** |
| Formatfehler (Betrag, Datum, Währung) | **0** |
| Unbekannte Typen | **0** — alle neun deutschen Typen erkannt |
| Unbekannte Status | **0** |
| Gebührzeilen | 7 — **alle 7** als „zusätzliche Gebühr" bestätigt, 0 offen |
| Zeilen mit Status ≠ ABGESCHLOSSEN | 8 (STORNIERT) → Vorschau, nicht gebucht |
| Währungen | EUR, USD → Hinweis „je Währung ein Konto" |
| Buchbar / übersprungen | 747 / 204 (71 Einzahlungen, 121 Transfers, 4 Umtausche, 8 storniert) |

**Was die Prüfung am Entwurf geändert hat:** drei Punkte — die Kopfzeile ist **deutsch**, das
Datum ist ein **Zeitstempel**, und eine Datei kann **mehrere Währungen** enthalten. Alle drei
wären mit den zunächst angenommenen Werten stillschweigend falsch gelaufen.

---

### 7.7 Wiederkehrende Zahlungen erkennen, Vertraege ansehen, auswerten

**Umsetzung (P7/P8).** Zwei neue Kernmodule, beide nur mit **reinen Funktionen**:

* `desktop/core/recurring-detection.mjs` — Erkennung und Vorschlaege
* `desktop/core/contract-analysis.mjs` — Auswertung

**Erkennung.** Die Gruppe ist der normalisierte Beschreibungstext (der Regelschluessel aus
`normalizeDescription`) zusammen mit der Richtung (Ausgabe/Einnahme). Eine Umbuchung ist keine
wiederkehrende Zahlung und bleibt draussen; Buchungen mit gesetztem `recurringId` sind bereits
zugeordnet und werden uebersprungen. Das Intervall ergibt sich aus den Abstaenden zwischen je
zwei aufeinanderfolgenden Terminen: woechentlich (6-8 Tage), monatlich (1 Monat, +/- 3 Tage),
quartalsweise (3 Monate), halbjaehrlich (6 Monate), jaehrlich (12 Monate). Ab **3 Treffern**
(jaehrlich: 2) entsteht ein Vorschlag mit Konfidenz und Begruendung. Der Betrag gilt als stabil
oder in Stufen; jeder Betragswechsel wandert in `amountHistory`. Art, Anbieter und Unterart kommen
aus Schluesselwoertern (z. B. `allianz`, `versicherung` → Versicherung, `netflix` → Abonnement,
`bootshaftpflicht` → Unterart „Bootsaftpflicht“).

**Niemals automatisch anlegen.** Ein Vorschlag ist nur ein Vorschlag. Erst die Auswahl einer
Kategorie und die ausdrueckliche Bestaetigung im Bereich „Vertraege“ erzeugen einen Vertrag
(`buildContractDraft` verlangt Kategorie, Konto und Id).

**Wie ein Vertrag seine Buchungen findet.** Ein neuer Vertrag traegt `match.patterns` (den
normalisierten Text) und setzt **kein** `recurringId` an den Buchungen. Grund: das Setzen von
`recurringId` aenderte den Fingerabdruck der Buchung (`import.recordHash`) — der Rueckgang des
Imports wuerde dann mit `IMPORT_EDITED` verweigern, obwohl niemand etwas geaendert hat. Die
Auswertung findet die Buchungen ueber das Muster (und ueber `recurringId`, wenn es schon gesetzt
ist).

**`autoBook: false`.** Jeder aus der Erkennung angelegte Vertrag traegt `autoBook: false`
(Abschnitt 5.2): die Buchungen liegen bereits im Ledger, ohne dieses Feld wuerde der iPhone sie beim
Materialisieren ein zweites Mal buchen. Umgesetzt in `src/js/app.js` (eine Zeile) — der
Freigabe-Stand `desktop/release/mobile-sources.json` ist mit dem neuen Hash nachgezogen.

**Enum-Erweiterung.** `interval` in `model.mjs` kennt jetzt `quarterly` und `halfyearly`
(`anchorDay` dort `1..31`). `forecast.mjs` (Plantermine) und `distribution.mjs` (Verteilungs-
Vorschlaege) rechnen beide Intervalle mit.

**Auswertung (`contract-analysis.mjs`).**

| Funktion | Inhalt |
|---|---|
| `fixedCosts(contracts)` | Monats- und Jahresrate je Art und insgesamt; Einnahmevertraege getrennt; beendete und pausierte Vertraege zaehlen nicht |
| `insuranceOverview(contracts)` | Anbieter, Art, Jahresbeitrag, naechste Faelligkeit, Kuendigungsfrist (aus `attributes.noticePeriod` in Tagen) |
| `priceChanges(contracts)` | Preisaenderungen aus `amountHistory` |
| `missingPayments(contracts, transactions)` | erwartete Termine ohne Buchung (ueberfaellig) und der naechste offene Termin |
| `unassignedRegularExpenses(transactions)` | regelmaessige Ausgaben ohne Vertrag |
| `contractOverview(data)` | die fertige Uebersicht fuer die Oberflaeche |

**Oberflaeche.** Der neue Bereich „Vertraege“ (`desktop/ui/contracts-ui.mjs`, Navigation in
`desktop/ui/main.mjs`) zeigt die Vertraege nach Art mit Eigenschaften, zugeordneten Buchungen und
Betragsverlauf, die Auswertung und die Vorschlaege.

**Abnahme.** `desktop/CONTRACT.md` (Vertragsfelder, Intervalle), `desktop/SYNC.md` (Rundlauf) und
`desktop/UI-CONTRACT.md` (Bereich) sind im selben Commit nachgezogen. Der Rundlauf iPhone ↔ Mac
ist belegt: `tests/sync.test.mjs` zeigt, dass die Vertragsfelder Push und Pull byteweise ueberleben;
`tests/mobile-offline.test.mjs` zeigt, dass der mobile Backup-Import jeden Record-Feld mitnimmt
und der iPhone `autoBook: false` nicht materialisiert.

### 7.8 Revolut-Restarbeit (11.12.2026)

Nach der Entscheidung vom 11.12.2026 wird zuerst die Revolut-Restarbeit abgeschlossen, bevor die
Belegerfassung beginnt. Drei Punkte:

**(a) Mehrwährungs-Umbuchung.** Revolut schreibt **je Waehrungstausch zwei Zeilen** mit
**denselben Abschlusszeitstempel**: eine in der abgegebenen, eine in der erhaltenen Waehrung.
Der Adapter paart sie (`core/statements/revolut.mjs`): genau zwei Zeilen mit demselben
Zeitstempel, gegenlaeufiges Vorzeichen und verschiedene Waehrungen ergeben ein Paar. Beide Zeilen
tragen danach `exchange = {fromAmountCents, fromCurrency, toAmountCents, toCurrency}`.

* Mehr als zwei Zeilen mit demselben Zeitstempel: Warnung `EXCHANGE_AMBIGUOUS`, **kein** Raten.
* Gegenprobe an der echten Datei: 2 Paare — 2.445,00 USD → 2.087,06 EUR (29.04.2026 09:46:36)
  und 0,04 USD → 0,03 EUR (12.10.2026 05:56:46).

Das Ledger kann eine solche Umbuchung nun abbilden: `transfers[]` erlaubt zusaetzlich
`fromCurrency?`, `toCurrency?` und `toAmountCents?` (positiver Cent-Integer). Der Saldo rechnet
beim Zielkonto den umgerechneten Betrag (`toAmountCents ?? amountCents`) — im Mac-Kern und
auf dem iPhone gleich. `toAmountCents` ohne `toCurrency` ist ungueltig; eine Waehrungskennung
muss aus drei bis fuenf Grossbuchstaben bestehen.

**Gebucht wird der Tausch weiterhin nicht** (F7): die Vorschau nennt beide Seiten
(„Währungstausch: 2.445,00 USD → 2.087,06 EUR — nicht gebucht“), die Zeilen bleiben in der
Vorschau. Siehe die offene Frage F13.

**(b) Materialisierung auf dem iPhone (F12 geschlossen).** `isDue` in `src/js/app.js` kennt jetzt
`quarterly` und `halfyearly`: der Anker faellt in jedem 3. bzw. 6. Monat ab dem Startmonat.
`yearly` bleibt ein Desktop-Zusatz (Vertrag: der Termin folgt Monat und Tag von `startDate`).

**(c) Vorschau.** Der Screen „Import“ zeigt die Waehrungstausche als eigene Liste und die
Musterliste **nach Gewicht** (die groesssten Muster zuerst) mit dem Fortschritt
(„X von Y Mustern zugeordnet“). Das ist die Unterstuetzung fuer die Zuordnung der 925 Zeilen ohne
Kategorie und der 12 Zeilen ohne Gegenkonto: die Zuordnung selbst erfolgt durch den Nutzer im
Screen, jede Bestaetigung wird eine Regel.

Zusaetzlich ist der Warntext der Datei an F9 angepasst: bei mehreren Waehrungen wird nicht mehr
auf ein Konto je Waehrung verwiesen, sondern darauf, dass nicht umgerechnet wird und die
Zuordnung einmal fuer die ganze Datei erfolgt.

## 8. Risiken und Fallstricke

| # | Risiko | Wirkung | Gegenmassnahme |
|---|---|---|---|
| R1 | **Hash-Änderung** durch neue Felder | einmaliger Sync-Konflikt („beide geändert") | erklären; leere Listen werden nicht gehasht (5.4) |
| R2 | **Doppelbuchung** durch iPhone-Materialisierung | doppelte Ausgaben | `autoBook: false` + eine Zeile `src/js/app.js` (5.2) |
| R3 | `meta.version` anheben | stille Re-Seeding in der PWA | Version bleibt 2 (6.3) |
| R4 | `parseEuroCents` auf englische Dezimalzahlen | **still falscher Betrag** | eigener Parser (5.5) |
| R5 | Neuer Feldname passt auf den Geheimfilter | Datensatz wird abgewiesen | `persistence.mjs:8-21`, `sync.mjs:6-19`, `Storage.swift:293` — die Namen `token, secret, credential, api_key, access_key, authorization, private_key` sind zu meiden; unsere Namen sind sauber |
| R6 | Neue Top-Level-Liste in der nativen Pflichtstruktur | Altstände brechen | `importRules` **nicht** in `rootArrays` (B3) |
| R7 | Journal-Kandidat lehnt die neue Liste ab | **Sync bricht vollständig** | `Storage.swift:640` (B1) |
| R8 | Swift ↔ JS Fingerprint-Parität | Dauer-Konflikte | Die Import-Fingerprints sind **lokal** (Import-Dedupe) und kein Sync-Fingerprint ⇒ keine Parität mit `canonicalHash` (`Storage.swift:683-706`) nötig |
| R9 | Regel ohne Kategorie | `REFERENCE` beim Normalisieren | Kategorie im Dialog verlangen (4.2) |
| R10 | Undo löscht nachträglich bearbeitete Buchungen | Datenverlust | `import.importedAt` + Verweigerung mit Meldung (4.4) |
| R11 | CSV-Panel blendet die Datei aus | Import unbenutzbar | `Host.swift:117` (B4) |
| R12 | Deutsche Revolut-Kopfzeilen (`Art`, `Produkt`, …) | Datei wird nicht erkannt | `detect()` erkennt beide Varianten (Frage F2) |
| R13 | `recurringId` auf Transaktionen ohne Existenzprüfung | kein Fehler — gewollt | Vertrags-Provenienz überlebt gelöschte Regeln (`model.mjs:190-191`) |

---

## 9. Offene Fragen (gesammelt, wie im Auftrag)

| # | Frage | Warum sie wichtig | Vorschlag |
|---|---|---|---|
| **F1** | ~~Vorzeichen und Semantik der `Fee`-Spalte~~ | **beantwortet** an der echten Datei: Gebühr ist positiv und **zusätzlich**; Wirkung auf den Kontostand = `Betrag − Gebühr`. Alle 7 Gebührzeilen bestätigt. | umgesetzt in P1 (Abschnitt 7.3) |
| **F2** | ~~Deutsche Spaltenköpfe unterstützen?~~ | **beantwortet:** die echte Datei ist deutsch (`Art, Produkt, Datum des Beginns, Datum des Abschlusses, Beschreibung, Betrag, Gebühr, Währung, Status, Kontostand`). Der Adapter erkennt beide Sprachfassungen. | umgesetzt in P1 |
| **F3** | **Produkt → Konto.** `Product` (`Current`, `Deposit`) auf welches CashCount-Konto? | `accountId` ist Pflicht (`model.mjs:159-170`) | im Import-Dialog **einmalig** je Datei wählen, Vorschlag = Standardkonto |
| **F4** | **Kategorie „Bankgebühren"**: anlegen oder muss sie existieren? | Kategorie muss ein Blatt mit Typ `expense` sein | **beantwortet (Nutzerentscheid):** Die Kategorie wird beim **ersten Import automatisch angelegt**, ohne Rückfrage. Ausgabe-Blatt, ohne Eltern. Die ID kommt von außen (`ensureFeeCategory`), der Core ratet sie nicht. |
| **F5** | **Position von `importRules`: top-level oder `budget.importRules`?** | 2 Eingriffe mehr vs. sauberere Semantik | **top-level** (5.4) |
| **F6** | **Erstintervall der Regel**: `startDate` = Datum der ersten importierten Buchung, `lastRun` = dieselbe? | verhindert, dass die iPhone-Regel den importierten Monat noch einmal materialisiert | **beantwortet (Nutzerentscheid):** `startDate` **und** `lastRun` stehen auf dem Datum der ersten importierten Buchung. Beispiel: importierte Buchung am 15.03.2026 → `startDate: 2026-03-15`, `lastRun: 2026-03-15`. |
| **F7** | **Was passiert mit `Transfer`- und `Umtausch`-Zeilen?** | in der echten Datei 121 Transfers und 4 Umtausche | **beantwortet (Nutzerentscheid, Option 4):** Transfer-Zeilen werden **nicht pauschal** behandelt, sondern je Zeile eingordnet — siehe Abschnitt 7.6. `Umtausch` wird **nicht gebucht**, nur in der Vorschau mit dem Hinweis „Währungstausch"; eine Gebühr auf der Umtauschzeile wird trotzdem als Ausgabe „Bankgebühren" gebucht. Offen bleibt die Mehrwährungs-Umbuchung (`fromAmountCents`/`toAmountCents`) als eigenes späteres Paket. |
| **F8** | **Testzahlen im Auftrag** („Node 302, Swift 272") | veraltet | **geklärt:** aktuell **535** Node-Tests (510 bestehende + 25 neue aus P1), alle grün. Die Swift-Zahl ist neu zu messen (P3/P8) |
| **F9** | **Konto je Währung:** Wie wird der USD-Teil der Datei einem CashCount-Konto zugeordnet? | die echte Datei enthält EUR **und** USD | **beantwortet:** ein **Konto für die ganze Datei** (Nutzerentscheidung). Damit landen EUR- und USD-Buchungen im selben Konto. Folge: das Konto führt gemischte Währungen; es wird **nie** umgerechnet, die Währung bleibt an jeder Buchung sichtbar. Der Adapter meldet die Währungen weiterhin (`MULTIPLE_CURRENCIES`), die Zuordnung erfolgt einmal je Datei. |
| **F10** | **Fingerprint-Definition** (Abweichung vom Auftrag) | Der Kontostand läuft über den Exportzeitraum; mit ihm im Fingerprint wäre derselbe Vorgang in einem späteren Export **nicht** mehr erkennbar | **beantwortet und umgesetzt:** Fingerprint über Begleitzeitstempel (Sekunden), Typ, Produkt, Währung, Betrag in Cent, normalisierte Beschreibung. Kontostand als `import.balanceCents`, nur Zusatzhinweis. Laufende Nummer bei Kollision innerhalb einer Datei, Rückfall auf Datum + laufende Nummer bei fehlender Uhrzeit |

| **F11** | **Vertragszuordnung ueber Textmuster:** ein Vertrag findet seine Buchungen ueber `match.patterns` (normalisierter Text). | ein Muster trifft nur den exakt normalisierten Text; eine geaenderte Beschreibung loest den Vertrag | **als Entwurfsentscheid umgesetzt:** Der Verweis `recurringId` wird bewusst **nicht** gesetzt — sonst aenderte sich der Fingerabdruck der Buchung und der Import-Rueckgang wuerde mit `IMPORT_EDITED` verweigern. Eine geaenderte Beschreibung loest den Vertrag; der Nutzer legt ihn dann neu an. Alternative fuer spaeter: Zuordnung ueber Kategorie und Konto statt ueber Text. |
| **F12** | **Materialisierung auf dem iPhone:** `isDue` in `src/js/app.js` kennt nur `daily`, `weekly` und `monthly`. | ein Vertrag mit `quarterly` oder `halfyearly` wuerde vom iPhone nie gebucht | **geschlossen (Abschnitt 7.8):** `isDue` kennt jetzt `quarterly` und `halfyearly`; der Anker faellt in jedem 3. bzw. 6. Monat ab dem Startmonat. `yearly` bleibt ein Desktop-Zusatz. |
| **F13** | **Waehrungstausch buchen:** Die Umtauschpaare sind belegt (2.445,00 USD → 2.087,06 EUR). Sollen sie als Umbuchung zwischen zwei Konten gebucht werden? | das Ledger kann es abbilden (`toAmountCents`), aber F9 fuehrt **ein** Konto fuer die ganze Datei — ein Tausch zwischen zwei Kontoen setzt zwei Konten voraus | **offen, bewusst nicht gebucht (F7):** Die Zeilen bleiben in der Vorschau und werden mit beiden Seiten benannt. Zum Buchen braeuchte es entweder ein Konto je Waehrung (im Widerspruch zu F9) oder eine eigene Kontenwahl fuer die Tauschzeilen. Die Entscheidung faellt mit der Frage, ob das Konto-Modell eine Waehrungsdimension bekommt. |
---

## 10. Abnahme-Kriterien für dieses Paket

1. Dieses Dokument ist freigegeben.
2. `docs/import/DATENMODELL.md` ist die verbindliche Grundlage für P1–P8.
3. Alle offenen Fragen F1–F13 sind beantwortet oder als bewusst offen markiert.
4. Der Änderungskatalog (Abschnitt 6) wird bei jeder Umsetzung abgearbeitet und im Code
   nachvollziehbar gehalten.
5. **Stand der Umsetzung:** 664 Node-Tests grün, 487 native Assertions, `desktop/scripts/verify-release.sh`
   meldet `STATUS=PASS` (Ressourcenabschluss, Quellsyntax, Node- und Native-Tests, Snapshot stabil,
   mobile Baseline). Die Vertragsfelder überstehen den Sync byteweise (`tests/sync.test.mjs`), der
   mobile Backup-Import nimmt jeden Record-Feld mit (`tests/mobile-offline.test.mjs`).

---

## 11. Was dieses Paket **nicht** ändert

* **Kein** Sync-Formatumbau: Ledger v2 und Budget v1 bleiben, `meta.version` bleibt 2,
  `budgetDesktopVersion` bleibt 1.
* **Keine** Änderung an bestehenden Pflichtfeldern, keine Umbenennung.
* **Keine** Löschung von Daten, kein Eingriff in echte Bestände.
* **Kein** Import auf der iPhone, **keine** Import-UI in `src/`.
* **Keine** Kontakte, kein Personenmodell.
* **Keine** Änderung an `desktop/SYNC.md` **vor** der Implementierung — die Vertragsstexte
  werden im selben Commit nachgezogen, in dem die Struktur geändert wird
  (`desktop/SYNC.md:3` Formatdefinition, `desktop/CONTRACT.md:5` Wurzel, `:26` Ledger,
  `desktop/SYNC.md:81` Muster „leere Liste").

