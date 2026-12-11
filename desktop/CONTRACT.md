# CashCount Desktop-Datenvertrag v1

**Verbindlich für `desktop/core/*.mjs`.** `budgetDesktopVersion: 1` ist die einzige akzeptierte Version. Alle Funktionen erhalten und liefern gewöhnliche JSON-Daten; sie verändern Eingaben nie. Geld ist stets ein sicherer ganzer Centbetrag (`Number.isSafeInteger`), nie Gleitkomma-Euro. Buchungs-, Transfer- und Regelbeträge sind strikt positiv; Anfangsbestände, Prognosesalden und Budgetreste dürfen negativ sein. Ein Kalendertag ist `YYYY-MM-DD` im lokalen Kalender, ein Monat `YYYY-MM`; kein UTC-Parsing zur Monatszuordnung. IDs sind nichtleere Strings und werden bei Übernahme unverändert bewahrt. Unbekannte Felder in Ledger-Datensätzen bleiben erhalten.

## Wurzel

```js
{
  budgetDesktopVersion: 1,
  ledger: { settings: {}, accounts: [], categories: [], transactions: [], transfers: [], recurring: [] },
  budget: { months: [], templates: [], carryovers: [], areas: [], allocations: [] },
  plans: { events: [], links: [] },
  goals: [],
  envelopes: { settings: null, buckets: [], allocations: [] },
  refunds: [],
  annotations: [],
  importRules: []
}
```

`createEmptyDesktopData()` liefert genau diese leere Struktur; sie erzeugt weder Konten noch echte Buchungen. `normalizeDesktopData(input)` prüft alles und liefert eine **tiefe Kopie** im kanonischen Shape. Fehlende optionale Bereiche/Arrays (einschließlich `annotations`, `importRules`, `budget.areas` und `budget.allocations` in Alt-v1-Daten) werden leer ergänzt; bei alten v1-Zielen werden `purposeId: goal.id` und `assignments: []` ergänzt, ein Ereignis mit `goalId` erbt bei fehlendem `purposeId` den Zweck des Ziels, und bei Einträgen in `annotations[]` wird ein fehlendes `tags` kanonisch als `[]` ergänzt. Unbekannte Wurzel- und Planfelder werden abgewiesen, unbekannte Ledger-Felder erhalten. Fehler werfen `ModelValidationError` mit `code` und `path`; nach Fehler gibt es keine Teilmutation. `validateDesktopData(input)` ist ein Alias der Normalisierung. `validateLedger(input)` validiert und kopiert nur die sechs Ledger-Bereiche. `isCalendarDay`, `isCalendarMonth`, `monthOfDay`, `assertSafeCents`, `addCents` sind die gemeinsamen Zeit- und Geldhelfer.

**Zweck- und Referenztypen:** `goal.id` ist die Zielreferenz für `plans.events[].goalId`; `goal.purposeId` ist eine separate Zweckkennung für die fachliche Zuordnung von Ziel, Kategorieplan und Fälligkeit. Fehlt sie im v1-Eingang, gilt `goal.id`. Jede Ziel-Zweckkennung ist eindeutig. `categoryLimits[].purposeId` und `plans.events[].purposeId` sind optionale Zweckkennungen; sie dürfen auch einen Zweck ohne Ziel bezeichnen. Bei einem Ereignis mit `goalId` wird ein fehlender `purposeId` kanonisch aus `goal.purposeId` übernommen; sind beide angegeben, müssen sie übereinstimmen. `goalId` bezeichnet dieselbe Verpflichtung und erzeugt keine zweite Reservierung. Umschläge haben ihren eigenen `bucketId`-Namensraum; eine gleichlautende Zielkennung begründet allein keine Kollision. IDs werden nicht aus Namen, Kategorien, Betrag oder Datum erraten.

