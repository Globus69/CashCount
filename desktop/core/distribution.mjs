// Verteilungsmatrix: reine Rechenlogik (keine Seiteneffekte, nur sichere Cent-Integer).
// Allokationen sind Planmarkierungen: nichts hier erzeugt Buchungen oder ändert Konten,
// Umschläge oder Ziele. Anteile sind Basispunkte (Integer), gerundet nach dem
// Größte-Reste-Verfahren, damit eine vollständige Verteilung exakt 10000 Bp ergibt.
// Die Funktionen lesen `data` im v1-Shape, tolerieren aber noch nicht normalisierte
// Daten (fehlende Arrays gelten als leer) und verändern ihre Eingabe nie.
import { annualCostSchedule } from './goals.mjs';

export const AREA_KIND_VALUES = Object.freeze(['reserve', 'fixed', 'recurring', 'variable', 'envelope', 'oneoff']);
export const PRIORITY_VALUES = Object.freeze(['must', 'should', 'could']);
export const COST_TYPE_VALUES = Object.freeze(['fixed', 'variable', 'one_off']);
export const PRIORITY_COLUMNS = Object.freeze(['must', 'should', 'could', 'unset']);
export const COST_TYPE_LABELS = Object.freeze({ fixed: 'Fix', variable: 'Variabel', one_off: 'Einmalig' });
// „should“ ist nur ein Beschriftungsvorschlag, nie ein gespeicherter Standard.
export const PRIORITY_LABELS = Object.freeze({ must: 'Muss', should: 'Soll', could: 'Kann', unset: 'Nicht gesetzt' });
export const AREA_KIND_LABELS = Object.freeze({
  reserve: 'Rücklage', fixed: 'Fixkosten', recurring: 'Wiederkehrend',
  variable: 'Variabel', envelope: 'Umschlag', oneoff: 'Einmalig',
});

const COST_TYPE_BY_KIND = Object.freeze({
  fixed: 'fixed', variable: 'variable', envelope: 'variable', oneoff: 'one_off', reserve: 'fixed', recurring: 'fixed',
});

// ---------------------------------------------------------------- Helfer

const arr = (v) => (Array.isArray(v) ? v : []);

function cents(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${label} muss ein nichtnegativer sicherer Centbetrag sein`);
  return value;
}

function add(a, b) {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new RangeError('Centsumme überschreitet den sicheren Integerbereich');
  return sum;
}

function isMonth(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && !value.startsWith('0000');
}

function assertMonth(value) {
  if (!isMonth(value)) throw new RangeError(`Ungültiger Monat: ${String(value)}`);
  return value;
}

function shiftMonth(value, offset) {
  const [y, m] = value.split('-').map(Number);
  const index = y * 12 + m - 1 + offset;
  if (index < 12 || index >= 10000 * 12) throw new RangeError('Monat außerhalb des unterstützten Bereichs');
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String(index % 12 + 1).padStart(2, '0')}`;
}

function monthDistance(from, to) {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + tm - fm;
}

function daysInMonth(value) {
  const y = Number(value.slice(0, 4));
  const m = Number(value.slice(5));
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

function weekday(day) { // YYYY-MM-DD, Sonntag 0 .. Samstag 6, ohne Zeitzonen-Einfluss
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d);
  return t.getUTCDay();
}

// Anteil in Basispunkten mit Halbwert-Aufrundung; BigInt vermeidet Überlauf bei großen Cents.
function ratioBp(part, whole) {
  if (!(whole > 0) || part <= 0) return 0;
  const p = BigInt(part) * 10000n;
  const w = BigInt(whole);
  return Number((2n * p + w) / (2n * w));
}

