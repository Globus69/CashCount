// Jahresplanung der Verteilungsmatrix (ausschließlich synthetische Daten).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAN_MODES, ANNUAL_PERIODS, computeYearPlan, computeAnnualItems, planYearFromMonth, distributeReserveCents,
} from '../core/distribution-year.mjs';
import { computeMonthGrid, computeDistribution } from '../core/distribution.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const tx = (id, date, amountCents, categoryId, extra = {}) =>
  ({ id, date, amountCents, categoryId, type: 'expense', accountId: 'acc', ...extra });
const month = (m, limitCents) => ({ month: m, limitCents, categoryLimits: [] });
const alloc = (id, m, areaId, label, amountCents, extra = {}) => ({ id, month: m, areaId, label, amountCents, ...extra });
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
const ym = (y) => Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);

const base = () => {
  const d = createEmptyDesktopData();
  d.ledger.accounts = [{ id: 'acc', name: 'Giro', startBalanceCents: 0 }];
  d.ledger.categories = [
    { id: 'rent', name: 'Miete', type: 'expense', parentId: null },
    { id: 'food', name: 'Essen', type: 'both', parentId: null },
    { id: 'ins', name: 'Versicherung', type: 'expense', parentId: null },
  ];
  d.budget.areas = [
    { id: 'a-res', name: 'Rücklagen', kind: 'reserve', order: 0 },
    { id: 'a-fix', name: 'Fixkosten', kind: 'fixed', order: 1 },
    { id: 'a-var', name: 'Variabel', kind: 'variable', order: 2 },
    { id: 'a-one', name: 'Einmalig', kind: 'oneoff', order: 3 },
  ];
  return d;
};

// 2026: Jan 100000, Feb 80000, Mär kein Limit, Apr 0, Mai 30000, Jun 100000 (leer), Rest kein Datensatz
const fixture = () => {
  const d = base();
  d.ledger.recurring = [{ id: 'rec-ins', type: 'expense', amountCents: 24000, accountId: 'acc', categoryId: 'ins', interval: 'yearly', startDate: '2025-03-15' }];
  d.budget.months = [month('2026-01', 100000), month('2026-02', 80000), month('2026-03', null), month('2026-04', 0), month('2026-05', 30000), month('2026-06', 100000)];
  d.budget.allocations = [
    alloc('p1', '2026-01', 'a-fix', 'Miete', 60000, { priority: 'must', categoryId: 'rent' }),
    alloc('p2', '2026-01', 'a-res', 'Urlaub', 10000),
    alloc('p3', '2026-01', 'a-var', 'Essen', 5000, { categoryId: 'food' }),
    alloc('p4', '2026-01', 'a-one', 'Sofa', 7000),
    alloc('q1', '2026-02', 'a-fix', 'Miete', 60000, { categoryId: 'rent' }),
  ];
  d.ledger.transactions = [
    tx('t1', '2026-01-03', 61000, 'rent'), tx('t2', '2026-01-20', 4000, 'food'),
    tx('t3', '2026-02-02', 60000, 'rent'), tx('t4', '2025-12-31', 999, 'food'),
  ];
  return normalizeDesktopData(d);
};

// ---------------------------------------------------------------- computeYearPlan

test('computeYearPlan: leere Daten ergeben zwölf Monate ohne Bereiche und eine Sammelwarnung', () => {
  const p = computeYearPlan(createEmptyDesktopData(), 2026);
  assert.equal(p.year, 2026);
  assert.deepEqual(p.months, ym(2026));
  assert.deepEqual(p.areas, []);
  assert.equal(p.monthTotals.length, 12);
  assert.ok(p.monthTotals.every((m) => m.availableCents === null && m.plannedCents === 0 && m.status === 'unset'));
  const t = p.yearTotals;
  assert.deepEqual([t.availableCents, t.actualCents, t.restCents, t.unallocatedCents], [null, null, null, null]);
  assert.deepEqual([t.plannedCents, t.monthsUnset, t.monthsOver, t.monthsUnder, t.availableMonths], [0, 12, 0, 0, 0]);
  assert.equal(t.unallocatedShareBp, 0);
  assert.equal(p.warnings.length, 1);
  assert.equal(p.warnings[0].code, 'NO_LIMIT');
  assert.match(p.warnings[0].message, /keinen Monat/);
});

test('computeYearPlan: verfügbarer Betrag je Monat ist limitCents oder null; Status und Über-/Unterplanung', () => {
  const p = computeYearPlan(fixture(), 2026);
  const by = Object.fromEntries(p.monthTotals.map((m) => [m.month, m]));
  assert.equal(by['2026-01'].availableCents, 100000);
  assert.equal(by['2026-03'].availableCents, null);
  assert.equal(by['2026-04'].availableCents, 0);
  assert.equal(by['2026-12'].availableCents, null);
  // Jan: 60000+10000+5000+7000 = 82000 von 100000
  assert.deepEqual([by['2026-01'].plannedCents, by['2026-01'].status, by['2026-01'].underplannedCents, by['2026-01'].overplannedCents], [82000, 'under', 18000, 0]);
  assert.equal(by['2026-01'].unallocatedCents, 18000);
  assert.deepEqual([by['2026-02'].status, by['2026-02'].underplannedCents], ['under', 20000]);
  assert.equal(by['2026-03'].status, 'unset');
  assert.equal(by['2026-04'].status, 'exact'); // 0 von 0
  assert.equal(by['2026-06'].underplannedCents, 100000);
  const t = p.yearTotals;
  assert.equal(t.availableCents, 100000 + 80000 + 0 + 30000 + 100000);
  assert.equal(t.availableMonths, 5);
  assert.equal(t.plannedCents, 82000 + 60000);
  assert.equal(t.underplannedCents, 18000 + 20000 + 30000 + 100000);
  assert.equal(t.unallocatedCents, t.availableCents - t.plannedCents);
  assert.deepEqual([t.monthsUnset, t.monthsUnder, t.monthsExact, t.monthsOver], [7, 4, 1, 0]);
  assert.equal(t.monthsPlanned, 2);
});

