// Verteilungsmatrix: reine, unveränderliche Bearbeitungsfunktionen (siehe CONTRACT.md,
// Abschnitt „Verteilungsmatrix“). Jede Funktion nimmt `data` (Desktop-Wurzel v1) und liefert
//   { ok: true, data: <neue, vollständig normalisierte Wurzel>, ...Zusatzangaben }
// oder
//   { ok: false, error: <deutsche Meldung>, code: <Fehlercode> [, path] }.
// Die Eingabe wird nie verändert (Arbeit auf einer Kopie), und das Ergebnis läuft immer durch
// `normalizeDesktopData` aus core/model.mjs – ein ok-Ergebnis ist damit nachweislich gültig.
// Allokationen sind reine Planmarkierungen: nichts hier erzeugt Buchungen oder ändert Konten,
// Umschläge, Ziele oder `categoryLimits`. Geldbeträge sind ausschließlich ganzzahlige Cent.
import { ModelValidationError, addCents, isCalendarMonth, normalizeDesktopData } from './model.mjs';

export const STANDARD_AREAS = Object.freeze([
  Object.freeze({ name: 'Rücklagen', kind: 'reserve' }),
  Object.freeze({ name: 'Dauerausgaben', kind: 'fixed' }),
  Object.freeze({ name: 'Wiederkehrende', kind: 'recurring' }),
  Object.freeze({ name: 'Variable/Umschläge', kind: 'variable' }),
  Object.freeze({ name: 'Einmalig', kind: 'oneoff' }),
]);

const AREA_FIELDS = ['id', 'name', 'kind', 'order'];
const ALLOCATION_FIELDS = ['id', 'month', 'areaId', 'label', 'amountCents', 'priority', 'costType', 'categoryId', 'bucketId', 'goalId', 'recurringId'];
const REF_KEYS = ['categoryId', 'bucketId', 'goalId', 'recurringId'];
const REF_LABELS = { categoryId: 'Kategorie', bucketId: 'Umschlag', goalId: 'Ziel', recurringId: 'Wiederkehrende Buchung' };

// ---------------------------------------------------------------- Helfer

class EditError extends Error {
  constructor(message, code = 'EDIT') { super(message); this.code = code; }
}
const stop = (message, code) => { throw new EditError(message, code); };

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function euro(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${whole},${String(abs % 100).padStart(2, '0')} €`;
}

function makeId() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const hex = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

function shiftMonth(month, offset) {
  const [y, m] = month.split('-').map(Number);
  const index = y * 12 + m - 1 + offset;
  if (index < 12 || index >= 10000 * 12) stop('Monat außerhalb des unterstützten Bereichs', 'MONTH');
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String(index % 12 + 1).padStart(2, '0')}`;
}

function needMonth(month) {
  if (typeof month !== 'string' || !isCalendarMonth(month)) stop('Ungültiger Monat: Kalendermonat im Format JJJJ-MM erforderlich.', 'MONTH');
  return month;
}

function needCents(value, what = 'Betrag') {
  if (!Number.isSafeInteger(value) || value < 0) stop(`${what} muss ein ganzzahliger, nichtnegativer Centbetrag sein.`, 'CENTS');
  return value;
}

function needPlain(value, what) {
  if (!isPlain(value)) stop(`${what} muss ein einfaches Objekt sein.`, 'OBJECT');
  return value;
}

function needFields(obj, allowed, what) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) stop(`Unbekanntes Feld „${k}“ in ${what}.`, 'UNKNOWN_FIELD');
}

const trimIfString = (v) => (typeof v === 'string' ? v.trim() : v);

/**
 * Gemeinsamer Rahmen: Eingabe normalisieren (liefert zugleich die Arbeitskopie), mutieren,
 * erneut durch die Modellvalidierung schicken. `finish(next, ctx)` liefert Zusatzangaben.
 */