**Ziel-Fortschritt:** `goals[].assignments: [{id,month,assignedCents}]` enthält virtuelle Monatszuweisungen. Jede ID ist innerhalb dieses Ziels eindeutig; `month` ist ein lokaler Kalendermonat, `assignedCents` ein nichtnegativer sicherer Cent-Integer. Die Summe muss ebenfalls sicher sein. Eine Zuweisung ist weder Ledger-Buchung noch eigenes Konto. `goals[].startMonth?` ist optional; `dueDate?` ist der einzige gespeicherte Fälligkeitstag (`targetDate` ist kein Vertragsfeld). `monthlyContributionCents` bleibt eine Planrate und schreibt keine Zuweisung automatisch.

### Ledger (Format der bestehenden `src`-Stores, nur gelesen/importiert)

- `settings`: Objekt; `defaultAccountId?` muss auf Konto zeigen.
- `accounts[]`: `{id,name,startBalanceCents,order?,archived?,...}`. Anfangsbestand ist sicherer vorzeichenbehafteter Cent-Integer; Name nichtleer. IDs und Namen jeweils eindeutig.
- `categories[]`: `{id,name,type:'expense'|'income'|'both',parentId?:string|null,group?,order?,archived?,...}`. Elternreferenz existiert; keine Zyklen. Der mobile Bestand erlaubt gemischte Eltern-/Kindtypen bei `both`; der Import deutet sie nicht um. Ausgabe-Kategorielimits beziehen sich auf `expense`- oder `both`-Blatt-IDs.
- `transactions[]`: `{id,date,type:'expense'|'income',amountCents,accountId,categoryId,recurringId?:string|null,...}`. Betrag positiv; Konto existiert; eine vorhandene Kategorie akzeptiert die Flussart (`both` akzeptiert beide). Gelöschte Kategorien und `recurringId` aus historischen mobilen Buchungen bleiben als Provenienz unverändert erhalten.
- `transactions[].import?`: optionale Import-Provenienz `{source:string,batchId:string,fingerprint:string,rawDescription?:string,completedAt?:day,importedAt?:string,balanceCents?:integer}`. `batchId` und `fingerprint` sind innerhalb des Objekts Pflicht, das Objekt selbst ist optional. Der Fingerprint ist der SHA-256 über Begleitzeitstempel (Sekunden), Typ, Produkt, Waehrung, Betrag in Cent und normalisierte Beschreibung; er enthaelt **keinen** Kontostand, weil der Kontostand ueber den Exportzeitraum laeuft. `balanceCents` ist deshalb nur ein gespeicherter Zusatzhinweis. Das Feld gehoert zum mobilen Ledger, damit der Dedupe beim naechsten Import denselben Vorgang wiedererkennt.
- `transfers[]`: `{id,date,amountCents,fromAccountId,toAccountId,...}`. Beide Konten existieren und sind verschieden. Transfer zählt nicht zum Ausgaben-Ist.
- `recurring[]`: `{id,type,amountCents,accountId,categoryId,interval:'daily'|'weekly'|'monthly'|'yearly',anchorDay?,startDate,endDate?,lastRun?,active?,...}`. Datums- und Referenzregeln wie Buchung; Enddatum nicht vor Startdatum. `anchorDay` darf fehlen. Beim mobilen Format ist er für `daily` gleich `1`, für `weekly` ein Wochentag `0..6` (Sonntag `0`, Samstag `6`), für `monthly` ein Monatstag `1..31` (am Monatsende begrenzt). `yearly` ist ein Desktop-Zusatz: der Termin folgt Monat und Tag von `startDate`; ein vorhandener `anchorDay` muss dessen Tag entsprechen. Das mobile Ledger-v2-JSON wird dafür nicht erweitert oder umgeschrieben.

IDs sind innerhalb jedes Arrays eindeutig; `transactions` und `transfers` teilen zusätzlich einen Ereignis-Namensraum. Ein Legacy-Ledger mit fehlenden `accountId`-Feldern muss **vor** Normalisierung explizit und verlustfrei konvertiert werden; der Core rät keine Referenzen.

### Einfacher Soll/Ist-Plan, strikt getrennt von Umschlägen