test('computeYearPlan: Überplanung wird je Monat ausgewiesen (tolerant gegenüber nicht normalisierten Daten)', () => {
  const d = fixture();
  d.budget.allocations.push(alloc('x1', '2026-05', 'a-fix', 'Zu viel', 45000)); // 45000 > 30000
  const p = computeYearPlan(d, 2026);
  const may = p.monthTotals.find((m) => m.month === '2026-05');
  assert.deepEqual([may.status, may.overplannedCents, may.underplannedCents, may.unallocatedCents], ['over', 15000, 0, -15000]);
  assert.equal(p.yearTotals.monthsOver, 1);
  assert.equal(p.yearTotals.overplannedCents, 15000);
  const w = p.warnings.find((x) => x.code === 'OVERPLANNED');
  assert.equal(w.month, '2026-05');
  assert.match(w.message, /Mai 2026: Überplant um 150,00 €/);
});

test('computeYearPlan: nutzt computeMonthGrid; Zellen und Summen stimmen mit dem Raster überein', () => {
  const d = fixture();
  const p = computeYearPlan(d, 2026);
  const g = computeMonthGrid(d, '2026-01', 12);
  assert.deepEqual(p.months, g.months);
  assert.equal(p.areas.length, g.rows.length);
  p.areas.forEach((a, i) => {
    assert.equal(a.areaId, g.rows[i].areaId);
    a.cells.forEach((c, j) => {
      const gc = g.rows[i].cells[j];
      assert.deepEqual([c.month, c.plannedCents, c.actualCents, c.restCents, c.partial], [gc.month, gc.plannedCents, gc.actualCents, gc.restCents, gc.partial]);
    });
    assert.deepEqual([a.totals.plannedCents, a.totals.actualCents, a.totals.restCents], [g.rows[i].totals.plannedCents, g.rows[i].totals.actualCents, g.rows[i].totals.restCents]);
  });
  // Σ Bereichsplan je Monat = Monatssumme; Σ Monatssummen = Jahressumme
  p.monthTotals.forEach((m, j) => assert.equal(sum(p.areas.map((a) => a.cells[j].plannedCents)), m.plannedCents));
  assert.equal(sum(p.areas.map((a) => a.totals.plannedCents)), p.yearTotals.plannedCents);
});

test('computeYearPlan: Ist und Rest nur mit Beleg, Plan bleibt getrennt vom Ist', () => {
  const p = computeYearPlan(fixture(), 2026);
  const fix = p.areas.find((a) => a.areaId === 'a-fix');
  assert.deepEqual([fix.cells[0].plannedCents, fix.cells[0].actualCents, fix.cells[0].restCents], [60000, 61000, -1000]); // Rest bleibt negativ
  assert.deepEqual([fix.cells[1].plannedCents, fix.cells[1].actualCents, fix.cells[1].restCents], [60000, 60000, 0]);
  assert.equal(fix.cells[2].actualCents, null);
  assert.deepEqual([fix.totals.plannedCents, fix.totals.actualCents, fix.totals.restCents], [120000, 121000, -1000]);
  const res = p.areas.find((a) => a.areaId === 'a-res'); // Ziel/ohne Bezug -> kein Ist
  assert.deepEqual([res.cells[0].plannedCents, res.cells[0].actualCents, res.cells[0].partial], [10000, null, true]);
  const jan = p.monthTotals[0];
  assert.equal(jan.actualCents, 61000 + 4000);
  assert.equal(jan.restCents, -1000 + 1000);
  assert.equal(jan.partial, true);
  assert.equal(p.yearTotals.partial, true);
  // 2025-12-31 gehört nicht zu 2026
  assert.equal(p.areas.find((a) => a.areaId === 'a-var').cells[0].actualCents, 4000);
});

test('computeYearPlan: Anteile in Basispunkten summieren sich je Monat und im Jahr exakt auf 10000', () => {
  const d = base();
  d.budget.months = [month('2026-01', 10000), month('2026-02', 9999)];
  d.budget.allocations = [
    alloc('a', '2026-01', 'a-fix', 'A', 3333), alloc('b', '2026-01', 'a-res', 'B', 3333), alloc('c', '2026-01', 'a-var', 'C', 3333),
    alloc('e', '2026-02', 'a-fix', 'E', 1), alloc('f', '2026-02', 'a-var', 'F', 2),
  ];
  const p = computeYearPlan(d, 2026);
  p.monthTotals.slice(0, 2).forEach((m, j) => {
    assert.equal(sum(p.areas.map((a) => a.cells[j].shareBp)) + m.unallocatedShareBp, 10000);
  });
  assert.equal(sum(p.areas.map((a) => a.totals.shareBp)) + p.yearTotals.unallocatedShareBp, 10000);
  assert.ok(p.areas.every((a) => Number.isInteger(a.totals.shareBp)));
  // Jahresbezug: 10000+9999 verfügbar -> Verplant 9999+3 = 10002 von 19999
  assert.ok(p.yearTotals.unallocatedShareBp > 0);
});

test('computeYearPlan: Überplanung im Jahresanteil nutzt die Planungssumme als Bezug', () => {
  const d = base();
  d.budget.months = [month('2026-01', 100)];
  d.budget.allocations = [alloc('a', '2026-01', 'a-fix', 'A', 150), alloc('b', '2026-01', 'a-var', 'B', 50)];
  const p = computeYearPlan(d, 2026);
  assert.equal(p.yearTotals.unallocatedShareBp, 0);
  assert.deepEqual(p.areas.map((a) => a.totals.shareBp), [0, 7500, 2500, 0]);
  assert.equal(sum(p.areas.map((a) => a.totals.shareBp)), 10000);
});

test('computeYearPlan: Jahreswechsel – Dezember gehört zum alten, Januar zum neuen Jahr', () => {
  const d = base();
  d.budget.months = [month('2026-12', 50000), month('2027-01', 60000)];
  d.budget.allocations = [alloc('a', '2026-12', 'a-fix', 'Dez', 1000), alloc('b', '2027-01', 'a-fix', 'Jan', 2000)];
  d.ledger.accounts = [{ id: 'acc', name: 'Giro', startBalanceCents: 0 }];
  const y26 = computeYearPlan(d, 2026);
  const y27 = computeYearPlan(d, 2027);
  assert.equal(y26.months[11], '2026-12');
  assert.equal(y27.months[0], '2027-01');
  assert.equal(y26.yearTotals.plannedCents, 1000);
  assert.equal(y27.yearTotals.plannedCents, 2000);
  assert.equal(y26.monthTotals[11].availableCents, 50000);
  assert.equal(y27.monthTotals[0].availableCents, 60000);
  assert.equal(computeYearPlan(d, 2025).yearTotals.plannedCents, 0);
});