function edit(data, mutate, finish = () => ({})) {
  let draft;
  try {
    draft = normalizeDesktopData(data);
  } catch (e) {
    if (e instanceof ModelValidationError) return { ok: false, error: `Eingangsdaten ungültig: ${e.message}`, code: e.code, path: e.path };
    throw e;
  }
  try {
    const ctx = mutate(draft);
    const next = normalizeDesktopData(draft);
    return { ok: true, data: next, ...finish(next, ctx) };
  } catch (e) {
    if (e instanceof EditError) return { ok: false, error: e.message, code: e.code };
    if (e instanceof ModelValidationError) return { ok: false, error: e.message, code: e.code, path: e.path };
    throw e;
  }
}

const monthRecord = (draft, month) => draft.budget.months.find((m) => m.month === month) ?? null;
const monthAllocations = (draft, month) => draft.budget.allocations.filter((a) => a.month === month);
const sumAmounts = (rows) => rows.reduce((total, a) => addCents(total, a.amountCents), 0);

/** Prüft Monatsregeln mit klaren Meldungen, bevor das Modell dieselben Regeln generisch prüft. */
function checkMonthPlan(draft, month) {
  const rows = monthAllocations(draft, month);
  if (!rows.length) return;
  const rec = monthRecord(draft, month);
  if (!rec || rec.limitCents === null || rec.limitCents === undefined)
    stop(`Für ${month} ist kein Betrag „zur Verfügung“ gesetzt; Posten brauchen ein Monatslimit.`, 'REFERENCE');
  const total = sumAmounts(rows);
  if (total > rec.limitCents)
    stop(`Überplant: Die Posten für ${month} ergeben ${euro(total)}, zur Verfügung stehen nur ${euro(rec.limitCents)} (${euro(total - rec.limitCents)} zu viel).`, 'PLAN_OVERALLOCATION');
  const seen = new Map();
  for (const a of rows) {
    if (a.categoryId === undefined || a.categoryId === null) continue;
    if (seen.has(a.categoryId))
      stop(`Die Kategorie ist in ${month} schon im Posten „${seen.get(a.categoryId)}“ verplant; je Monat nur ein Posten pro Kategorie.`, 'DUPLICATE');
    seen.set(a.categoryId, a.label);
  }
}

function needArea(draft, areaId) {
  const area = draft.budget.areas.find((a) => a.id === areaId);
  if (!area) stop('Der Bereich existiert nicht.', 'REFERENCE');
  return area;
}

/** Entfernt `null`-Werte optionaler Felder (kanonisch: Feld fehlt statt null). */
function dropNulls(obj) {
  for (const k of ['priority', 'costType', 'order', ...REF_KEYS]) if (own(obj, k) && obj[k] === null) delete obj[k];
  return obj;
}

function sortedAreas(areas) {
  return areas.map((a, index) => ({ a, index })).sort((x, y) => {
    const ox = x.a.order ?? null; const oy = y.a.order ?? null;
    if (ox !== oy) { if (ox === null) return 1; if (oy === null) return -1; return ox - oy; }
    return x.index - y.index;
  }).map((x) => x.a);
}

// ---------------------------------------------------------------- Verfügbarer Betrag

/**
 * Setzt „zur Verfügung“ (budget.months[].limitCents) für einen Monat; legt den Monatsdatensatz an,
 * falls er fehlt. `null` hebt das Limit auf (nur ohne Posten im Monat). Ein Limit unter der
 * bereits verplanten Summe oder unter Σ categoryLimits wird abgewiesen.
 * -> { ok, data, month, limitCents }
 */