- `budget.months[]`: `{month, limitCents:null|nonnegativeInteger, categoryLimits:[{categoryId,limitCents,purposeId?}], templateId?:string|null}`. Ein Datensatz je Monat. `null` bedeutet „kein Gesamtlimit“; `0` ist ein echtes Limit. Kategorien sind vorhandene Ausgabe-Blätter, auch vom Typ `both`, innerhalb eines Monats eindeutig. Kategoriegrenzen sind Aufteilungen des Gesamtlimits; ihre Summe darf ein gesetztes Gesamtlimit nicht überschreiten. Sie sind keine zusätzlichen Ausgaben oder Guthaben. Ein neuer Monat hat ohne ausdrückliche Kopie keinen Plan.
- `budget.templates[]`: `{id,name,limitCents:null|nonnegativeInteger,categoryLimits:[{categoryId,limitCents,purposeId?}]}`. Kopieren ist eine ausdrückliche Aktion des Aufrufers; Vorlage ist keine Buchung.
- `budget.carryovers[]`: `{month, mode:'off'|'positive'|'signed'}`. Standard bei fehlendem Datensatz: `off`; gilt für den Übergang **in** diesen Monat. Übertrag verändert nie Konten. Ein Datensatz je Monat.

`IstBrutto` ist die Summe aller gebuchten Ausgaben mit Buchungsmonat, auch ohne Kategorielimit. `Planrest = Monatslimit + expliziter Übertrag − IstBrutto`; ohne Limit ist der Rest `null`. Einnahmen, Transfers, Ziele, Planereignisse und Regeln sind kein Ist. Negative Reste bleiben negativ. Erstattungen werden nur in **separat beschrifteten Nettoauswertungen** verrechnet.

### Kontokalibrierung und direkte Erfassung

`budget.calibrations?` ist ein optionales Array mit höchstens einem Beleg je Konto: `{accountId,date,balanceCents,appliedStartBalanceCents,originalStartBalanceCents}`. Konto existiert, Datum ist ein lokaler Kalendertag, sämtliche Beträge sind sichere vorzeichenbehaftete Cent-Integer. Fehlendes Feld in alten v1-Beständen bleibt fehlend; keine sonstige Shape-Änderung. Unbekannte Felder und doppelte Konten werden abgewiesen.

`balanceCents` ist der gewünschte Kontostand **zu Beginn** von `date`. Neuer Ledger-Anfangsbestand = Zielstand minus Netto aller Buchungen und Transfers **vor** dem Stichtag. Buchungen am Stichtag zählen danach; Historie wird weder gelöscht noch als neue Einnahme/Ausgabe korrigiert. `originalStartBalanceCents` bewahrt den Anfangswert vor der ersten Kalibrierung, `appliedStartBalanceCents` den zuletzt gesetzten Offset. Spätere Änderungen aus anderen Geräten werden nicht unbemerkt übermalt; die Einstellungen zeigen eine abweichende Stichtagsrechnung. Konfigurierte Zusatzkonten akzeptieren nach Kalibrierung ihren ursprünglichen Konfigurationswert nur mit passendem Original- und angewandtem Beleg.

Die Startmaske erzeugt gewöhnliche Ledger-v2-Buchungen oder Transfers mit UUID, lokalem Datum, positiven sicheren Centwerten, aktiven Konten und passenden aktiven Blattkategorien. Eine optionale Desktop-Zuordnung wird im selben Root-Write gespeichert. Neue Desktop-Buchungen vor dem kalibrierten Startdatum werden mit Hinweis abgewiesen; bestehende Historie bleibt gültig.

`ledger.transactions[].place?` bewahrt optionale iOS-Ortsprovenienz: `{id,name,latitude?,longitude?,accuracyMeters?}`. GPS-Daten enthalten endliche Koordinaten in ihren geografischen Grenzen und nichtnegative Genauigkeit; rein manuelle Orte haben nur ID/Name. Die iOS-Erfassung erzeugt diese Daten nach bewusster Standortaktivierung. Wie andere harmlose Ledger-Metadaten bleiben sie bei Import, Backup und Sync erhalten. Desktop-Ausgaben/Auswertungen verwenden den Ortsnamen als Vorgabe für Ort/Geschäft, explizite Desktop-`annotations` haben Vorrang. Die ursprüngliche Ortsprovenienz wird durch Desktop-Zuordnung nicht verändert.

### Ziele, Fälligkeiten, Szenarien