test('computeYearPlan: Schaltjahr ist nicht relevant (immer zwölf Monate, 29. Februar zählt zum Februar)', () => {
  const d = base();
  d.budget.months = [month('2024-02', 10000), month('2025-02', 10000)];
  d.budget.allocations = [alloc('a', '2024-02', 'a-var', 'Essen', 5000, { categoryId: 'food' }), alloc('b', '2025-02', 'a-var', 'Essen', 5000, { categoryId: 'food' })];
  d.ledger.transactions = [tx('x', '2024-02-29', 100, 'food'), tx('y', '2025-02-28', 200, 'food')];
  const p24 = computeYearPlan(d, 2024);
  const p25 = computeYearPlan(d, 2025);
  assert.equal(p24.months.length, 12);
  assert.equal(p25.months.length, 12);
  assert.equal(p24.areas.find((a) => a.areaId === 'a-var').cells[1].actualCents, 100);
  assert.equal(p25.areas.find((a) => a.areaId === 'a-var').cells[1].actualCents, 200);
});

test('computeYearPlan: Warnungen sind deutsch (Sammelwarnung, unverplant, Muss)', () => {
  const d = fixture();
  d.budget.allocations.push(alloc('m', '2026-05', 'a-fix', 'Muss', 40000, { priority: 'must' }));
  const p = computeYearPlan(d, 2026);
  const codes = p.warnings.map((w) => w.code);
  assert.ok(codes.includes('NO_LIMIT'));
  assert.ok(codes.includes('UNPLANNED')); // Juni: Betrag gesetzt, nichts verplant
  assert.ok(codes.includes('MUST_UNCOVERED'));
  const noLimit = p.warnings.find((w) => w.code === 'NO_LIMIT');
  assert.equal(noLimit.month, null);
  assert.match(noLimit.message, /7 Monate .*Mär/);
  assert.ok(p.warnings.every((w) => typeof w.message === 'string' && w.message.length > 0));
});

test('computeYearPlan: ungültiges Jahr wirft, Eingabe bleibt unverändert (auch eingefroren)', () => {
  for (const y of [0, -1, 10000, 2026.5, '2026', null, undefined, NaN]) assert.throws(() => computeYearPlan(fixture(), y), RangeError);
  const d = deepFreeze(fixture());
  const before = structuredClone(d);
  computeYearPlan(d, 2026);
  assert.deepEqual(d, before);
});

test('computeYearPlan: Jahr 1 und 9999 sind gültig', () => {
  assert.equal(computeYearPlan(createEmptyDesktopData(), 1).months[0], '0001-01');
  assert.equal(computeYearPlan(createEmptyDesktopData(), 9999).months[11], '9999-12');
});

test('computeYearPlan: Monatssumme entspricht computeDistribution je Monat', () => {
  const d = fixture();
  const p = computeYearPlan(d, 2026);
  p.months.forEach((m, i) => {
    const dist = computeDistribution(d, m);
    assert.equal(p.monthTotals[i].plannedCents, dist.allocatedCents);
    assert.equal(p.monthTotals[i].unallocatedCents, dist.unallocatedCents);
    assert.equal(p.monthTotals[i].availableCents, dist.availableCents);
  });
});

// ---------------------------------------------------------------- Rücklagenverteilung

test('distributeReserveCents: Jahresbetrag/12, Rest-Cents auf frühe Monate, nie ein Cent verloren', () => {
  assert.deepEqual(distributeReserveCents(100001), [8334, 8334, 8334, 8334, 8334, 8333, 8333, 8333, 8333, 8333, 8333, 8333]);
  assert.deepEqual(distributeReserveCents(0), new Array(12).fill(0));
  assert.deepEqual(distributeReserveCents(12), new Array(12).fill(1));
  assert.deepEqual(distributeReserveCents(11), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0]);
  for (const a of [1, 5, 11, 13, 99, 100, 101, 12345, 99999, 100001, 2 ** 40 + 7]) {
    const r = distributeReserveCents(a);
    assert.equal(sum(r), a);
    assert.ok(Math.max(...r) - Math.min(...r) <= 1);
    assert.ok(r.every((v, i) => i === 0 || r[i - 1] >= v)); // früh >= spät
  }
  assert.throws(() => distributeReserveCents(1.5), RangeError);
  assert.throws(() => distributeReserveCents(-1), RangeError);
});

// ---------------------------------------------------------------- computeAnnualItems

const recurring = (extra) => ({ id: 'r1', type: 'expense', amountCents: 100001, accountId: 'acc', categoryId: 'ins', interval: 'yearly', startDate: '2025-03-15', ...extra });
const withRecurring = (...rules) => { const d = base(); d.ledger.recurring = rules; return normalizeDesktopData(d); };

test('computeAnnualItems: leere Daten ergeben keine Posten', () => {
  const r = computeAnnualItems(createEmptyDesktopData(), 2026);
  assert.deepEqual(r.items, []);
  assert.equal(r.totals.annualCents, 0);
  assert.equal(r.totals.timeline.length, 12);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.opening, 'zero');
});

test('computeAnnualItems: jährliche Regel – Fälligkeit, 1/12-Rücklage mit Rest-Cents früh, Σ = Jahresbetrag', () => {
  const r = computeAnnualItems(withRecurring(recurring()), 2026, { opening: 'steady' });
  assert.equal(r.items.length, 1);
  const it = r.items[0];
  assert.deepEqual([it.source, it.period, it.amountCents, it.annualCents, it.dueCount], ['recurring', 'yearly', 100001, 100001, 1]);
  assert.equal(it.label, 'Versicherung'); // aus der Kategorie
  assert.equal(it.recurringId, 'r1');
  assert.deepEqual(it.dueMonths, ['2026-03']);
  assert.deepEqual([it.reserveBaseCents, it.reserveRemainderCents], [8333, 5]);
  // Zyklus ab April (Position 0): April..August erhalten den Rest-Cent
  assert.deepEqual(it.monthlyReserveCents, [8333, 8333, 8333, 8334, 8334, 8334, 8334, 8334, 8333, 8333, 8333, 8333]);
  assert.equal(it.totalContributionCents, 100001);
  assert.equal(it.totalDueCents, 100001);
});