// Größte-Reste-Verteilung: Σ Ergebnis === 10000, sofern Σ parts === whole > 0.
function largestRemainderBp(parts, whole) {
  if (!(whole > 0)) return parts.map(() => 0);
  const w = BigInt(whole);
  const rows = parts.map((part, index) => {
    const scaled = BigInt(Math.max(0, part)) * 10000n;
    return { index, floor: scaled / w, rem: scaled % w };
  });
  let missing = 10000n - rows.reduce((s, r) => s + r.floor, 0n);
  const order = [...rows].sort((a, b) => (a.rem === b.rem ? a.index - b.index : (a.rem > b.rem ? -1 : 1)));
  for (const r of order) {
    if (missing <= 0n) break;
    if (r.rem === 0n) continue;
    r.floor += 1n;
    missing -= 1n;
  }
  const out = new Array(parts.length);
  for (const r of rows) out[r.index] = Number(r.floor);
  return out;
}

function categoryTools(data) {
  const byId = new Map();
  for (const c of arr(data?.ledger?.categories)) if (c && typeof c.id === 'string') byId.set(c.id, c);
  const parentOf = (id) => {
    const p = byId.get(id)?.parentId;
    return typeof p === 'string' && byId.has(p) ? p : null;
  };
  const ancestors = (id) => {
    const out = [];
    const seen = new Set([id]);
    let cur = parentOf(id);
    while (cur && !seen.has(cur)) { out.push(cur); seen.add(cur); cur = parentOf(cur); }
    return out;
  };
  const inSubtree = (categoryId, rootId) => categoryId === rootId || ancestors(categoryId).includes(rootId);
  const pathName = (id) => {
    const c = byId.get(id);
    if (!c) return 'Gelöschte Kategorie';
    const p = parentOf(id);
    return p ? `${byId.get(p).name} / ${c.name}` : c.name;
  };
  return { byId, ancestors, inSubtree, pathName };
}

function cleanLabel(value, fallback) {
  const text = typeof value === 'string' ? value.trim().slice(0, 80).trim() : '';
  return text || fallback;
}

// ---------------------------------------------------------------- Grundauflösung eines Monats

function readAreas(data) {
  const areas = [];
  const seen = new Set();
  arr(data?.budget?.areas).forEach((a, index) => {
    if (!a || typeof a.id !== 'string' || !a.id) throw new TypeError('Bereich braucht eine ID');
    if (seen.has(a.id)) throw new RangeError(`Doppelte Bereichs-ID: ${a.id}`);
    seen.add(a.id);
    if (!AREA_KIND_VALUES.includes(a.kind)) throw new RangeError(`Unbekannte Bereichsart: ${String(a.kind)}`);
    if (a.order !== undefined && a.order !== null) cents(a.order, 'area.order');
    areas.push({ id: a.id, name: String(a.name ?? ''), kind: a.kind, order: a.order ?? null, index });
  });
  areas.sort((x, y) => {
    if (x.order !== y.order) {
      if (x.order === null) return 1;
      if (y.order === null) return -1;
      return x.order - y.order;
    }
    return x.index - y.index;
  });
  return areas;
}

function readMonthAllocations(data, month) {
  const out = [];
  const seen = new Set();
  for (const a of arr(data?.budget?.allocations)) {
    if (!a || a.month !== month) continue;
    if (typeof a.id !== 'string' || !a.id) throw new TypeError('Allokation braucht eine ID');
    if (seen.has(a.id)) throw new RangeError(`Doppelte Allokations-ID: ${a.id}`);
    seen.add(a.id);
    cents(a.amountCents, `allocation(${a.id}).amountCents`);
    const priority = a.priority ?? null;
    if (priority !== null && !PRIORITY_VALUES.includes(priority)) throw new RangeError(`Unbekannte Priorität: ${String(priority)}`);
    const costType = a.costType ?? null;
    if (costType !== null && !COST_TYPE_VALUES.includes(costType)) throw new RangeError(`Unbekannte Kostenart: ${String(costType)}`);
    out.push({ raw: a, id: a.id, label: cleanLabel(a.label, 'Ohne Bezeichnung'), amountCents: a.amountCents, priority, costType, areaId: a.areaId });
  }
  return out;
}

