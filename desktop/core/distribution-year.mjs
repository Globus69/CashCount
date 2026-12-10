// Jahresplanung der Verteilungsmatrix: reine Funktionen (keine Seiteneffekte, nur sichere Cent-Integer).
// Der Plan ist strikt vom Ist getrennt: nichts hier erzeugt Buchungen oder ändert Konten, Umschläge,
// Ziele, `categoryLimits` oder `ledger`. Die Monatsrechnung kommt aus core/distribution.mjs
// (computeMonthGrid/computeDistribution); Bearbeitungen laufen über core/distribution-edit.mjs und
// damit immer durch die Modellvalidierung. Rundung: größte Reste (Verteilung auf Basispunkte, Rücklagen
// und Anteile) – es geht nie ein Cent verloren, Ergebnisse sind deterministisch.
import { computeDistribution, computeMonthGrid } from './distribution.mjs';
import { addAllocation } from './distribution-edit.mjs';
import { ModelValidationError, isCalendarMonth, normalizeDesktopData } from './model.mjs';

export const PLAN_MODES = Object.freeze(['copy', 'reserve-share']);
/** Anzahl Fälligkeiten pro Jahr je Zahlungsrhythmus. */
export const ANNUAL_PERIODS = Object.freeze({ yearly: 1, halfyearly: 2, quarterly: 4 });
export const ANNUAL_PERIOD_LABELS = Object.freeze({ yearly: 'Jährlich', halfyearly: 'Halbjährlich', quarterly: 'Vierteljährlich' });
export const YEAR_OPENING_MODES = Object.freeze(['zero', 'steady']);

const PERIOD_STEP = Object.freeze({ yearly: 12, halfyearly: 6, quarterly: 3 });
const MONTH_NAMES = Object.freeze(['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez']);

// ---------------------------------------------------------------- Helfer

const arr = (v) => (Array.isArray(v) ? v : []);

function add(a, b) {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new RangeError('Centsumme überschreitet den sicheren Integerbereich');
  return sum;
}