test('computeAnnualItems: Verlauf steady – Rücklage wächst, Fälligkeit zieht ab, nie ein Fehlbetrag', () => {
  const it = computeAnnualItems(withRecurring(recurring()), 2026, { opening: 'steady' }).items[0];
  const apr2dec = 8334 * 5 + 8333 * 4;
  assert.equal(it.openingBalanceCents, apr2dec);
  const tl = it.timeline;
  assert.equal(tl[0].balanceCents, apr2dec + 8333);
  assert.equal(tl[1].balanceCents, apr2dec + 2 * 8333);
  assert.deepEqual([tl[2].dueCents, tl[2].balanceCents, tl[2].shortfallCents], [100001, 0, 0]); // März: Rücklage deckt alles
  assert.ok(tl.every((t) => t.balanceCents >= 0 && !t.underfunded && t.shortfallCents === 0));
  assert.equal(it.endBalanceCents, apr2dec);
  // Kumulierte Kontrolle: Stand = Start + Σ Beiträge − Σ Fälligkeiten
  let bal = it.openingBalanceCents;
  tl.forEach((t) => { bal += t.contributionCents - t.dueCents; assert.equal(t.balanceCents, bal); });
});

test('computeAnnualItems: Verlauf zero – Stand bleibt ≥ 0, Fehlbetrag wird markiert und Rücklage danach neu aufgebaut', () => {
  const r = computeAnnualItems(withRecurring(recurring()), 2026); // Standard: Start bei 0
  const it = r.items[0];
  assert.equal(it.openingBalanceCents, 0);
  const tl = it.timeline;
  assert.deepEqual(tl.slice(0, 2).map((t) => t.balanceCents), [8333, 16666]);
  assert.deepEqual([tl[2].underfunded, tl[2].shortfallCents, tl[2].balanceCents], [true, 100001 - 3 * 8333, 0]);
  assert.ok(tl.every((t) => t.balanceCents >= 0));
  assert.equal(it.shortfallCents, 100001 - 3 * 8333);
  assert.equal(it.endBalanceCents, 8334 * 5 + 8333 * 4);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0].message, /„Versicherung“: Zur Fälligkeit im Mär 2026 fehlen 750,02 € Rücklage\./);
  assert.equal(r.totals.shortfallCents, 100001 - 3 * 8333);
});

test('computeAnnualItems: Jahreswechsel – Fälligkeit im Januar, Rücklage läuft aus dem Vorjahr', () => {
  const d = withRecurring(recurring({ startDate: '2025-01-10', amountCents: 12000 }));
  const it = computeAnnualItems(d, 2026, { opening: 'steady' }).items[0];
  assert.deepEqual(it.dueMonths, ['2026-01']);
  assert.deepEqual(it.monthlyReserveCents, new Array(12).fill(1000));
  assert.equal(it.openingBalanceCents, 11000); // Feb..Dez des Vorjahres
  assert.deepEqual([it.timeline[0].dueCents, it.timeline[0].balanceCents], [12000, 0]);
  assert.equal(it.timeline[11].balanceCents, 11000); // Feb..Dez 2026 für Fälligkeit Januar 2027
});

test('computeAnnualItems: Start in der Zukunft spart schon vorher, ist aber im Jahr noch nicht fällig', () => {
  const d = withRecurring(recurring({ startDate: '2027-03-15', amountCents: 12000 }));
  const it = computeAnnualItems(d, 2026).items[0];
  assert.deepEqual(it.dueMonths, []);
  assert.equal(it.totalDueCents, 0);
  assert.deepEqual(it.monthlyReserveCents.slice(0, 3), [0, 0, 0]); // Zyklus 2026 beginnt vor Start nicht
  assert.ok(it.monthlyReserveCents.slice(3).every((c) => c === 1000)); // April..Dezember für Mär 2027
  assert.equal(it.endBalanceCents, 9000);
  // zwei Jahre vorher: noch gar nichts
  assert.deepEqual(computeAnnualItems(d, 2025).items, []);
});

test('computeAnnualItems: Enddatum beendet Fälligkeit und Rücklage', () => {
  const d = withRecurring(recurring({ startDate: '2025-03-15', endDate: '2026-02-28', amountCents: 12000 }));
  assert.deepEqual(computeAnnualItems(d, 2026).items, []); // Fälligkeit 15.03.2026 liegt nach dem Ende, Zyklus 2027 ebenso
  const d2 = withRecurring(recurring({ startDate: '2025-03-15', endDate: '2026-03-15', amountCents: 12000 }));
  const it = computeAnnualItems(d2, 2026).items[0];
  assert.deepEqual(it.dueMonths, ['2026-03']);
  assert.ok(it.monthlyReserveCents.slice(3).every((c) => c === 0)); // nach dem letzten Termin keine neue Rücklage
});

test('computeAnnualItems: Fälligkeit am 29. Februar wird im Nicht-Schaltjahr auf den Februar gelegt', () => {
  const d = withRecurring(recurring({ startDate: '2024-02-29', amountCents: 1200 }));
  assert.deepEqual(computeAnnualItems(d, 2026).items[0].dueMonths, ['2026-02']);
  assert.deepEqual(computeAnnualItems(d, 2028).items[0].dueMonths, ['2028-02']);
});

test('computeAnnualItems: andere Intervalle, Einnahmen und inaktive Regeln zählen nicht', () => {
  const d = base();
  d.ledger.categories.push({ id: 'pay', name: 'Lohn', type: 'income', parentId: null });
  d.ledger.recurring = [
    recurring({ id: 'm', interval: 'monthly', startDate: '2026-01-01' }),
    recurring({ id: 'w', interval: 'weekly', startDate: '2026-01-01' }),
    recurring({ id: 'i', type: 'income', categoryId: 'pay' }),
    recurring({ id: 'off', active: false }),
    recurring({ id: 'ok', amountCents: 6000 }),
  ];
  const r = computeAnnualItems(normalizeDesktopData(d), 2026);
  assert.deepEqual(r.items.map((i) => i.recurringId), ['ok']);
});