- `goals[]`: `{id,name,targetCents,monthlyContributionCents,purposeId,assignments:[{id,month,assignedCents}],startMonth?:month,dueDate?:day|null,categoryId?:expenseLeafId|null,archived?:boolean}`; Beträge nichtnegativ. Zielbeitrag und Zuweisungen sind Planmarkierungen und keine zusätzlichen Ist-Ausgaben oder Kontogutschriften.
- `plans.events[]`: `{id,date,amountCents,type:'expense'|'income'|'transfer',accountId?,fromAccountId?,toAccountId?,categoryId?,goalId?:string|null,purposeId?:string,recurringId?:string|null,occurrenceDate?:day,note?}`. Positive Beträge; Referenzen passen zum Typ; aktive `recurringId` verweist weiter streng auf eine bestehende Regel. `occurrenceDate` ist nur mit `recurringId` zulässig und bezeichnet den ausdrücklich abgeglichenen Regeltermin, unabhängig vom Zahlungstag. Fälligkeit ist Plan, nie Buchung.
- `plans.links[]`: `{id,eventId,transactionId?:string,transferId?:string,amountCents?:positiveInteger,occurrenceDate?:day}`. Genau ein gebuchtes Ziel; ein Ereignis höchstens einmal abgeglichen. `amountCents?` ist der ausdrücklich abgeglichene Teilbetrag und darf weder Planereignis noch Buchung übersteigen. `occurrenceDate?` setzt ein Ereignis mit aktiver `recurringId` voraus. Ohne diese Felder gilt der bisherige volle Einzelabgleich. Der Abgleich verhindert doppeltes Zählen in Prognosen.
- Was-wäre-wenn-Szenarien werden **nicht gespeichert**: Aufrufer geben Kopien von Ereignissen mit Probeänderungen an Rechenfunktionen. Der Core schreibt keinen Ledger-Eintrag.

### Gedeckte Umschläge und Erstattungen

- `envelopes.settings`: `null` (aus) oder `{fundingAccountIds:[accountId],overdraft:'reject'|'allowNegative'}`. Finanzierung zählt ausschließlich den überprüften Istbestand der genannten Konten; weder Soll-Limits noch erwartete Einnahmen finanzieren Umschläge.
- `envelopes.buckets[]`: `{id,name,categoryIds:[expenseLeafId],goalId?:goalId,archived?:boolean}`; Kategorie höchstens einem Umschlag zugeordnet. `goalId` ist eine **freiwillige ausdrückliche** Referenz auf ein bestehendes Ziel; je Ziel ist höchstens ein Umschlag verknüpft. Ohne Referenz wird keine Zieldeckung aus Kategorie, Name oder Zweckkennung erraten. Alte v1-Daten ohne `goalId` bleiben gültig.
- `envelopes.allocations[]`: `{id,month,bucketId,amountCents}`; Betrag nichtnegativ. Zuweisungen und verfügbare Mittel sind in der Umschlagrechnung gegen die Finanzierungsbasis zu prüfen; der Datensatz allein behauptet keine Deckung.
- **Gemeinsame Geldbasis:** `summarizeFunding(canonicalRoot, {asOfDate})` aus `core/funding.mjs` liefert `{envelopeReport, coveredByGoalId, coveredByPurposeMap}`. Die beiden Deckungskarten enthalten die positiven Restmittel des jeweils ausdrücklich verknüpften Umschlags, sonst `0`; bei nicht gedecktem oder ausgeschaltetem Pool überall `0`. `envelopeReport` ist die unveränderte Rechnung von `summarizeEnvelopes` **ohne zusätzliche Zielreservierungen**. Zielbeitrag, Kategorieplan, Planereignis und virtuelle Zielzuweisung sind keine reale Reserve. `summarizeDesktopGoals` begrenzt die nachgewiesene Zieldeckung auf `min(offenes Ziel, gedeckter Umschlagrest)`, unabhängig vom virtuellen Planfortschritt; `freeUseDeductionCents` ist dort nur der ungedeckte offene Teil. Eine gebuchte Zielzahlung ist einmal Ist; der Umschlagrest berücksichtigt zugeordnete Kategorieausgaben. Die Gleichung `Istbasis = freie Mittel + reale positive Umschlagreserven` gilt weiterhin. UI-Aufrufer verwenden diesen Helper statt aus Monatsraten `otherReservations` zu erzeugen; sie können `bucket.goalId` ausdrücklich setzen und Planfortschritt und reale Deckung getrennt anzeigen.
- `refunds[]`: `{id,expenseTransactionId,refundTransactionId,amountCents}`. Ausgabe und Einnahme müssen existieren, Verknüpfungsbetrag positiv. Summierte Links dürfen weder Ausgabe noch Einnahme übersteigen. Nettoausgabe im Monat der **Erstattung** kann negativ sein; Kategoriezuordnung folgt der Originalausgabe, auch nach späterer Bearbeitung der Kategorienplanung. Unverknüpfte Einnahmen bleiben außen vor.