function refOf(raw) {
  if (typeof raw.categoryId === 'string') return { refKind: 'category', refId: raw.categoryId };
  if (typeof raw.recurringId === 'string') return { refKind: 'recurring', refId: raw.recurringId };
  if (typeof raw.goalId === 'string') return { refKind: 'goal', refId: raw.goalId };
  if (typeof raw.bucketId === 'string') return { refKind: 'bucket', refId: raw.bucketId };
  return { refKind: null, refId: null };
}

function monthExpenses(data, month) {
  return arr(data?.ledger?.transactions).filter((t) => t && t.type === 'expense' && typeof t.date === 'string' && t.date.slice(0, 7) === month);
}

function resolveMonth(data, month) {
  assertMonth(month);
  const warnings = [];
  const areas = readAreas(data);
  const areaById = new Map(areas.map((a) => [a.id, a]));
  const record = arr(data?.budget?.months).find((m) => m && m.month === month) ?? null;
  const availableCents = record && record.limitCents !== null && record.limitCents !== undefined
    ? cents(record.limitCents, 'budget.months.limitCents') : null;
  const raws = readMonthAllocations(data, month);
  if (availableCents === null) {
    warnings.push(raws.length
      ? 'Für diesen Monat ist kein Betrag „zur Verfügung“ gesetzt; Allokationen können nicht eingeordnet werden.'
      : 'Für diesen Monat ist kein Betrag „zur Verfügung“ gesetzt.');
  }
  const tools = categoryTools(data);
  const expenses = monthExpenses(data, month);
  const goalIds = new Set(arr(data?.goals).map((g) => g?.id));
  const bucketIds = new Set(arr(data?.envelopes?.buckets).map((b) => b?.id));
  const recurringIds = new Set(arr(data?.ledger?.recurring).map((r) => r?.id));
  const categoryUse = new Map();

  const allocations = [];
  for (const r of raws) {
    const area = areaById.get(r.areaId);
    if (!area) {
      warnings.push(`Allokation „${r.label}“ verweist auf einen unbekannten Bereich und wird ignoriert.`);
      continue;
    }
    const { refKind, refId } = refOf(r.raw);
    let actualCents = null;
    if (refKind === 'category') {
      if (!tools.byId.has(refId)) warnings.push(`Kategorie von „${r.label}“ wurde nicht gefunden.`);
      categoryUse.set(refId, (categoryUse.get(refId) ?? 0) + 1);
      actualCents = expenses.reduce((s, t) => (tools.inSubtree(t.categoryId, refId) ? add(s, cents(t.amountCents, 'amountCents')) : s), 0);
    } else if (refKind === 'recurring') {
      if (!recurringIds.has(refId)) warnings.push(`Wiederkehrende Regel von „${r.label}“ wurde nicht gefunden.`);
      actualCents = expenses.reduce((s, t) => (t.recurringId === refId ? add(s, cents(t.amountCents, 'amountCents')) : s), 0);
    } else if (refKind === 'goal' && !goalIds.has(refId)) {
      warnings.push(`Ziel von „${r.label}“ wurde nicht gefunden.`);
    } else if (refKind === 'bucket' && !bucketIds.has(refId)) {
      warnings.push(`Umschlag von „${r.label}“ wurde nicht gefunden.`);
    }
    allocations.push({
      id: r.id, label: r.label, amountCents: r.amountCents, areaId: area.id,
      priority: r.priority, costType: r.costType ?? COST_TYPE_BY_KIND[area.kind], refKind,
      actualCents, restCents: actualCents === null ? null : r.amountCents - actualCents,
      categoryId: refKind === 'category' ? refId : null,
    });
  }
  for (const [categoryId, n] of categoryUse) {
    if (n > 1) warnings.push(`Kategorie „${tools.pathName(categoryId)}“ ist mehrfach verplant; das Ist würde doppelt zählen.`);
  }
  const catAllocs = allocations.filter((a) => a.categoryId !== null);
  for (const x of catAllocs) {
    for (const y of catAllocs) {
      if (x !== y && x.categoryId !== y.categoryId && tools.inSubtree(y.categoryId, x.categoryId)) {
        warnings.push(`„${y.label}“ liegt in der Kategorie von „${x.label}“; das Ist kann doppelt zählen.`);
      }
    }
  }
  let allocatedCents = 0;
  for (const a of allocations) allocatedCents = add(allocatedCents, a.amountCents);
  return { month, areas, availableCents, allocations, allocatedCents, warnings };
}