test('computeAnnualItems: vierteljährlicher Posten (extraItems) – Fälligkeiten, Verlauf zero und steady', () => {
  const extra = [{ id: 'q', label: 'Beitrag', amountCents: 30000, period: 'quarterly', dueMonth: 2 }];
  const z = computeAnnualItems(createEmptyDesktopData(), 2026, { extraItems: extra });
  const it = z.items[0];
  assert.deepEqual(it.dueMonths, ['2026-02', '2026-05', '2026-08', '2026-11']);
  assert.equal(it.annualCents, 120000);
  assert.ok(it.monthlyReserveCents.every((c) => c === 10000));
  assert.equal(it.source, 'extra');
  assert.deepEqual([it.timeline[1].shortfallCents, it.timeline[1].balanceCents], [10000, 0]); // Feb: 20000 von 30000
  assert.deepEqual([it.timeline[4].shortfallCents, it.timeline[4].balanceCents], [0, 0]); // Mai: 20000+10000 = 30000, passt genau
  const s = computeAnnualItems(createEmptyDesktopData(), 2026, { extraItems: extra, opening: 'steady' }).items[0];
  assert.equal(s.openingBalanceCents, 10000);
  assert.deepEqual(s.timeline.map((t) => t.balanceCents), [20000, 0, 10000, 20000, 0, 10000, 20000, 0, 10000, 20000, 0, 10000]);
  assert.ok(s.timeline.every((t) => !t.underfunded));
  assert.equal(s.totalDueCents, 120000);
});

test('computeAnnualItems: halbjährlicher Posten – Fälligkeitsmonate umlaufend sortiert', () => {
  const it = computeAnnualItems(createEmptyDesktopData(), 2026, { extraItems: [{ label: 'Halb', amountCents: 5000, period: 'halfyearly', dueMonth: 9 }] }).items[0];
  assert.deepEqual(it.dueMonths, ['2026-03', '2026-09']);
  assert.equal(it.annualCents, 10000);
  assert.equal(it.id, 'extra:extra-1');
  assert.equal(it.totalContributionCents, 10000);
  assert.deepEqual(ANNUAL_PERIODS, { yearly: 1, halfyearly: 2, quarterly: 4 });
});

test('computeAnnualItems: Rest-Cents liegen bei jedem Betrag auf frühen Monaten, Σ = Jahresbetrag', () => {
  for (const cents of [1, 7, 100, 101, 1999, 100001, 123457]) {
    for (const [period, count] of [['yearly', 1], ['halfyearly', 2], ['quarterly', 4]]) {
      for (const dueMonth of [1, 6, 12]) {
        const it = computeAnnualItems(createEmptyDesktopData(), 2027, { extraItems: [{ label: 'x', amountCents: cents, period, dueMonth }] }).items[0];
        assert.equal(it.totalContributionCents, cents * count, `${cents}/${period}/${dueMonth}`);
        assert.equal(it.dueMonths.length, count);
        assert.ok(Math.max(...it.monthlyReserveCents) - Math.min(...it.monthlyReserveCents) <= 1);
      }
    }
  }
  const it = computeAnnualItems(createEmptyDesktopData(), 2026, { extraItems: [{ label: 'Hundert', amountCents: 100, period: 'yearly', dueMonth: 12 }] }).items[0];
  assert.deepEqual(it.monthlyReserveCents, [9, 9, 9, 9, 8, 8, 8, 8, 8, 8, 8, 8]);
});

test('computeAnnualItems: Summen über mehrere Posten, deterministische Reihenfolge', () => {
  const d = withRecurring(recurring({ id: 'a', amountCents: 24000, startDate: '2025-06-01' }), recurring({ id: 'b', amountCents: 12000, startDate: '2025-01-01' }));
  const extra = [{ id: 'z', label: 'Zeitung', amountCents: 6000, period: 'halfyearly', dueMonth: 1 }, { id: 'y', label: 'Abo', amountCents: 6000, period: 'halfyearly', dueMonth: 1 }];
  const r = computeAnnualItems(d, 2026, { extraItems: extra, opening: 'steady' });
  assert.deepEqual(r.items.map((i) => i.id), ['extra:y', 'recurring:b', 'extra:z', 'recurring:a']); // erst Fälligkeitsmonat, dann Name (Abo, Versicherung, Zeitung)
  assert.equal(r.totals.annualCents, 24000 + 12000 + 12000 + 12000);
  assert.equal(r.totals.totalContributionCents, r.totals.annualCents);
  assert.deepEqual(r.totals.monthlyReserveCents.map((_, i) => sum(r.items.map((x) => x.monthlyReserveCents[i]))), r.totals.monthlyReserveCents);
  assert.deepEqual(r.totals.timeline.map((t) => t.balanceCents), r.totals.timeline.map((_, i) => sum(r.items.map((x) => x.timeline[i].balanceCents))));
  assert.equal(r.totals.shortfallCents, 0);
  assert.ok(r.totals.timeline.every((t) => t.balanceCents >= 0));
  const again = computeAnnualItems(d, 2026, { extraItems: extra, opening: 'steady' });
  assert.deepEqual(again, r);
});

test('computeAnnualItems: Eingabevalidierung und Unveränderlichkeit', () => {
  const ok = { label: 'A', amountCents: 100, period: 'yearly', dueMonth: 1 };
  const bad = [
    { ...ok, amountCents: 1.5 }, { ...ok, amountCents: -1 }, { ...ok, period: 'monthly' }, { ...ok, dueMonth: 13 },
    { ...ok, dueMonth: 0 }, { ...ok, dueMonth: 1.5 }, { ...ok, label: '  ' }, { ...ok, id: '' }, null, 'x',
  ];
  for (const b of bad) assert.throws(() => computeAnnualItems(createEmptyDesktopData(), 2026, { extraItems: [b] }), (e) => e instanceof RangeError || e instanceof TypeError, JSON.stringify(b));
  assert.throws(() => computeAnnualItems(createEmptyDesktopData(), 2026, { extraItems: [{ ...ok, id: 'a' }, { ...ok, id: 'a' }] }), RangeError);
  assert.throws(() => computeAnnualItems(createEmptyDesktopData(), 2026, { opening: 'weird' }), RangeError);
  assert.throws(() => computeAnnualItems(createEmptyDesktopData(), 2026, { extraItems: 'x' }), TypeError);
  assert.throws(() => computeAnnualItems(createEmptyDesktopData(), 0), RangeError);
  const d = deepFreeze(withRecurring(recurring()));
  const extra = deepFreeze([{ ...ok }]);
  const before = structuredClone(d);
  computeAnnualItems(d, 2026, { extraItems: extra });
  assert.deepEqual(d, before);
});

test('computeAnnualItems: Jahreswechsel zweier aufeinanderfolgender Jahre ist konsistent (Dez-Stand = Start des Folgejahres bei steady)', () => {
  const d = withRecurring(recurring({ amountCents: 12000, startDate: '2024-03-15' }));
  const a = computeAnnualItems(d, 2026, { opening: 'steady' }).items[0];
  const b = computeAnnualItems(d, 2027, { opening: 'steady' }).items[0];
  assert.equal(a.endBalanceCents, b.openingBalanceCents);
});