### Verteilungsmatrix (`budget.areas[]`, `budget.allocations[]`)

Rückwärtskompatible Erweiterung innerhalb von `budgetDesktopVersion: 1` nach dem Muster `annotations[]`: Der verfügbare Betrag eines Monats („zur Verfügung“ = `budget.months[].limitCents`) wird auf Bereiche verteilt (Rücklagen, Fixkosten, wiederkehrende und variable Ausgaben, Umschläge, einmalige Posten). Fehlen `budget.areas`/`budget.allocations` in älteren Backups oder Sync-Dateien, ergänzt `normalizeDesktopData(input)` sie kanonisch als `[]`; alle bisherigen Daten bleiben gültig. Allokationen sind **reine Planmarkierungen**: sie erzeugen nie Buchungen und ändern nie Konten, Umschläge, Ziele oder `categoryLimits`. Exportiert werden `AREA_KINDS`, `ALLOCATION_PRIORITIES`, `ALLOCATION_COST_TYPES` (eingefrorene Arrays).

- `budget.areas[]`: `{id, name, kind, order?}`. `id` gültige ID, eindeutig. `name` getrimmt, 1–60 Zeichen, case-insensitiv eindeutig. `kind` einer von `reserve|fixed|recurring|variable|envelope|oneoff` (`AREA_KINDS`). `order` optional, nichtnegativer sicherer Integer. Unbekannte Felder werden abgewiesen.
- `budget.allocations[]`: `{id, month, areaId, label, amountCents, priority?, costType?, categoryId?, bucketId?, goalId?, recurringId?}`; Allowlist, unbekannte Felder werden abgewiesen.
  - `id` eindeutig; `month` lokaler Kalendermonat `YYYY-MM`; `areaId` muss in `budget.areas` existieren; `label` getrimmt, 1–80 Zeichen; `amountCents` nichtnegativer sicherer Cent-Integer (nie Float).
  - `priority`: fehlt, `null` oder `must|should|could` (`ALLOCATION_PRIORITIES`). Standard ist **nicht gesetzt**; „Soll“ ist höchstens ein Beschriftungsvorschlag der Oberfläche und wird nie stillschweigend gespeichert.
  - `costType`: fehlt, `null` oder `fixed|variable|one_off` (`ALLOCATION_COST_TYPES`). Fehlt er, leitet die Rechenlogik ihn aus `area.kind` ab: `fixed→fixed`, `variable`/`envelope→variable`, `oneoff→one_off`, `reserve`/`recurring→fixed`. Das Modell speichert die Ableitung nie.
  - Referenzen: höchstens **eine** der Angaben `categoryId` (vorhandene, nicht archivierte Kategorie vom Typ `expense` oder `both`; auch Oberkategorien, das Ist umfasst Unterkategorien), `bucketId` (`envelopes.buckets`), `goalId` (`goals`), `recurringId` (`ledger.recurring`). `null` zählt als nicht gesetzt. Jede gesetzte Referenz muss auf ein existierendes Objekt zeigen. Je Monat darf eine `categoryId` nur in **einer** Allokation vorkommen (`DUPLICATE`); `bucketId`/`goalId`/`recurringId` dürfen mehrfach vorkommen.
  - Monatsregel: Eine Allokation verlangt einen `budget.months`-Datensatz mit `limitCents != null` (`REFERENCE` auf `.month`). Σ `amountCents` der Allokationen eines Monats ≤ `limitCents`; Überplanung wird mit `PLAN_OVERALLOCATION` abgewiesen, der nicht verplante Rest ist damit nie negativ speicherbar. Die Summe wird exakt mit `addCents` gebildet. Das bestehende Σ `categoryLimits` ≤ `limitCents` gilt unverändert und unabhängig davon.
  - Fehlermeldungen dieser Prüfungen sind deutsch; Codes: `UNKNOWN_FIELD`, `ID`, `DUPLICATE`, `STRING`, `ENUM`, `INTEGER`, `MONTH`, `CENTS`, `REFERENCE`, `PLAN_OVERALLOCATION`, `CENTS_OVERFLOW`.