// ---------------------------------------------------------------- computeDistribution

export function computeDistribution(data, month) {
  const base = resolveMonth(data, month);
  const { availableCents, allocatedCents, allocations } = base;
  const warnings = [...base.warnings];
  const unallocatedCents = availableCents === null ? null : availableCents - allocatedCents;
  if (unallocatedCents !== null && unallocatedCents < 0) {
    warnings.push('Überplant: Die Allokationen übersteigen den Betrag „zur Verfügung“; der nicht verplante Rest ist negativ.');
  }

  const areaRows = base.areas.map((area) => {
    const items = allocations.filter((a) => a.areaId === area.id);
    let plannedCents = 0;
    let actual = 0;
    let rest = 0;
    let measured = 0;
    let partial = false;
    for (const a of items) {
      plannedCents = add(plannedCents, a.amountCents);
      if (a.actualCents === null) { partial = true; continue; }
      measured += 1;
      actual = add(actual, a.actualCents);
      rest += a.restCents;
    }
    return {
      areaId: area.id, name: area.name, kind: area.kind, plannedCents,
      actualCents: measured ? actual : null, partial,
      restCents: measured ? rest : null, shareBp: 0,
      allocations: items.map((a) => ({
        id: a.id, label: a.label, amountCents: a.amountCents, priority: a.priority,
        costType: a.costType, actualCents: a.actualCents, restCents: a.restCents, refKind: a.refKind,
      })),
    };
  });

  // Anteile: Bezug ist „zur Verfügung“ (bei Überplanung die Planungssumme); der nicht verplante Rest
  // ist eine eigene Zeile, damit eine vollständige Verteilung exakt 10000 Bp ergibt.
  const denominator = availableCents === null ? allocatedCents : Math.max(availableCents, allocatedCents);
  const restLine = availableCents === null ? 0 : Math.max(0, availableCents - allocatedCents);
  const bps = largestRemainderBp([...areaRows.map((r) => r.plannedCents), restLine], denominator);
  areaRows.forEach((row, i) => { row.shareBp = bps[i]; });
  const unallocatedShareBp = bps[bps.length - 1];

  const sum = (pred) => allocations.reduce((s, a) => (pred(a) ? add(s, a.amountCents) : s), 0);
  const kindOf = new Map(base.areas.map((a) => [a.id, a.kind]));
  const mustCents = sum((a) => a.priority === 'must');
  const shouldCents = sum((a) => a.priority === 'should');
  const couldCents = sum((a) => a.priority === 'could');
  const unprioritizedCents = sum((a) => a.priority === null);
  const reserveCents = sum((a) => kindOf.get(a.areaId) === 'reserve');
  const fixedCents = sum((a) => a.costType === 'fixed');
  // Muss und Rücklage werden je Allokation nur einmal abgezogen (Rücklage mit Priorität „Muss“ nicht doppelt).
  const mustOrReserveCents = sum((a) => a.priority === 'must' || kindOf.get(a.areaId) === 'reserve');
  const hasBase = availableCents !== null && availableCents > 0;
  const metrics = {
    fixShareBp: hasBase ? ratioBp(fixedCents, availableCents) : null,
    mustCents, shouldCents, couldCents, unprioritizedCents,
    mustCovered: availableCents === null ? null : mustCents <= availableCents,
    freeAfterMustAndReserveCents: availableCents === null ? null : availableCents - mustOrReserveCents,
    reserveRateBp: hasBase ? ratioBp(reserveCents, availableCents) : null,
  };
  if (metrics.mustCovered === false) warnings.push('Die Muss-Posten übersteigen den Betrag „zur Verfügung“.');

  return {
    month: base.month, availableCents, allocatedCents, unallocatedCents, unallocatedShareBp,
    areas: areaRows, metrics, warnings,
  };
}