// ---------------------------------------------------------------- planYearFromMonth

const planFixture = () => {
  const d = base();
  d.ledger.recurring = [];
  d.budget.months = ym(2026).map((m) => month(m, 100000));
  d.budget.months.find((m) => m.month === '2026-03').limitCents = 50000;   // zu klein für die Kopie (75000)
  d.budget.months.find((m) => m.month === '2026-04').limitCents = null;    // kein Limit
  d.budget.months.find((m) => m.month === '2026-05').limitCents = 0;       // 0 €
  d.budget.allocations = [
    alloc('s1', '2026-01', 'a-fix', 'Miete', 60000, { priority: 'must', categoryId: 'rent' }),
    alloc('s2', '2026-01', 'a-res', 'Urlaub', 10000, { costType: 'fixed' }),
    alloc('s3', '2026-01', 'a-var', 'Essen', 5000, { priority: 'should', categoryId: 'food' }),
    alloc('s4', '2026-01', 'a-one', 'Sofa', 7000), // Einmal-Posten
    alloc('e1', '2026-02', 'a-var', 'Schon da', 1234),
  ];
  d.ledger.transactions = [tx('t1', '2026-01-03', 61000, 'rent'), tx('t2', '2026-07-05', 100, 'food')];
  return normalizeDesktopData(d);
};
const monthRows = (data, m) => data.budget.allocations.filter((a) => a.month === m);

test('planYearFromMonth: Modi sind exportiert, copy ist Standard', () => {
  assert.deepEqual([...PLAN_MODES], ['copy', 'reserve-share']);
  const r = planYearFromMonth(planFixture(), '2026-01', 2026, { fillMonths: [6] });
  assert.equal(r.ok, true);
  assert.equal(r.mode, 'copy');
});

test('planYearFromMonth copy: füllt freie Monate, überschreibt nichts, respektiert Limits, meldet deutsch', () => {
  const d = planFixture();
  const r = planYearFromMonth(d, '2026-01', 2026, { mode: 'copy' });
  assert.equal(r.ok, true, JSON.stringify(r));
  // gefüllt: Jun..Dez (7 Monate); übersprungen: Jan Quelle, Feb existiert, Mär Limit, Apr kein Limit, Mai 0 €
  assert.deepEqual(r.filled.map((f) => f.month), ym(2026).slice(5));
  assert.deepEqual(Object.fromEntries(r.skipped.map((s) => [s.month, s.code])), {
    '2026-01': 'SOURCE', '2026-02': 'EXISTS', '2026-03': 'OVER_LIMIT', '2026-04': 'NO_LIMIT', '2026-05': 'ZERO_LIMIT',
  });
  assert.ok(r.filled.every((f) => f.copied === 3 && f.totalCents === 75000 && f.limitCents === 100000)); // ohne Einmal-Posten
  assert.equal(r.copiedCount, 21);
  assert.deepEqual(monthRows(r.data, '2026-02'), monthRows(d, '2026-02')); // bestehender Monat unangetastet
  for (const m of ['2026-03', '2026-04', '2026-05']) assert.equal(monthRows(r.data, m).length, 0);
  assert.equal(r.data.budget.allocations.length, d.budget.allocations.length + 21);
  assert.ok(r.messages.some((x) => /^2026-02: übersprungen – es gibt dort schon Posten/.test(x)));
  assert.ok(r.messages.some((x) => /^2026-03: übersprungen – die Kopie \(750,00 €\) übersteigt den Betrag zur Verfügung \(500,00 €\)/.test(x)));
  assert.ok(r.messages.some((x) => /kein Betrag „zur Verfügung“ gesetzt/.test(x)));
  assert.ok(r.messages.some((x) => /1 Einmal-Posten wurde nicht mitkopiert/.test(x)));
  assert.ok(r.messages.some((x) => /^2026-06: 3 Posten geplant \(750,00 € von 1\.000,00 €\)/.test(x)));
  // Inhalt der Kopie: gleicher Bereich/Betrag/Priorität/Kostenart/Bezug, neue UUIDs
  const jun = monthRows(r.data, '2026-06');
  assert.deepEqual(jun.map((a) => [a.label, a.areaId, a.amountCents, a.priority, a.costType, a.categoryId]), [
    ['Miete', 'a-fix', 60000, 'must', undefined, 'rent'],
    ['Urlaub', 'a-res', 10000, undefined, 'fixed', undefined],
    ['Essen', 'a-var', 5000, 'should', undefined, 'food'],
  ]);
  const ids = r.data.budget.allocations.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(jun.every((a) => UUID.test(a.id)));
  assert.deepEqual(normalizeDesktopData(r.data), r.data);
});

test('planYearFromMonth: erzeugt nie Buchungen, ändert kein Ist und keine Limits (Plan strikt getrennt)', () => {
  const d = planFixture();
  const r = planYearFromMonth(d, '2026-01', 2026);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.ledger, d.ledger);
  assert.deepEqual(r.data.goals, d.goals);
  assert.deepEqual(r.data.envelopes, d.envelopes);
  assert.deepEqual(r.data.refunds, d.refunds);
  assert.deepEqual(r.data.plans, d.plans);
  assert.deepEqual(r.data.budget.months, d.budget.months); // keine Limits angelegt oder verändert
  assert.deepEqual(r.data.budget.areas, d.budget.areas);
  assert.equal(r.data.ledger.transactions.length, 2);
});

test('planYearFromMonth: Eingabe bleibt bei Erfolg und Fehler unverändert (eingefroren), Ergebnis teilt keine Referenzen', () => {
  const d = deepFreeze(planFixture());
  const before = structuredClone(d);
  const runs = [
    () => planYearFromMonth(d, '2026-01', 2026),
    () => planYearFromMonth(d, '2026-01', 2026, { mode: 'reserve-share' }),
    () => planYearFromMonth(d, '2026-07', 2026),
    () => planYearFromMonth(d, '2026-01', 2026, { mode: 'x' }),
    () => planYearFromMonth(d, '2026-01', 2026, { fillMonths: [2, 3, 4, 5] }),
  ];
  for (const run of runs) assert.doesNotThrow(run);
  assert.deepEqual(d, before);
  const r = planYearFromMonth(planFixture(), '2026-01', 2026, { fillMonths: [6] });
  r.data.budget.areas[0].name = 'Mutiert';
  r.data.ledger.transactions[0].amountCents = 1;
  assert.equal(planFixture().budget.areas[0].name, 'Rücklagen');
});