function euro(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${whole},${String(abs % 100).padStart(2, '0')} €`;
}

function isYear(value) {
  return Number.isInteger(value) && value >= 1 && value <= 9999;
}

function assertYear(value) {
  if (!isYear(value)) throw new RangeError(`Ungültiges Jahr: ${String(value)} (erlaubt 1..9999)`);
  return value;
}

const pad4 = (n) => String(n).padStart(4, '0');
const pad2 = (n) => String(n).padStart(2, '0');
const monthKey = (year, m) => `${pad4(year)}-${pad2(m)}`;
const monthLabel = (year, m) => `${MONTH_NAMES[m - 1]} ${pad4(year)}`;
const yearMonths = (year) => Array.from({ length: 12 }, (_, i) => monthKey(year, i + 1));

function daysInMonth(year, m) {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

/** Verteilt `total` Cent im Verhältnis `weights` (größte Reste, Gleichstand: kleinerer Index); Σ === total. */
function apportion(total, weights) {
  const sum = weights.reduce((s, w) => s + BigInt(w), 0n);
  if (sum === 0n) return weights.map(() => 0);
  const t = BigInt(total);
  const rows = weights.map((w, index) => {
    const scaled = t * BigInt(w);
    return { index, floor: scaled / sum, rem: scaled % sum };
  });
  let missing = t - rows.reduce((s, r) => s + r.floor, 0n);
  const order = [...rows].sort((a, b) => (a.rem === b.rem ? a.index - b.index : (a.rem > b.rem ? -1 : 1)));
  for (const r of order) {
    if (missing <= 0n) break;
    r.floor += 1n;
    missing -= 1n;
  }
  const out = new Array(weights.length);
  for (const r of rows) out[r.index] = Number(r.floor);
  return out;
}

/** Jahresbetrag / 12; Rest-Cents auf die frühen Monate (Position 0 zuerst). Σ === annualCents. */
export function distributeReserveCents(annualCents) {
  if (!Number.isSafeInteger(annualCents) || annualCents < 0) throw new RangeError('annualCents muss ein nichtnegativer sicherer Centbetrag sein');
  const base = Math.floor(annualCents / 12);
  const rem = annualCents % 12;
  return Array.from({ length: 12 }, (_, i) => base + (i < rem ? 1 : 0));
}

// ---------------------------------------------------------------- computeYearPlan

const NO_LIMIT_PREFIX = 'Für diesen Monat ist kein Betrag';
const OVERPLANNED_PREFIX = 'Überplant:';
const MUST_PREFIX = 'Die Muss-Posten';

function sumNonNull(values) {
  let total = 0;
  let any = false;
  for (const v of values) { if (v !== null && v !== undefined) { any = true; total = add(total, v); } }
  return any ? total : null;
}

/**
 * Jahresübersicht (Plan strikt getrennt vom Ist): zwölf Monate je Bereich mit geplant/Ist/Rest,
 * Monats- und Jahressummen, Anteile in Basispunkten, verfügbarer Betrag je Monat (limitCents oder null)
 * und Über-/Unterplanung je Monat. `areas[].cells[].actualCents`/`restCents` sind `null`, wenn kein Ist
 * ermittelbar ist (Ziele, Umschläge, Posten ohne Bezug); `partial` kennzeichnet unvollständiges Ist.
 * Das Ist der Monatssumme umfasst nur Posten mit Ist-Beleg, nicht alle Ausgaben des Monats.
 * Wirft bei ungültigem Jahr/ungültigen Daten (wie computeMonthGrid).
 */
export function computeYearPlan(data, year) {
  assertYear(year);
  const grid = computeMonthGrid(data, monthKey(year, 1), 12);
  const dists = grid.months.map((m) => computeDistribution(data, m));
  const months = grid.months;

  // Bereiche
  const areas = grid.rows.map((row) => ({
    areaId: row.areaId, name: row.name, kind: row.kind,
    cells: row.cells.map((c, i) => ({
      month: c.month, plannedCents: c.plannedCents, actualCents: c.actualCents, restCents: c.restCents,
      partial: c.partial, shareBp: dists[i].areas.find((a) => a.areaId === row.areaId).shareBp,
    })),
    totals: {
      plannedCents: row.totals.plannedCents, actualCents: row.totals.actualCents, restCents: row.totals.restCents,
      partial: row.cells.some((c) => c.partial), shareBp: 0,
    },
  }));

  // Monate
  const monthTotals = dists.map((d, i) => {
    const available = d.availableCents;
    const planned = d.allocatedCents;
    const actual = sumNonNull(d.areas.map((a) => a.actualCents));
    const rest = sumNonNull(d.areas.map((a) => a.restCents));
    let status = 'unset';
    let overplanned = 0;
    let underplanned = 0;
    if (available !== null) {
      if (planned > available) { status = 'over'; overplanned = planned - available; }
      else if (planned < available) { status = 'under'; underplanned = available - planned; }
      else status = 'exact';
    }
    return {
      month: months[i], availableCents: available, plannedCents: planned, actualCents: actual, restCents: rest,
      partial: d.areas.some((a) => a.partial),
      unallocatedCents: d.unallocatedCents, unallocatedShareBp: d.unallocatedShareBp,
      status, overplannedCents: overplanned, underplannedCents: underplanned,
      mustCovered: d.metrics.mustCovered,
    };
  });

  // Jahressummen und Anteile: Bezug wie im Monat (max(zur Verfügung, geplant), ohne Limit die Planung)
  const yearPlanned = monthTotals.reduce((s, m) => add(s, m.plannedCents), 0);
  const restLine = monthTotals.reduce((s, m) => (m.availableCents === null ? s : add(s, Math.max(0, m.availableCents - m.plannedCents))), 0);
  const denominator = add(yearPlanned, restLine);
  const bps = denominator > 0 ? apportion(10000, [...areas.map((a) => a.totals.plannedCents), restLine]) : [...areas.map(() => 0), 0];
  areas.forEach((a, i) => { a.totals.shareBp = bps[i]; });

  const withLimit = monthTotals.filter((m) => m.availableCents !== null);
  const yearTotals = {
    availableCents: sumNonNull(monthTotals.map((m) => m.availableCents)),
    availableMonths: withLimit.length,
    plannedCents: yearPlanned,
    actualCents: sumNonNull(monthTotals.map((m) => m.actualCents)),
    restCents: sumNonNull(monthTotals.map((m) => m.restCents)),
    unallocatedCents: sumNonNull(monthTotals.map((m) => m.unallocatedCents)),
    unallocatedShareBp: bps[bps.length - 1],
    overplannedCents: monthTotals.reduce((s, m) => add(s, m.overplannedCents), 0),
    underplannedCents: monthTotals.reduce((s, m) => add(s, m.underplannedCents), 0),
    monthsOver: monthTotals.filter((m) => m.status === 'over').length,
    monthsUnder: monthTotals.filter((m) => m.status === 'under').length,
    monthsExact: monthTotals.filter((m) => m.status === 'exact').length,
    monthsUnset: monthTotals.filter((m) => m.status === 'unset').length,
    monthsPlanned: monthTotals.filter((m) => m.plannedCents > 0).length,
    partial: monthTotals.some((m) => m.partial),
  };

  // Warnungen (Deutsch): Monatswarnungen übernommen bzw. zusammengefasst
  const warnings = [];
  const unsetMonths = monthTotals.map((m, i) => (m.status === 'unset' ? i + 1 : null)).filter((n) => n !== null);
  if (unsetMonths.length === 12) {
    warnings.push({ month: null, code: 'NO_LIMIT', message: 'Für keinen Monat des Jahres ist ein Betrag „zur Verfügung“ gesetzt.' });
  } else if (unsetMonths.length) {
    warnings.push({
      month: null, code: 'NO_LIMIT',
      message: `Für ${unsetMonths.length} ${unsetMonths.length === 1 ? 'Monat' : 'Monate'} ist kein Betrag „zur Verfügung“ gesetzt: ${unsetMonths.map((m) => MONTH_NAMES[m - 1]).join(', ')}.`,
    });
  }
  monthTotals.forEach((m, i) => {
    const label = monthLabel(year, i + 1);
    if (m.status === 'over') {
      warnings.push({ month: m.month, code: 'OVERPLANNED', message: `${label}: Überplant um ${euro(m.overplannedCents)}.` });
    }
    if (m.mustCovered === false) {
      warnings.push({ month: m.month, code: 'MUST_UNCOVERED', message: `${label}: Die Muss-Posten übersteigen den Betrag „zur Verfügung“.` });
    }
    if (m.availableCents !== null && m.availableCents > 0 && m.plannedCents === 0) {
      warnings.push({ month: m.month, code: 'UNPLANNED', message: `${label}: Ein Betrag ist gesetzt, aber noch nichts verplant.` });
    }
    for (const w of dists[i].warnings) {
      if (w.startsWith(NO_LIMIT_PREFIX) || w.startsWith(OVERPLANNED_PREFIX) || w.startsWith(MUST_PREFIX)) continue;
      warnings.push({ month: m.month, code: 'HINWEIS', message: `${label}: ${w}` });
    }
  });

  return { year, months, areas, monthTotals, yearTotals, warnings };
}

// ---------------------------------------------------------------- computeAnnualItems

function recurringLabel(r, categories) {
  const raw = [r.name, r.label, r.note].find((v) => typeof v === 'string' && v.trim());
  if (raw) return raw.trim().slice(0, 80).trim();
  const cat = categories.get(r.categoryId);
  return cat && typeof cat.name === 'string' && cat.name.trim() ? cat.name.trim() : 'Jährliche Ausgabe';
}

/** Fälligkeitsmonate (1..12, aufsteigend) eines Rhythmus ab dem ersten Fälligkeitsmonat. */
function dueMonthNumbers(period, firstDue) {
  const step = PERIOD_STEP[period];
  const out = [];
  for (let k = 0; k < ANNUAL_PERIODS[period]; k += 1) out.push(((firstDue - 1 + k * step) % 12) + 1);
  return out.sort((a, b) => a - b);
}

function runTimeline(year, contributions, dues, opening) {
  let need = 0;
  if (opening === 'steady') {
    let cum = 0;
    for (let i = 0; i < 12; i += 1) { cum += contributions[i] - dues[i]; need = Math.max(need, -cum); }
  }
  const openingBalanceCents = need;
  let balance = openingBalanceCents;
  const timeline = [];
  for (let i = 0; i < 12; i += 1) {
    const available = add(balance, contributions[i]);
    let shortfall = 0;
    if (dues[i] <= available) balance = available - dues[i];
    else { shortfall = dues[i] - available; balance = 0; }
    timeline.push({
      month: monthKey(year, i + 1), contributionCents: contributions[i], dueCents: dues[i],
      balanceCents: balance, shortfallCents: shortfall, underfunded: shortfall > 0,
    });
  }
  return { openingBalanceCents, timeline };
}

function buildItem({ id, source, recurringId = null, categoryId = null, label, period, amountCents, firstDue, dueMonths, contributions, year, opening }) {
  const dues = new Array(12).fill(0);
  for (const m of dueMonths) dues[m - 1] = amountCents;
  const annualCents = amountCents * ANNUAL_PERIODS[period];
  if (!Number.isSafeInteger(annualCents)) throw new RangeError('Jahresbetrag überschreitet den sicheren Integerbereich');
  const { openingBalanceCents, timeline } = runTimeline(year, contributions, dues, opening);
  return {
    id, source, recurringId, categoryId, label, period, periodLabel: ANNUAL_PERIOD_LABELS[period],
    amountCents, annualCents, dueCount: ANNUAL_PERIODS[period], firstDueMonth: firstDue,
    dueMonths: dueMonths.map((m) => monthKey(year, m)),
    reserveBaseCents: Math.floor(annualCents / 12), reserveRemainderCents: annualCents % 12,
    monthlyReserveCents: contributions, openingBalanceCents, timeline,
    endBalanceCents: timeline[11].balanceCents,
    totalContributionCents: contributions.reduce(add, 0),
    totalDueCents: dues.reduce(add, 0),
    shortfallCents: timeline.reduce((s, t) => add(s, t.shortfallCents), 0),
  };
}

/** Beitrag je Kalendermonat: Position relativ zum ersten Fälligkeitsmonat (Rest-Cents auf frühe Positionen). */
function contributionFor(annualCents, firstDue, m) {
  const base = Math.floor(annualCents / 12);
  const rem = annualCents % 12;
  const pos = (((m - firstDue - 1) % 12) + 12) % 12;
  return base + (pos < rem ? 1 : 0);
}

/**
 * Periodisch fällige Kosten eines Jahres mit empfohlener Rücklage und kumuliertem Rücklagen-Verlauf.
 *
 * Quellen: (a) `ledger.recurring` mit `interval: 'yearly'` (Ausgabe, aktiv; `amountCents` = Betrag je
 * Fälligkeit; Start-/Enddatum beachtet), (b) `options.extraItems` – vom Aufrufer übergebene Posten
 * `{ id?, label, amountCents, period: 'yearly'|'halfyearly'|'quarterly', dueMonth: 1..12 }`
 * (`amountCents` je Fälligkeit, `dueMonth` = erster Fälligkeitsmonat). Das Modell kennt keine
 * halb-/vierteljährlichen Regeln; extraItems werden nie gespeichert.
 *
 * Rücklage: Jahresbetrag/12 je Monat, Rest-Cents auf die frühen Monate des Rücklagenzyklus (der Monat
 * nach der ersten Fälligkeit hat Position 0). Σ der zwölf Raten === Jahresbetrag.
 * Verlauf: Rücklage wächst, Fälligkeit zieht ab; der Stand ist nie negativ – was die Rücklage zur
 * Fälligkeit nicht deckt, steht in `shortfallCents` (`underfunded: true`).
 * `options.opening`: 'zero' (Standard, Start bei 0 €) oder 'steady' (Startstand = kleinster Betrag, bei dem
 * nie etwas fehlt, d. h. die Rücklage läuft schon seit dem Vorjahr).
 */
export function computeAnnualItems(data, year, options = {}) {
  assertYear(year);
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('options muss ein Objekt sein');
  const opening = options.opening ?? 'zero';
  if (!YEAR_OPENING_MODES.includes(opening)) throw new RangeError(`Ungültiger Startstand-Modus: ${String(opening)}`);
  const extraItems = options.extraItems ?? [];
  if (!Array.isArray(extraItems)) throw new TypeError('extraItems muss ein Array sein');

  const categories = new Map();
  for (const c of arr(data?.ledger?.categories)) if (c && typeof c.id === 'string') categories.set(c.id, c);
  const items = [];

  // (a) jährliche Regeln aus dem Modell
  for (const r of arr(data?.ledger?.recurring)) {
    if (!r || r.interval !== 'yearly' || r.type !== 'expense' || r.active === false) continue;
    if (!Number.isSafeInteger(r.amountCents) || r.amountCents <= 0 || typeof r.startDate !== 'string') continue;
    if (!/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(r.startDate)) continue;
    const dueMonth = Number(r.startDate.slice(5, 7));
    const startDay = Number(r.startDate.slice(8, 10));
    const endDate = typeof r.endDate === 'string' ? r.endDate : null;
    const validCycle = (y) => {
      if (y < 1 || y > 9999) return false;
      const due = `${pad4(y)}-${pad2(dueMonth)}-${pad2(Math.min(startDay, daysInMonth(y, dueMonth)))}`;
      return due >= r.startDate && (endDate === null || due <= endDate);
    };
    const annual = r.amountCents;
    const contributions = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      return validCycle(m <= dueMonth ? year : year + 1) ? contributionFor(annual, dueMonth, m) : 0;
    });
    const dueInYear = validCycle(year);
    if (!dueInYear && contributions.every((c) => c === 0)) continue;
    items.push(buildItem({
      id: `recurring:${r.id}`, source: 'recurring', recurringId: typeof r.id === 'string' ? r.id : null,
      categoryId: typeof r.categoryId === 'string' ? r.categoryId : null,
      label: recurringLabel(r, categories), period: 'yearly', amountCents: annual, firstDue: dueMonth,
      dueMonths: dueInYear ? [dueMonth] : [], contributions, year, opening,
    }));
  }

  // (b) vom Aufrufer übergebene Posten (halb-/vierteljährlich usw.)
  const seenExtra = new Set();
  extraItems.forEach((raw, index) => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError(`extraItems[${index}] muss ein Objekt sein`);
    const id = raw.id === undefined ? `extra-${index + 1}` : raw.id;
    if (typeof id !== 'string' || !id.trim()) throw new TypeError(`extraItems[${index}].id muss ein nichtleerer Text sein`);
    if (seenExtra.has(id)) throw new RangeError(`Doppelte extraItems-ID: ${id}`);
    seenExtra.add(id);
    const label = typeof raw.label === 'string' ? raw.label.trim().slice(0, 80).trim() : '';
    if (!label) throw new TypeError(`extraItems[${index}].label muss ein nichtleerer Text sein`);
    if (!Number.isSafeInteger(raw.amountCents) || raw.amountCents < 0) throw new RangeError(`extraItems[${index}].amountCents muss ein nichtnegativer sicherer Centbetrag sein`);
    if (!Object.hasOwn(ANNUAL_PERIODS, raw.period)) throw new RangeError(`extraItems[${index}].period muss yearly, halfyearly oder quarterly sein`);
    if (!Number.isInteger(raw.dueMonth) || raw.dueMonth < 1 || raw.dueMonth > 12) throw new RangeError(`extraItems[${index}].dueMonth muss 1..12 sein`);
    const annual = raw.amountCents * ANNUAL_PERIODS[raw.period];
    if (!Number.isSafeInteger(annual)) throw new RangeError('Jahresbetrag überschreitet den sicheren Integerbereich');
    const contributions = Array.from({ length: 12 }, (_, i) => contributionFor(annual, raw.dueMonth, i + 1));
    items.push(buildItem({
      id: `extra:${id}`, source: 'extra', label, period: raw.period, amountCents: raw.amountCents, firstDue: raw.dueMonth,
      dueMonths: dueMonthNumbers(raw.period, raw.dueMonth), contributions, year, opening,
    }));
  });

  items.sort((a, b) => a.firstDueMonth - b.firstDueMonth || a.label.localeCompare(b.label, 'de') || (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)));

  // Summen über alle Posten
  const monthlyReserveCents = Array.from({ length: 12 }, (_, i) => items.reduce((s, it) => add(s, it.monthlyReserveCents[i]), 0));
  const timeline = Array.from({ length: 12 }, (_, i) => {
    const t = (key) => items.reduce((s, it) => add(s, it.timeline[i][key]), 0);
    const shortfall = t('shortfallCents');
    return {
      month: monthKey(year, i + 1), contributionCents: t('contributionCents'), dueCents: t('dueCents'),
      balanceCents: t('balanceCents'), shortfallCents: shortfall, underfunded: shortfall > 0,
    };
  });
  const totals = {
    annualCents: items.reduce((s, it) => add(s, it.annualCents), 0),
    openingBalanceCents: items.reduce((s, it) => add(s, it.openingBalanceCents), 0),
    totalContributionCents: monthlyReserveCents.reduce(add, 0),
    totalDueCents: items.reduce((s, it) => add(s, it.totalDueCents), 0),
    endBalanceCents: timeline[11].balanceCents,
    shortfallCents: timeline.reduce((s, t) => add(s, t.shortfallCents), 0),
    monthlyReserveCents, timeline,
  };

  const warnings = [];
  for (const it of items) {
    for (const t of it.timeline) {
      if (!t.underfunded) continue;
      const m = Number(t.month.slice(5));
      warnings.push({
        itemId: it.id, month: t.month,
        message: `„${it.label}“: Zur Fälligkeit im ${monthLabel(year, m)} fehlen ${euro(t.shortfallCents)} Rücklage.`,
      });
    }
  }
  return { year, opening, items, totals, warnings };
}

// ---------------------------------------------------------------- planYearFromMonth

function fail(error, code, extra = {}) {
  return { ok: false, error, code, ...extra };
}

function resolveFillMonths(fillMonths, year) {
  const list = fillMonths === undefined ? Array.from({ length: 12 }, (_, i) => i + 1) : fillMonths;
  if (!Array.isArray(list)) return { error: 'fillMonths muss eine Liste von Monaten (1–12 oder JJJJ-MM) sein.' };
  const picked = new Set();
  for (const v of list) {
    if (Number.isInteger(v) && v >= 1 && v <= 12) picked.add(v);
    else if (typeof v === 'string' && isCalendarMonth(v) && Number(v.slice(0, 4)) === year) picked.add(Number(v.slice(5)));
    else return { error: `Ungültiger Monat in fillMonths: ${String(v)}. Erlaubt sind 1–12 oder JJJJ-MM im Jahr ${year}.` };
  }
  return { months: [...picked].sort((a, b) => a - b).map((m) => monthKey(year, m)) };
}

/**
 * Kopiert die Posten eines Quellmonats auf gewählte Monate eines Jahres (nur Plan, nie Buchungen).
 *  - `mode: 'copy'` (Standard): gleiche Beträge; übersteigt die Kopie das Limit des Zielmonats, wird dieser
 *    Monat übersprungen (nichts teilweise kopiert).
 *  - `mode: 'reserve-share'`: Anteilsmodus – jeder Posten behält seinen Anteil am Betrag „zur Verfügung“ des
 *    Quellmonats; die Beträge werden auf den Betrag des Zielmonats umgerechnet (größte Reste, kein
 *    Cent-Verlust, Σ = gerundeter Anteil der Quellsumme ≤ Limit).
 * Bestehende Monate (mit mind. einem Posten) werden nie überschrieben; Monate ohne Betrag „zur Verfügung“
 * (oder mit 0 €) werden übersprungen – es wird kein Limit angelegt oder geändert. Einmal-Posten (Bereichsart
 * „Einmalig“ oder Kostenart „einmalig“) werden nur mit `includeOneOff: true` mitkopiert.
 * -> { ok:true, data, year, sourceMonth, mode, filled:[{month, copied, totalCents, limitCents}],
 *      skipped:[{month, code, reason}], copiedCount, messages:[…] } oder { ok:false, error, code, … }
 */
export function planYearFromMonth(data, sourceMonth, year, options = {}) {
  if (!isYear(year)) return fail(`Ungültiges Jahr: ${String(year)} (erlaubt 1..9999).`, 'YEAR');
  if (typeof sourceMonth !== 'string' || !isCalendarMonth(sourceMonth)) return fail('Ungültiger Quellmonat: Kalendermonat im Format JJJJ-MM erforderlich.', 'MONTH');
  if (options === null || typeof options !== 'object' || Array.isArray(options)) return fail('Die Optionen müssen ein Objekt sein.', 'OBJECT');
  const mode = options.mode ?? 'copy';
  if (!PLAN_MODES.includes(mode)) return fail(`Unbekannter Modus „${String(mode)}“; erlaubt sind ${PLAN_MODES.join(' und ')}.`, 'MODE');
  const includeOneOff = options.includeOneOff === true;
  const fill = resolveFillMonths(options.fillMonths, year);
  if (fill.error) return fail(fill.error, 'MONTH');
  if (!fill.months.length) return fail('Es sind keine Zielmonate ausgewählt.', 'NO_MONTHS');

  let draft;
  try {
    draft = normalizeDesktopData(data);
  } catch (e) {
    if (e instanceof ModelValidationError) return { ok: false, error: `Eingangsdaten ungültig: ${e.message}`, code: e.code, path: e.path };
    throw e;
  }

  const areaKind = new Map(draft.budget.areas.map((a) => [a.id, a.kind]));
  const sourceAll = draft.budget.allocations.filter((a) => a.month === sourceMonth);
  if (!sourceAll.length) return fail(`Im Quellmonat ${sourceMonth} gibt es keine Posten zum Kopieren.`, 'EMPTY');
  const source = sourceAll.filter((a) => includeOneOff || (areaKind.get(a.areaId) !== 'oneoff' && a.costType !== 'one_off'));
  const messages = [];
  if (source.length < sourceAll.length) {
    const n = sourceAll.length - source.length;
    messages.push(`${n} ${n === 1 ? 'Einmal-Posten wurde' : 'Einmal-Posten wurden'} nicht mitkopiert.`);
  }
  if (!source.length) return fail(`Im Quellmonat ${sourceMonth} gibt es nur Einmal-Posten; nichts zum Kopieren.`, 'EMPTY');
  const sourceTotal = source.reduce((s, a) => add(s, a.amountCents), 0);

  const limitOf = (month) => {
    const rec = draft.budget.months.find((m) => m.month === month);
    return rec && rec.limitCents !== null && rec.limitCents !== undefined ? rec.limitCents : null;
  };
  const sourceLimit = limitOf(sourceMonth);
  if (mode === 'reserve-share' && (sourceLimit === null || sourceLimit === 0)) {
    return fail(`Für den Quellmonat ${sourceMonth} ist kein Betrag „zur Verfügung“ (> 0 €) gesetzt; Anteile sind nicht berechenbar.`, 'REFERENCE');
  }

  let work = draft;
  const filled = [];
  const skipped = [];
  const skip = (month, code, reason) => { skipped.push({ month, code, reason }); messages.push(`${month}: übersprungen – ${reason}`); };

  for (const month of fill.months) {
    if (month === sourceMonth) { skip(month, 'SOURCE', 'das ist der Quellmonat.'); continue; }
    if (work.budget.allocations.some((a) => a.month === month)) { skip(month, 'EXISTS', 'es gibt dort schon Posten (nichts wird überschrieben).'); continue; }
    const limit = limitOf(month);
    if (limit === null) { skip(month, 'NO_LIMIT', 'kein Betrag „zur Verfügung“ gesetzt.'); continue; }
    if (limit === 0) { skip(month, 'ZERO_LIMIT', 'der Betrag zur Verfügung ist 0 €.'); continue; }

    let amounts;
    if (mode === 'copy') {
      if (sourceTotal > limit) {
        skip(month, 'OVER_LIMIT', `die Kopie (${euro(sourceTotal)}) übersteigt den Betrag zur Verfügung (${euro(limit)}).`);
        continue;
      }
      amounts = source.map((a) => a.amountCents);
    } else {
      // Gesamtsumme = Quellsumme × Ziel/Quelle, halbwertig gerundet (≤ Ziellimit, da Quellsumme ≤ Quelllimit)
      const total = Number((2n * BigInt(sourceTotal) * BigInt(limit) + BigInt(sourceLimit)) / (2n * BigInt(sourceLimit)));
      amounts = apportion(total, source.map((a) => a.amountCents));
    }

    let step = work;
    let monthTotal = 0;
    for (let i = 0; i < source.length; i += 1) {
      const a = source[i];
      const row = { month, areaId: a.areaId, label: a.label, amountCents: amounts[i] };
      for (const k of ['priority', 'costType', 'categoryId', 'bucketId', 'goalId', 'recurringId']) {
        if (a[k] !== undefined && a[k] !== null) row[k] = a[k];
      }
      const r = addAllocation(step, row);
      if (!r.ok) return fail(`Kopieren nach ${month} fehlgeschlagen: ${r.error}`, r.code, { month });
      step = r.data;
      monthTotal = add(monthTotal, amounts[i]);
    }
    work = step;
    filled.push({ month, copied: source.length, totalCents: monthTotal, limitCents: limit });
    messages.push(`${month}: ${source.length} Posten geplant (${euro(monthTotal)} von ${euro(limit)}).`);
  }

  if (!filled.length) {
    return fail(`Es wurde nichts kopiert. ${skipped.map((s) => `${s.month}: ${s.reason}`).join(' ')}`.trim(), 'NOTHING_COPIED', { skipped, messages });
  }
  return {
    ok: true, data: work, year, sourceMonth, mode, filled, skipped,
    copiedCount: filled.reduce((s, f) => s + f.copied, 0), messages,
  };
}