// ---------------------------------------------------------------- computePriorityMatrix

export function computePriorityMatrix(data, month) {
  const base = resolveMonth(data, month);
  const cell = () => ({ plannedCents: 0, count: 0 });
  const rows = COST_TYPE_VALUES.map((costType) => ({
    costType, label: COST_TYPE_LABELS[costType],
    cells: Object.fromEntries(PRIORITY_COLUMNS.map((p) => [p, cell()])),
    totalCents: 0, count: 0,
  }));
  const columnTotals = Object.fromEntries(PRIORITY_COLUMNS.map((p) => [p, cell()]));
  let totalCents = 0;
  let count = 0;
  for (const a of base.allocations) {
    const row = rows.find((r) => r.costType === a.costType);
    const column = a.priority ?? 'unset';
    for (const c of [row.cells[column], columnTotals[column]]) {
      c.plannedCents = add(c.plannedCents, a.amountCents);
      c.count += 1;
    }
    row.totalCents = add(row.totalCents, a.amountCents);
    row.count += 1;
    totalCents = add(totalCents, a.amountCents);
    count += 1;
  }
  return {
    month: base.month, costTypes: [...COST_TYPE_VALUES], priorities: [...PRIORITY_COLUMNS],
    priorityLabels: { ...PRIORITY_LABELS }, rows, columnTotals, totalCents, count, warnings: base.warnings,
  };
}

// ---------------------------------------------------------------- computeMonthGrid

export function computeMonthGrid(data, fromMonth, count) {
  assertMonth(fromMonth);
  if (!Number.isInteger(count) || count < 1 || count > 120) throw new RangeError('count muss 1..120 sein');
  const months = Array.from({ length: count }, (_, i) => shiftMonth(fromMonth, i));
  const dists = months.map((m) => computeDistribution(data, m));
  const areas = readAreas(data);
  const rows = areas.map((area) => {
    const cells = dists.map((d) => {
      const row = d.areas.find((r) => r.areaId === area.id);
      return { month: d.month, plannedCents: row.plannedCents, actualCents: row.actualCents, restCents: row.restCents, partial: row.partial };
    });
    let planned = 0;
    let actual = 0;
    let rest = 0;
    let measured = 0;
    for (const c of cells) {
      planned = add(planned, c.plannedCents);
      if (c.actualCents !== null) { measured += 1; actual = add(actual, c.actualCents); rest += c.restCents; }
    }
    return {
      areaId: area.id, name: area.name, kind: area.kind, cells,
      totals: { plannedCents: planned, actualCents: measured ? actual : null, restCents: measured ? rest : null },
    };
  });
  const monthTotals = dists.map((d) => ({
    month: d.month, availableCents: d.availableCents, plannedCents: d.allocatedCents, unallocatedCents: d.unallocatedCents,
  }));
  return { fromMonth, count, months, rows, monthTotals };
}

// ---------------------------------------------------------------- suggestAllocations