test('planYearFromMonth: fillMonths als Zahlen und JJJJ-MM, Duplikate zählen einmal', () => {
  const d = planFixture();
  const r = planYearFromMonth(d, '2026-01', 2026, { fillMonths: [8, '2026-06', 8, 9] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.filled.map((f) => f.month), ['2026-06', '2026-08', '2026-09']);
  assert.equal(r.skipped.length, 0);
  assert.equal(monthRows(r.data, '2026-07').length, 0);
});

test('planYearFromMonth: Jahreswechsel – Quelle Dezember des Vorjahres füllt das neue Jahr', () => {
  const d = base();
  d.budget.months = [month('2025-12', 100000), ...ym(2026).map((m) => month(m, 100000))];
  d.budget.allocations = [alloc('s1', '2025-12', 'a-fix', 'Miete', 60000), alloc('s2', '2025-12', 'a-res', 'Rücklage', 5)];
  const r = planYearFromMonth(normalizeDesktopData(d), '2025-12', 2026);
  assert.equal(r.ok, true);
  assert.equal(r.filled.length, 12);
  assert.equal(r.filled[0].month, '2026-01');
  assert.equal(monthRows(r.data, '2025-12').length, 2);
  assert.equal(r.data.budget.allocations.length, 2 + 24);
  const plan = computeYearPlan(r.data, 2026);
  assert.ok(plan.monthTotals.every((m) => m.plannedCents === 60005 && m.status === 'under'));
  assert.equal(plan.yearTotals.plannedCents, 12 * 60005);
  // Jahr 2027 hat keine Limits -> alles übersprungen -> Fehler mit Gründen
  const none = planYearFromMonth(r.data, '2026-12', 2027);
  assert.equal(none.ok, false);
});

test('planYearFromMonth: ohne Limit im Zielmonat wird kein Monatsdatensatz angelegt', () => {
  const d = base();
  d.budget.months = [month('2026-01', 1000)];
  d.budget.allocations = [alloc('s', '2026-01', 'a-fix', 'A', 100)];
  const r = planYearFromMonth(normalizeDesktopData(d), '2026-01', 2026);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'NOTHING_COPIED');
  assert.match(r.error, /Es wurde nichts kopiert\./);
  assert.equal(r.skipped.length, 12);
  assert.equal(r.data, undefined);
});

test('planYearFromMonth reserve-share: Anteile werden auf den Zielbetrag umgerechnet, kein Cent geht verloren', () => {
  const d = base();
  d.budget.months = [month('2026-01', 7), month('2026-02', 10), month('2026-03', 7), month('2026-04', 3)];
  d.budget.allocations = [alloc('a', '2026-01', 'a-fix', 'A', 1), alloc('b', '2026-01', 'a-res', 'B', 1), alloc('c', '2026-01', 'a-var', 'C', 1)];
  const r = planYearFromMonth(normalizeDesktopData(d), '2026-01', 2026, { mode: 'reserve-share', fillMonths: [2, 3, 4] });
  assert.equal(r.ok, true, JSON.stringify(r));
  const amounts = (m) => monthRows(r.data, m).map((a) => a.amountCents);
  assert.deepEqual(amounts('2026-02'), [2, 1, 1]);        // 3·10/7 = 4,29 -> 4; Rest-Cent an den ersten
  assert.deepEqual(amounts('2026-03'), [1, 1, 1]);        // gleiches Limit -> identisch
  assert.deepEqual(amounts('2026-04'), [1, 0, 0]);        // 3·3/7 = 1,29 -> 1
  assert.ok(r.filled.every((f) => f.totalCents <= f.limitCents));
  assert.equal(r.mode, 'reserve-share');
});

test('planYearFromMonth reserve-share: größeres und kleineres Ziellimit, Σ nie über Limit, Verhältnisse bleiben', () => {
  const d = planFixture(); // Quelle: Limit 100000, Summe ohne Einmal-Posten 75000
  const r = planYearFromMonth(d, '2026-01', 2026, { mode: 'reserve-share', fillMonths: [3, 6] });
  assert.equal(r.ok, true, JSON.stringify(r));
  // Mär: Limit 50000 -> 37500 (Miete 30000, Urlaub 5000, Essen 2500) – im Gegensatz zu copy kein Überschreiten
  assert.deepEqual(monthRows(r.data, '2026-03').map((a) => a.amountCents), [30000, 5000, 2500]);
  assert.deepEqual(monthRows(r.data, '2026-06').map((a) => a.amountCents), [60000, 10000, 5000]);
  const plan = computeYearPlan(r.data, 2026);
  assert.equal(plan.monthTotals[2].plannedCents, 37500);
  assert.equal(plan.monthTotals[2].status, 'under');
  assert.deepEqual(plan.monthTotals[2].overplannedCents, 0);
});

test('planYearFromMonth reserve-share: ungeeignete Quelle (kein Limit) wird mit deutscher Meldung abgewiesen', () => {
  const d = base();
  d.budget.months = [month('2026-01', null), month('2026-02', 100)];
  const r = planYearFromMonth(normalizeDesktopData(d), '2026-01', 2026, { mode: 'reserve-share' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'EMPTY'); // keine Posten zuerst
  const d2 = planFixture();
  d2.budget.months.find((m) => m.month === '2026-01').limitCents = 0;
  d2.budget.allocations = d2.budget.allocations.map((a) => (a.month === '2026-01' ? { ...a, amountCents: 0 } : a));
  const r2 = planYearFromMonth(d2, '2026-01', 2026, { mode: 'reserve-share' });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'REFERENCE');
  assert.match(r2.error, /Anteile sind nicht berechenbar/);
});