export function setAvailableAmount(data, month, limitCents) {
  return edit(data, (draft) => {
    needMonth(month);
    if (limitCents !== null) needCents(limitCents, 'Der Betrag „zur Verfügung“');
    const rows = monthAllocations(draft, month);
    if (limitCents === null) {
      if (rows.length) stop(`Das Limit für ${month} kann nicht entfernt werden, solange ${rows.length} Posten verplant sind.`, 'REFERENCE');
    } else {
      const planned = sumAmounts(rows);
      if (planned > limitCents)
        stop(`Der Betrag zur Verfügung (${euro(limitCents)}) wäre kleiner als die bereits verplante Summe (${euro(planned)}).`, 'PLAN_OVERALLOCATION');
      const rec = monthRecord(draft, month);
      const limits = rec ? sumAmounts(rec.categoryLimits.map((l) => ({ amountCents: l.limitCents }))) : 0;
      if (limits > limitCents)
        stop(`Der Betrag zur Verfügung (${euro(limitCents)}) wäre kleiner als die Summe der Kategorielimits (${euro(limits)}).`, 'PLAN_OVERALLOCATION');
    }
    const rec = monthRecord(draft, month);
    if (rec) rec.limitCents = limitCents;
    else draft.budget.months.push({ month, limitCents, categoryLimits: [] });
  }, () => ({ month, limitCents }));
}

// ---------------------------------------------------------------- Bereiche

/** Legt einen Bereich an: area = { name, kind, order?, id? }. -> { ok, data, area } */
export function addArea(data, area) {
  return edit(data, (draft) => {
    const src = needPlain(area, 'Der Bereich');
    needFields(src, AREA_FIELDS, 'Bereich');
    const row = dropNulls({ ...src, id: src.id ?? makeId(), name: trimIfString(src.name) });
    if (draft.budget.areas.some((a) => a.id === row.id)) stop('Die Bereichs-ID ist bereits vergeben.', 'DUPLICATE');
    draft.budget.areas.push(row);
    return row.id;
  }, (next, id) => ({ area: next.budget.areas.find((a) => a.id === id) }));
}

/** Ändert name/kind/order eines Bereichs (`order: null` entfernt die Reihenfolge). -> { ok, data, area } */
export function updateArea(data, areaId, patch) {
  return edit(data, (draft) => {
    const src = needPlain(patch, 'Die Änderung');
    needFields(src, ['name', 'kind', 'order'], 'Änderung');
    const area = needArea(draft, areaId);
    if (own(src, 'name')) area.name = trimIfString(src.name);
    if (own(src, 'kind')) area.kind = src.kind;
    if (own(src, 'order')) { if (src.order === null) delete area.order; else area.order = src.order; }
    return area.id;
  }, (next, id) => ({ area: next.budget.areas.find((a) => a.id === id) }));
}

/** Löscht einen Bereich nur, wenn kein Posten daran hängt. -> { ok, data, removedId } */
export function removeArea(data, areaId) {
  return edit(data, (draft) => {
    needArea(draft, areaId);
    const used = draft.budget.allocations.filter((a) => a.areaId === areaId);
    if (used.length)
      stop(`Der Bereich kann nicht gelöscht werden: ${used.length} ${used.length === 1 ? 'Posten hängt' : 'Posten hängen'} noch daran.`, 'AREA_IN_USE');
    draft.budget.areas = draft.budget.areas.filter((a) => a.id !== areaId);
  }, () => ({ removedId: areaId }));
}

/**
 * Legt die fünf Standardbereiche an (STANDARD_AREAS). Idempotent: eine Standardart, die es schon
 * gibt (gleiche `kind` oder gleicher Name, ohne Beachtung der Schreibweise), wird übersprungen.
 * -> { ok, data, added: [Bereich…] }
 */
export function createStandardAreas(data) {
  return edit(data, (draft) => {
    const names = new Set(draft.budget.areas.map((a) => a.name.toLowerCase()));
    const kinds = new Set(draft.budget.areas.map((a) => a.kind));
    const ordered = draft.budget.areas.every((a) => a.order !== undefined);
    let order = ordered ? draft.budget.areas.reduce((m, a) => Math.max(m, a.order), -1) + 1 : null;
    const ids = [];
    for (const std of STANDARD_AREAS) {
      if (kinds.has(std.kind) || names.has(std.name.toLowerCase())) continue;
      const row = { id: makeId(), name: std.name, kind: std.kind };
      if (order !== null) { row.order = order; order += 1; }
      draft.budget.areas.push(row);
      ids.push(row.id);
    }
    return ids;
  }, (next, ids) => ({ added: next.budget.areas.filter((a) => ids.includes(a.id)) }));
}