function recurringMonthlyAmount(r, month) {
  if (!r || r.active === false || r.type !== 'expense') return null;
  const amount = cents(r.amountCents, 'recurring.amountCents');
  if (amount === 0 || typeof r.startDate !== 'string') return null;
  const startMonth = r.startDate.slice(0, 7);
  const endDate = typeof r.endDate === 'string' ? r.endDate : null;
  // Jahreskosten werden schon vor dem ersten Fälligkeitstermin angespart; alle anderen Regeln erst ab Start.
  if (!isMonth(startMonth) || (r.interval !== 'yearly' && month < startMonth) || (endDate && month > endDate.slice(0, 7))) return null;
  const last = daysInMonth(month);
  const inRange = (day) => day >= r.startDate && (endDate === null || day <= endDate);
  const dayOf = (n) => `${month}-${String(n).padStart(2, '0')}`;
  if (r.interval === 'monthly') {
    const anchor = Number.isInteger(r.anchorDay) ? r.anchorDay : Number(r.startDate.slice(8, 10));
    return inRange(dayOf(Math.min(Math.max(anchor, 1), last))) ? { amountCents: amount, note: 'Monatsrate' } : null;
  }
  if (r.interval === 'weekly' || r.interval === 'daily') {
    const wd = r.interval === 'weekly' ? (Number.isInteger(r.anchorDay) ? r.anchorDay : weekday(r.startDate)) : null;
    let n = 0;
    for (let d = 1; d <= last; d += 1) {
      if (inRange(dayOf(d)) && (wd === null || weekday(dayOf(d)) === wd)) n += 1;
    }
    if (n === 0) return null;
    let total = 0;
    for (let i = 0; i < n; i += 1) total = add(total, amount);
    return { amountCents: total, note: `${n} Termine im Monat` };
  }
  if (r.interval === 'quarterly' || r.interval === 'halfyearly') {
    // Quartals- und Halbjahresraten: der Anker faellt in jedem 3. bzw. 6. Monat
    // ab dem Startmonat.
    const step = r.interval === 'quarterly' ? 3 : 6;
    const anchor = Number.isInteger(r.anchorDay) ? r.anchorDay : Number(r.startDate.slice(8, 10));
    const anchorMonth = Number(r.startDate.slice(5, 7));
    const monthNumber = Number(month.slice(5, 7));
    if (((monthNumber - anchorMonth + 12) % 12) % step !== 0) return null;
    const anchorDay = Math.min(Math.max(anchor, 1), last);
    return inRange(dayOf(anchorDay)) ? { amountCents: amount, note: r.interval === 'quarterly' ? 'Quartalsrate' : 'Halbjahresrate' } : null;
  }
  if (r.interval === 'yearly') {
    // Jahreskosten werden über die 12 Monate bis zur Fälligkeit angespart (1/12-Rate, Centrest im Fälligkeitsmonat).
    const dueMonthNumber = r.startDate.slice(5, 7);
    const year = Number(month.slice(0, 4));
    let due = `${String(year).padStart(4, '0')}-${dueMonthNumber}`;
    if (due < month) due = shiftMonth(due, 12);
    if (due < startMonth) due = startMonth;
    if (endDate && due > endDate.slice(0, 7)) return null;
    const windowStart = shiftMonth(due, -11);
    const index = monthDistance(windowStart, month);
    if (index < 0 || index > 11) return null;
    const share = annualCostSchedule(amount, windowStart)[index].plannedCents;
    return { amountCents: share, note: 'Jahreskosten: 1/12-Rate, Centrest im Fälligkeitsmonat', yearly: true };
  }
  return null;
}