- **Rechenlogik** (reine Funktionen in `core/distribution.mjs`, nicht Teil des Modells): Ist je Allokation: `categoryId` → gebuchte Ausgaben des Monats dieser Kategorie inklusive Unterkategorien; `recurringId` → Ist-Buchungen des Monats mit dieser `recurringId`; `goalId`/`bucketId`/ohne Referenz → Ist `null` (virtuelle Zielzuweisung zählt nie als Ist). Bereichs-Ist = Summe der vorhandenen Ist-Werte, `partial`, wenn Allokationen ohne Ist-Beleg enthalten sind. Rest je Allokation = `amountCents − Ist` (nur bei vorhandenem Ist; negativ bleibt negativ). Nicht verplant = `limitCents − Σ Allokationen`. Anteile in Basispunkten (Integer). Planvorschläge sind reine Funktionen und speichern nie.

### Buchungs-Zuordnungen (`annotations[]`)

Rückwärtskompatible Erweiterung innerhalb von `budgetDesktopVersion: 1` für desktop-seitige Ausgaben- und Buchungs-Metadaten ohne Änderung am mobilen Ledger-v2-JSON. Fehlt `annotations` im v1-Eingang (ältere Backups oder Sync-Dateien), ergänzt `normalizeDesktopData(input)` es kanonisch als `[]`.

- `annotations[]`: `{transactionId, costType?: 'fixed'|'variable'|'one_off'|null, scope?: 'private'|'business'|null, merchant?: string|null, location?: string|null, tags?: string[], note?: string|null}`. Zulässige Felder (Allowlist): `transactionId`, `costType`, `scope`, `merchant`, `location`, `tags`, `note`; unbekannte Felder werden abgewiesen.
- `transactionId`: Pflicht, gültige ID (`id`), eindeutig innerhalb `annotations[]`, muss auf eine existierende Buchung in `ledger.transactions` verweisen (keine Transfers).
- `costType`: optional/nullable; wenn nicht `null`, einer der Werte `'fixed'`, `'variable'`, `'one_off'`.
- `scope`: optional/nullable; wenn nicht `null`, einer der Werte `'private'`, `'business'`.
- `merchant`: optional/nullable; wenn nicht `null`, getrimmter nichtleerer String (`v === v.trim()`), höchstens 120 Zeichen.
- `location`: optional/nullable; wenn nicht `null`, getrimmter nichtleerer String (`v === v.trim()`), höchstens 120 Zeichen.
- `tags`: optional (fehlt -> kanonisch als `[]` ergänzt); wenn vorhanden, Array aus höchstens 20 getrimmten nichtleeren Strings (`v === v.trim()`), je höchstens 40 Zeichen, case-insensitiv eindeutig (`t.toLowerCase()`).
- `note`: optional/nullable; wenn nicht `null`, getrimmter nichtleerer String (`v === v.trim()`), höchstens 500 Zeichen.

Der Editor stellt Tags kommagetrennt dar. Tags mit Komma oder Anführungszeichen werden gequotet, innere Anführungszeichen verdoppelt (z. B. `"Obst, Gemüse"`). Dies ist ausschließlich Ein-/Ausgabeformat für Textfelder; persistiert und synchronisiert wird unverändert das `tags`-Array.