// ---------------------------------------------------------------- Posten (Allokationen)

/**
 * Legt einen Posten an: { month, areaId, label, amountCents, priority?, costType?, categoryId?,
 * bucketId?, goalId?, recurringId?, id? }. Σ Posten ≤ zur Verfügung, eine Kategorie je Monat nur
 * einmal, höchstens ein Bezug. Es entsteht nie eine Buchung. -> { ok, data, allocation }
 */
export function addAllocation(data, allocation) {
  return edit(data, (draft) => {
    const src = needPlain(allocation, 'Der Posten');
    needFields(src, ALLOCATION_FIELDS, 'Posten');
    const row = dropNulls({ ...src, id: src.id ?? makeId(), label: trimIfString(src.label) });
    needMonth(row.month);
    needCents(row.amountCents);
    needArea(draft, row.areaId);
    if (draft.budget.allocations.some((a) => a.id === row.id)) stop('Die Posten-ID ist bereits vergeben.', 'DUPLICATE');
    draft.budget.allocations.push(row);
    checkMonthPlan(draft, row.month);
    return row.id;
  }, (next, id) => ({ allocation: next.budget.allocations.find((a) => a.id === id) }));
}

/**
 * Ändert einen Posten (erlaubt sind alle Felder außer `id`; `null` entfernt priority, costType
 * oder einen Bezug). Wer einen neuen Bezug setzt, muss einen bestehenden anderen Bezug
 * ausdrücklich mit `null` entfernen – es wird nie stillschweigend etwas ersetzt.
 * -> { ok, data, allocation }
 */
export function updateAllocation(data, allocationId, patch) {
  return edit(data, (draft) => {
    const src = needPlain(patch, 'Die Änderung');
    needFields(src, ALLOCATION_FIELDS.filter((k) => k !== 'id'), 'Änderung');
    const row = draft.budget.allocations.find((a) => a.id === allocationId);
    if (!row) stop('Der Posten existiert nicht.', 'REFERENCE');
    const months = new Set([row.month]);
    for (const [k, v] of Object.entries(src)) row[k] = k === 'label' ? trimIfString(v) : v;
    dropNulls(row);
    needMonth(row.month);
    needCents(row.amountCents);
    needArea(draft, row.areaId);
    months.add(row.month);
    const refs = REF_KEYS.filter((k) => row[k] !== undefined);
    if (refs.length > 1)
      stop(`Ein Posten hat höchstens einen Bezug (${refs.map((k) => REF_LABELS[k]).join(' und ')} sind gesetzt). Den alten Bezug zuerst mit null entfernen.`, 'REFERENCE');
    for (const m of months) checkMonthPlan(draft, m);
    return row.id;
  }, (next, id) => ({ allocation: next.budget.allocations.find((a) => a.id === id) }));
}

/** Entfernt einen Posten. -> { ok, data, removedId } */
export function removeAllocation(data, allocationId) {
  return edit(data, (draft) => {
    if (!draft.budget.allocations.some((a) => a.id === allocationId)) stop('Der Posten existiert nicht.', 'REFERENCE');
    draft.budget.allocations = draft.budget.allocations.filter((a) => a.id !== allocationId);
  }, () => ({ removedId: allocationId }));
}

// ---------------------------------------------------------------- Vorschläge und Kopieren

/**
 * Übernimmt einen Vorschlag aus `suggestAllocations` (core/distribution.mjs) als Posten:
 * { label, amountCents, areaKind, refs: { recurringId|goalId|bucketId|categoryId }, … }.
 * Gesucht wird der erste Bereich der Art `areaKind` (nach `order`); `suggestion.areaId` hat
 * Vorrang. Priorität und Kostenart bleiben ungesetzt. -> { ok, data, allocation }
 */