export function suggestAllocations(data, month) {
  assertMonth(month);
  const tools = categoryTools(data);
  const existing = readMonthAllocations(data, month);
  const usedRecurring = new Set();
  const usedGoals = new Set();
  const usedBuckets = new Set();
  const covered = new Set();
  for (const a of existing) {
    const { refKind, refId } = refOf(a.raw);
    if (refKind === 'recurring') usedRecurring.add(refId);
    else if (refKind === 'goal') usedGoals.add(refId);
    else if (refKind === 'bucket') usedBuckets.add(refId);
    else if (refKind === 'category') covered.add(refId);
  }
  const overlaps = (categoryId) => {
    if (typeof categoryId !== 'string') return false;
    for (const c of covered) {
      if (c === categoryId || tools.inSubtree(categoryId, c) || tools.inSubtree(c, categoryId)) return true;
    }
    return false;
  };
  const out = [];

  // 1) wiederkehrende Regeln
  for (const r of arr(data?.ledger?.recurring)) {
    if (!r || usedRecurring.has(r.id) || overlaps(r.categoryId)) continue;
    const calc = recurringMonthlyAmount(r, month);
    if (!calc || calc.amountCents <= 0) continue;
    const label = cleanLabel(r.name ?? r.label ?? r.note, r.categoryId ? tools.pathName(r.categoryId) : 'Wiederkehrende Ausgabe');
    out.push({
      label, amountCents: calc.amountCents, areaKind: calc.yearly ? 'reserve' : 'recurring',
      refs: { recurringId: r.id }, source: 'recurring', note: calc.note,
    });
    usedRecurring.add(r.id);
    if (typeof r.categoryId === 'string') covered.add(r.categoryId);
  }

  // 2) Ziele (Planrate; reine Planmarkierung, keine Zuweisung)
  const monthOf = (day) => (typeof day === 'string' ? day.slice(0, 7) : null);
  for (const g of arr(data?.goals)) {
    if (!g || g.archived === true || usedGoals.has(g.id) || overlaps(g.categoryId)) continue;
    const amount = g.monthlyContributionCents;
    if (!Number.isSafeInteger(amount) || amount <= 0) continue;
    if (g.startMonth && month < g.startMonth) continue;
    if (g.dueDate && month > monthOf(g.dueDate)) continue;
    out.push({
      label: cleanLabel(g.name, 'Ziel'), amountCents: amount, areaKind: 'reserve',
      refs: { goalId: g.id }, source: 'goal', note: 'Monatliche Planrate des Ziels',
    });
    usedGoals.add(g.id);
    if (typeof g.categoryId === 'string') covered.add(g.categoryId);
  }

  // 3) Umschlag-Zuweisungen dieses Monats
  const perBucket = new Map();
  for (const a of arr(data?.envelopes?.allocations)) {
    if (!a || a.month !== month || !Number.isSafeInteger(a.amountCents) || a.amountCents <= 0) continue;
    perBucket.set(a.bucketId, add(perBucket.get(a.bucketId) ?? 0, a.amountCents));
  }
  for (const b of arr(data?.envelopes?.buckets)) {
    const amount = perBucket.get(b?.id);
    if (!b || !amount || b.archived === true || usedBuckets.has(b.id)) continue;
    if (typeof b.goalId === 'string' && usedGoals.has(b.goalId)) continue; // dasselbe Geld nicht doppelt
    const cats = arr(b.categoryIds);
    if (cats.some((c) => overlaps(c))) continue;
    out.push({
      label: cleanLabel(b.name, 'Umschlag'), amountCents: amount, areaKind: 'envelope',
      refs: { bucketId: b.id }, source: 'envelope', note: 'Umschlag-Zuweisung dieses Monats',
    });
    usedBuckets.add(b.id);
    for (const c of cats) if (typeof c === 'string') covered.add(c);
  }

  // 4) Ø-Ist der letzten drei Monate je Ausgabe-Kategorie (durch 3, halbwertig gerundet)
  const history = new Map();
  const window = new Set([1, 2, 3].map((i) => { try { return shiftMonth(month, -i); } catch { return null; } }).filter(Boolean));
  for (const t of arr(data?.ledger?.transactions)) {
    if (!t || t.type !== 'expense' || typeof t.date !== 'string' || !window.has(t.date.slice(0, 7))) continue;
    history.set(t.categoryId, add(history.get(t.categoryId) ?? 0, cents(t.amountCents, 'amountCents')));
  }
  const candidates = [...history.entries()].filter(([categoryId]) => {
    const c = tools.byId.get(categoryId);
    return c && c.archived !== true && (c.type === 'expense' || c.type === 'both');
  }).sort((a, b) => tools.pathName(a[0]).localeCompare(tools.pathName(b[0]), 'de') || (a[0] < b[0] ? -1 : 1));
  for (const [categoryId, total] of candidates) {
    if (overlaps(categoryId)) continue;
    const avg = Math.floor((2 * total + 3) / 6);
    if (avg <= 0) continue;
    out.push({
      label: cleanLabel(tools.pathName(categoryId), 'Kategorie'), amountCents: avg, areaKind: 'variable',
      refs: { categoryId }, source: 'history', note: 'Ø der letzten 3 Monate (Ist)',
    });
    covered.add(categoryId);
  }
  return out;
}