Die Brutto-/Erstattungs-/Nettosummen in der Einzelbuchungsansicht beziehen sich auf die ausgewählten Originalausgaben einschließlich aller verknüpften späteren Erstattungen. Die Monatsstatistik verrechnet weiterhin im Buchungsmonat der Erstattung.

### Import-Zuordnungsregeln (`importRules[]`)

Rückwärtskompatible Erweiterung innerhalb von `budgetDesktopVersion: 1` für die Zuordnung beim CSV-Import. Fehlt `importRules` im v1-Eingang (ältere Backups oder Sync-Dateien), ergänzt `normalizeDesktopData(input)` es kanonisch als `[]`. Die Regeln sind ein **Mac-Werkzeug**: sie entstehen beim Zuordnen im Import-Dialog und reisen nie in das mobile Ledger-v2-JSON.

- `importRules[]`: `{id,pattern,categoryId?,accountId?,recurringId?,ignore?,createdFrom?}`. Zulässige Felder (Allowlist): `id`, `pattern`, `categoryId`, `accountId`, `recurringId`, `ignore`, `createdFrom`; unbekannte Felder werden abgewiesen.
- `id`: Pflicht, gültige ID (`id`), eindeutig innerhalb `importRules[]`.
- `pattern`: Pflicht, getrimmter nichtleerer String, höchstens 200 Zeichen. Das Muster ist ein normalisierter Regelschlüssel (Kleinschreibung, ohne Umlaute, ohne Ziffern); `*` steht für eine beliebige Zeichenfolge. Ohne `*` muss der normalisierte Zeilentext **vollständig** übereinstimmen — ein Teiltreffer („abo“ in „tabort“) ist kein Treffer.
- `categoryId?`, `accountId?`, `recurringId?`: optionale Verweise. Sie werden **bewusst nicht auf Existenz geprüft**: eine gelöschte Kategorie, ein gelöschtes Konto oder ein gelöschter Vertrag macht die Regel wirkungslos, aber nicht ungültig. So bleibt die Zuordnung historischer Buchungen erhalten.
- `ignore?`: optionaler Boolean. `true` heißt: Zeilen mit diesem Muster werden nicht gebucht.
- `createdFrom?`: optionale Import-Batch-ID; zeigt, aus welchem Import die Regel entstanden ist.

Die Zuordnung selbst ist eine reine Funktion in `core/import-rules.mjs`: `applyRules(rows,{rules,transactions,accountId,annotations})` liefert je Zeile `{rule,source:'rule'|'suggestion'|'none',categoryId,accountId,recurringId,ignore,suggestion}`. Eine Regel hat Vorrang vor dem Vorschlag; eine Regel ohne Kategorie fällt auf den Vorschlag zurück; eine Regel mit `ignore` bucht die Zeile nicht. Der Vorschlag stammt aus früheren Buchungen mit gleichem normalisiertem Text und gleicher Richtung (Häufigkeitsrang) und ist ein **Vorschlag**: er wird nie automatisch gespeichert. Ohne Treffer bleibt die Zeile offen (`source: 'none'`) und wird in der Vorschau zur Bestätigung vorgelegt. Regeln werden nie automatisch angelegt — eine Bestätigung im Import-Dialog kann eine Regel auslösen.

## Integrität und Persistenz

Jeder Import validiert die gesamte Wurzel, bevor eine Speicherung beginnen darf. Speicheradapter schreiben den normalisierten Snapshot atomar in einen **eigenen Desktop-Datenroot**. Für den Geräteabgleich bleibt das bestehende mobile **Ledger-v2-JSON unverändert**; Desktop-Budgetdaten reisen in einer **separaten Budgetdatei** mit eigenem Versions- und Konfliktvertrag. Der lokale Desktop-Root oben ist ein zusammengesetztes Arbeitsmodell und darf nicht als geändertes mobiles Ledger-v2-JSON hochgeladen werden. `src/`, mobile IndexedDB, Browserprofile und Live-Deployment bleiben unangetastet. Aufrufende Module dürfen nur `model.mjs`-Exports und den obigen Shape voraussetzen; Formatänderungen erfordern eine neue `budgetDesktopVersion` und explizite Migration.