export function applySuggestion(data, month, suggestion) {
  return edit(data, (draft) => {
    needMonth(month);
    const s = needPlain(suggestion, 'Der Vorschlag');
    needCents(s.amountCents, 'Der Vorschlagsbetrag');
    const refs = s.refs === undefined || s.refs === null ? {} : needPlain(s.refs, 'Die Bezüge des Vorschlags');
    needFields(refs, REF_KEYS, 'Vorschlagsbezüge');
    let areaId = s.areaId;
    if (areaId === undefined) {
      const found = sortedAreas(draft.budget.areas).find((a) => a.kind === s.areaKind);
      if (!found)
        stop(`Es gibt keinen Bereich der Art „${String(s.areaKind)}“. Bitte zuerst einen Bereich anlegen (z. B. Standardbereiche erstellen).`, 'REFERENCE');
      areaId = found.id;
    }
    needArea(draft, areaId);
    const row = { id: makeId(), month, areaId, label: trimIfString(s.label), amountCents: s.amountCents };
    for (const k of REF_KEYS) if (refs[k] !== undefined && refs[k] !== null) row[k] = refs[k];
    draft.budget.allocations.push(row);
    checkMonthPlan(draft, month);
    return row.id;
  }, (next, id) => ({ allocation: next.budget.allocations.find((a) => a.id === id) }));
}

/**
 * Kopiert die Posten des Vormonats in `month` (neue IDs, gleicher Bereich/Betrag/Priorität/Kostenart).
 * - Ohne Betrag „zur Verfügung“ (nicht gesetzt oder 0) im Zielmonat: Fehler.
 * - Übersteigt die Kopie das Limit: Fehler, es wird nichts kopiert.
 * - Eine `categoryId`, die im Zielmonat schon belegt ist, wird nicht mitkopiert (der Posten kommt
 *   ohne Bezug); die Liste steht in `droppedRefs`. Andere Bezüge werden übernommen.
 * - Posten, die es im Zielmonat schon gibt (gleicher Bereich und gleiche Bezeichnung), werden
 *   übersprungen – wiederholtes Kopieren erzeugt keine Doppelposten.
 * -> { ok, data, copied, skipped, droppedRefs: [{label, key, reason}] }
 */
export function copyFromPreviousMonth(data, month) {
  return edit(data, (draft) => {
    needMonth(month);
    const previous = shiftMonth(month, -1);
    const source = monthAllocations(draft, previous);
    if (!source.length) stop(`Im Vormonat ${previous} gibt es keine Posten zum Kopieren.`, 'EMPTY');
    const rec = monthRecord(draft, month);
    if (!rec || rec.limitCents === null || rec.limitCents === undefined)
      stop(`Für ${month} ist kein Betrag „zur Verfügung“ gesetzt; bitte zuerst einen Betrag festlegen.`, 'REFERENCE');
    if (rec.limitCents === 0) stop(`Der Betrag zur Verfügung für ${month} ist 0 €; es kann nichts verteilt werden.`, 'CENTS');

    const existing = monthAllocations(draft, month);
    const taken = new Set(existing.map((a) => `${a.areaId}\u0000${a.label.toLowerCase()}`));
    const usedCategories = new Set(existing.filter((a) => a.categoryId !== undefined).map((a) => a.categoryId));
    const droppedRefs = [];
    const created = [];
    let skipped = 0;
    for (const old of source) {
      const key = `${old.areaId}\u0000${old.label.toLowerCase()}`;
      if (taken.has(key)) { skipped += 1; continue; }
      taken.add(key);
      const row = { ...old, id: makeId(), month };
      // Vormonatsdaten sind durch die Modellvalidierung gültig; nur die Kategorie kann im Zielmonat schon belegt sein.
      if (row.categoryId !== undefined) {
        if (usedCategories.has(row.categoryId)) {
          delete row.categoryId;
          droppedRefs.push({ label: row.label, key: 'categoryId', reason: 'Kategorie in diesem Monat schon belegt' });
        } else usedCategories.add(row.categoryId);
      }
      created.push(row);
    }
    draft.budget.allocations.push(...created);
    if (created.length) checkMonthPlan(draft, month);
    return { copied: created.length, skipped, droppedRefs };
  }, (_next, ctx) => ctx);
}