test('planYearFromMonth: Einmal-Posten nur mit includeOneOff', () => {
  const d = planFixture();
  const r = planYearFromMonth(d, '2026-01', 2026, { fillMonths: [6], includeOneOff: true });
  assert.equal(r.ok, true);
  assert.equal(monthRows(r.data, '2026-06').length, 4);
  assert.equal(r.filled[0].totalCents, 82000);
  assert.ok(!r.messages.some((x) => /Einmal-Posten/.test(x)));
  const onlyOne = base();
  onlyOne.budget.months = [month('2026-01', 1000), month('2026-02', 1000)];
  onlyOne.budget.allocations = [alloc('o', '2026-01', 'a-one', 'Sofa', 100), alloc('c', '2026-01', 'a-fix', 'Einmalig', 50, { costType: 'one_off' })];
  const r2 = planYearFromMonth(normalizeDesktopData(onlyOne), '2026-01', 2026);
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'EMPTY');
  assert.match(r2.error, /nur Einmal-Posten/);
});

test('planYearFromMonth: wiederholtes Planen erzeugt keine Doppelposten', () => {
  const d = planFixture();
  const first = planYearFromMonth(d, '2026-01', 2026);
  assert.equal(first.ok, true);
  const second = planYearFromMonth(first.data, '2026-01', 2026);
  assert.equal(second.ok, false);
  assert.equal(second.code, 'NOTHING_COPIED');
  assert.ok(second.skipped.filter((s) => s.code === 'EXISTS').length >= 8);
});

test('planYearFromMonth: Ergebnis passt zur Jahresübersicht (keine Überplanung durch Kopieren)', () => {
  const r = planYearFromMonth(planFixture(), '2026-01', 2026);
  const p = computeYearPlan(r.data, 2026);
  assert.equal(p.yearTotals.monthsOver, 0);
  assert.equal(p.monthTotals[5].plannedCents, 75000);
  assert.equal(p.monthTotals[11].plannedCents, 75000);
  assert.equal(p.monthTotals[2].plannedCents, 0);
  assert.equal(p.areas.find((a) => a.areaId === 'a-fix').cells[6].actualCents, 0); // Juli: Kategorie ist verplant, aber nichts gebucht -> Ist 0
  assert.equal(p.areas.find((a) => a.areaId === 'a-var').cells[6].actualCents, 100); // Ist aus der Buchung, nicht aus dem Plan
});

test('planYearFromMonth: Fehlerfälle liefern ok:false mit deutscher Meldung und Code', () => {
  const d = planFixture();
  const cases = [
    [() => planYearFromMonth(d, '2026-01', 0), 'YEAR'],
    [() => planYearFromMonth(d, '2026-01', 2026.5), 'YEAR'],
    [() => planYearFromMonth(d, '2026-13', 2026), 'MONTH'],
    [() => planYearFromMonth(d, null, 2026), 'MONTH'],
    [() => planYearFromMonth(d, '2026-01', 2026, { mode: 'reserve' }), 'MODE'],
    [() => planYearFromMonth(d, '2026-01', 2026, { fillMonths: [] }), 'NO_MONTHS'],
    [() => planYearFromMonth(d, '2026-01', 2026, { fillMonths: [13] }), 'MONTH'],
    [() => planYearFromMonth(d, '2026-01', 2026, { fillMonths: ['2027-01'] }), 'MONTH'],
    [() => planYearFromMonth(d, '2026-01', 2026, { fillMonths: 'x' }), 'MONTH'],
    [() => planYearFromMonth(d, '2026-01', 2026, null), 'OBJECT'],
    [() => planYearFromMonth(d, '2026-09', 2026), 'EMPTY'],
  ];
  for (const [run, code] of cases) {
    const r = run();
    assert.equal(r.ok, false);
    assert.equal(r.code, code, r.error);
    assert.equal(typeof r.error, 'string');
    assert.ok(r.error.length > 5);
    assert.equal(r.data, undefined);
  }
});

test('planYearFromMonth: leere und ungültige Eingangsdaten werden als Fehler gemeldet, nicht als Ausnahme', () => {
  assert.equal(planYearFromMonth(createEmptyDesktopData(), '2026-01', 2026).code, 'EMPTY');
  const r = planYearFromMonth(null, '2026-01', 2026);
  assert.equal(r.ok, false);
  assert.match(r.error, /Eingangsdaten ungültig/);
  const broken = planFixture();
  broken.budget.allocations[0].amountCents = 1.5;
  assert.match(planYearFromMonth(broken, '2026-01', 2026).error, /Eingangsdaten ungültig/);
});

test('planYearFromMonth: ältere Daten ohne areas/allocations sind lauffähig (kein Quellposten -> EMPTY)', () => {
  const old = createEmptyDesktopData();
  delete old.budget.areas;
  delete old.budget.allocations;
  const r = planYearFromMonth(old, '2026-01', 2026);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'EMPTY');
  assert.deepEqual(computeYearPlan(old, 2026).areas, []);
});

test('planYearFromMonth: Bezüge auf Ziel/Umschlag/Regel werden mitkopiert, Kategorie nur einmal je Monat', () => {
  const d = base();
  d.goals = [{ id: 'goal', name: 'Urlaub', targetCents: 60000, monthlyContributionCents: 5000 }];
  d.envelopes.settings = { fundingAccountIds: ['acc'], overdraft: 'reject' };
  d.envelopes.buckets = [{ id: 'bucket', name: 'Hobby', categoryIds: ['food'] }];
  d.ledger.recurring = [recurring({ id: 'rule', amountCents: 6000 })];
  d.budget.months = [month('2026-01', 50000), month('2026-02', 50000)];
  d.budget.allocations = [
    alloc('a', '2026-01', 'a-res', 'Ziel', 5000, { goalId: 'goal' }),
    alloc('b', '2026-01', 'a-var', 'Umschlag', 2000, { bucketId: 'bucket' }),
    alloc('c', '2026-01', 'a-fix', 'Regel', 500, { recurringId: 'rule' }),
    alloc('d', '2026-01', 'a-var', 'Kat', 100, { categoryId: 'food' }),
  ];
  const r = planYearFromMonth(normalizeDesktopData(d), '2026-01', 2026, { fillMonths: [2] });
  assert.equal(r.ok, true, JSON.stringify(r));
  const feb = monthRows(r.data, '2026-02');
  assert.deepEqual(feb.map((a) => [a.goalId, a.bucketId, a.recurringId, a.categoryId]), [
    ['goal', undefined, undefined, undefined], [undefined, 'bucket', undefined, undefined],
    [undefined, undefined, 'rule', undefined], [undefined, undefined, undefined, 'food'],
  ]);
  assert.deepEqual(r.data.goals, normalizeDesktopData(d).goals); // Ziel unverändert, keine Zuweisung
  assert.deepEqual(r.data.envelopes.allocations, []);
});
