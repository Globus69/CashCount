import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDistribution, computePriorityMatrix, computeMonthGrid, suggestAllocations,
} from '../core/distribution.mjs';

// Ausschließlich synthetische Daten; die Funktionen bekommen sie direkt (ohne normalizeDesktopData).
const cat = (id, name, parentId = null, extra = {}) => ({ id, name, type: 'expense', parentId, ...extra });
const tx = (id, date, amountCents, categoryId, extra = {}) =>
  ({ id, date, amountCents, categoryId, type: 'expense', accountId: 'acc', ...extra });
const area = (id, name, kind, order) => ({ id, name, kind, ...(order === undefined ? {} : { order }) });
const alloc = (id, month, areaId, label, amountCents, extra = {}) => ({ id, month, areaId, label, amountCents, ...extra });

function base(overrides = {}) {
  return {
    budgetDesktopVersion: 1,
    ledger: {
      settings: {}, accounts: [{ id: 'acc', name: 'Giro', startBalanceCents: 0 }],
      categories: [
        cat('food', 'Essen'), cat('groc', 'Supermarkt', 'food'), cat('rest', 'Restaurant', 'food'),
        cat('rent', 'Miete'), cat('ins', 'Versicherung'), cat('fun', 'Freizeit'),
      ],
      transactions: [], transfers: [], recurring: [],
    },
    budget: { months: [{ month: '2026-05', limitCents: 100000, categoryLimits: [] }], templates: [], carryovers: [], areas: [], allocations: [] },
    plans: { events: [], links: [] }, goals: [],
    envelopes: { settings: null, buckets: [], allocations: [] }, refunds: [], annotations: [],
    ...overrides,
  };
}

test('leerer Monat: kein Datensatz → availableCents null, Warnung, keine Beträge', () => {
  const d = computeDistribution(base({ budget: { months: [], areas: [area('a', 'Fix', 'fixed')], allocations: [] } }), '2026-05');
  assert.equal(d.availableCents, null);
  assert.equal(d.unallocatedCents, null);
  assert.equal(d.allocatedCents, 0);
  assert.equal(d.areas.length, 1);
  assert.equal(d.areas[0].plannedCents, 0);
  assert.equal(d.areas[0].actualCents, null);
  assert.equal(d.areas[0].restCents, null);
  assert.equal(d.areas[0].partial, false);
  assert.equal(d.areas[0].shareBp, 0);
  assert.equal(d.metrics.mustCovered, null);
  assert.equal(d.metrics.fixShareBp, null);
  assert.ok(d.warnings.some((w) => w.includes('zur Verfügung')));
  // völlig leere Wurzel (fehlende Arrays) ist ebenfalls erlaubt
  const bare = computeDistribution({}, '2026-05');
  assert.equal(bare.availableCents, null);
  assert.deepEqual(bare.areas, []);
});

test('limitCents null → availableCents null und Warnung, Planung bleibt sichtbar', () => {
  const data = base();
  data.budget.months = [{ month: '2026-05', limitCents: null, categoryLimits: [] }];
  data.budget.areas = [area('a', 'Fix', 'fixed')];
  data.budget.allocations = [alloc('1', '2026-05', 'a', 'Miete', 50000)];
  const d = computeDistribution(data, '2026-05');
  assert.equal(d.availableCents, null);
  assert.equal(d.unallocatedCents, null);
  assert.equal(d.allocatedCents, 50000);
  assert.ok(d.warnings.length >= 1);
  assert.equal(d.areas[0].shareBp, 10000); // ohne Basis: Anteil an der Planungssumme
});

test('Überplanung bleibt negativ sichtbar und warnt; Anteile summieren weiter auf 10000', () => {
  const data = base();
  data.budget.months = [{ month: '2026-05', limitCents: 1000, categoryLimits: [] }];
  data.budget.areas = [area('a', 'A', 'fixed'), area('b', 'B', 'variable')];
  data.budget.allocations = [alloc('1', '2026-05', 'a', 'x', 1000), alloc('2', '2026-05', 'b', 'y', 500)];
  const d = computeDistribution(data, '2026-05');
  assert.equal(d.allocatedCents, 1500);
  assert.equal(d.unallocatedCents, -500);
  assert.ok(d.warnings.some((w) => w.includes('Überplant')));
  assert.equal(d.areas.reduce((s, r) => s + r.shareBp, 0) + d.unallocatedShareBp, 10000);
  assert.equal(d.unallocatedShareBp, 0);
});

test('Rundung: Anteile inkl. Rest-Zeile summieren genau auf 10000 Bp', () => {
  const data = base();
  data.budget.areas = [area('a', 'A', 'fixed', 1), area('b', 'B', 'variable', 2), area('c', 'C', 'reserve', 3)];
  data.budget.allocations = [
    alloc('1', '2026-05', 'a', 'a', 33333), alloc('2', '2026-05', 'b', 'b', 33333), alloc('3', '2026-05', 'c', 'c', 33333),
  ];
  const d = computeDistribution(data, '2026-05');
  assert.equal(d.unallocatedCents, 1);
  const total = d.areas.reduce((s, r) => s + r.shareBp, 0) + d.unallocatedShareBp;
  assert.equal(total, 10000);
  assert.deepEqual(d.areas.map((r) => r.shareBp), [3334, 3333, 3333]);
  assert.equal(d.unallocatedShareBp, 0);

  // vollständig verteilt: dritteln ohne Rest
  const full = base();
  full.budget.months = [{ month: '2026-05', limitCents: 100, categoryLimits: [] }];
  full.budget.areas = data.budget.areas;
  full.budget.allocations = [alloc('1', '2026-05', 'a', 'a', 33), alloc('2', '2026-05', 'b', 'b', 33), alloc('3', '2026-05', 'c', 'c', 33)];
  const f = computeDistribution(full, '2026-05');
  assert.equal(f.unallocatedCents, 1);
  assert.equal(f.areas.reduce((s, r) => s + r.shareBp, 0) + f.unallocatedShareBp, 10000);
  full.budget.allocations[2].amountCents = 34;
  const g = computeDistribution(full, '2026-05');
  assert.equal(g.unallocatedCents, 0);
  assert.equal(g.unallocatedShareBp, 0);
  assert.equal(g.areas.reduce((s, r) => s + r.shareBp, 0), 10000);

  // weitere krumme Verteilung: 7 Bereiche, Limit 99999
  const odd = base();
  odd.budget.months = [{ month: '2026-05', limitCents: 99999, categoryLimits: [] }];
  odd.budget.areas = Array.from({ length: 7 }, (_, i) => area(`r${i}`, `R${i}`, 'variable', i));
  odd.budget.allocations = odd.budget.areas.map((a, i) => alloc(`x${i}`, '2026-05', a.id, `l${i}`, 14285 + (i === 0 ? 4 : 0)));
  const o = computeDistribution(odd, '2026-05');
  assert.equal(o.areas.reduce((s, r) => s + r.shareBp, 0) + o.unallocatedShareBp, 10000);
});

test('Ist: Kategorie inkl. Unterkategorien, Regel-Buchungen, Referenzlose ohne Ist, partial-Flag, Überzug negativ', () => {
  const data = base();
  data.ledger.transactions = [
    tx('t1', '2026-05-02', 12000, 'groc'), tx('t2', '2026-05-09', 9000, 'rest'),
    tx('t3', '2026-05-10', 70000, 'rent', { recurringId: 'rec-rent' }),
    tx('t4', '2026-04-30', 5555, 'groc'), // anderer Monat
    { ...tx('t5', '2026-05-11', 777, 'groc'), type: 'income' }, // kein Ausgaben-Ist
  ];
  data.ledger.recurring = [{ id: 'rec-rent', type: 'expense', amountCents: 70000, accountId: 'acc', categoryId: 'rent', interval: 'monthly', startDate: '2026-01-01' }];
  data.goals = [{ id: 'g1', name: 'Urlaub', targetCents: 100000, monthlyContributionCents: 5000, purposeId: 'g1', assignments: [{ id: 'as', month: '2026-05', assignedCents: 5000 }] }];
  data.budget.areas = [area('v', 'Variabel', 'variable', 2), area('f', 'Fix', 'fixed', 1), area('r', 'Rücklagen', 'reserve', 3)];
  data.budget.allocations = [
    alloc('a1', '2026-05', 'v', 'Essen', 20000, { categoryId: 'food' }),
    alloc('a2', '2026-05', 'f', 'Miete', 65000, { recurringId: 'rec-rent' }),
    alloc('a3', '2026-05', 'r', 'Urlaub', 5000, { goalId: 'g1' }),
    alloc('a4', '2026-05', 'r', 'Puffer', 1000),
  ];
  const d = computeDistribution(data, '2026-05');
  assert.deepEqual(d.areas.map((a) => a.areaId), ['f', 'v', 'r']); // order
  const fix = d.areas[0];
  assert.equal(fix.actualCents, 70000);
  assert.equal(fix.restCents, -5000); // Überzug bleibt negativ
  assert.equal(fix.allocations[0].restCents, -5000);
  assert.equal(fix.partial, false);
  const food = d.areas[1];
  assert.equal(food.actualCents, 21000); // groc + rest, ohne April und ohne Einnahme
  assert.equal(food.restCents, -1000);
  const reserve = d.areas[2];
  assert.equal(reserve.actualCents, null); // Ziel/ohne Referenz: kein Ist-Beleg
  assert.equal(reserve.restCents, null);
  assert.equal(reserve.partial, true);
  assert.deepEqual(reserve.allocations.map((a) => [a.refKind, a.actualCents, a.restCents]), [['goal', null, null], [null, null, null]]);
  // gemischt: Ist nur teilweise vorhanden
  data.budget.allocations.push(alloc('a5', '2026-05', 'v', 'Sonstiges', 500));
  const m = computeDistribution(data, '2026-05');
  const mixed = m.areas.find((a) => a.areaId === 'v');
  assert.equal(mixed.partial, true);
  assert.equal(mixed.actualCents, 21000);
  assert.equal(mixed.plannedCents, 20500);
  assert.equal(mixed.restCents, -1000); // nur Posten mit Ist-Beleg
});

test('Kennzahlen: Fixquote, Muss-Deckung, frei nach Muss+Rücklage, Rücklagen-Rate', () => {
  const data = base();
  data.budget.areas = [area('f', 'Fix', 'fixed'), area('v', 'Var', 'variable'), area('r', 'Rück', 'reserve')];
  data.budget.allocations = [
    alloc('1', '2026-05', 'f', 'Miete', 40000, { priority: 'must' }),
    alloc('2', '2026-05', 'v', 'Essen', 20000, { priority: 'should' }),
    alloc('3', '2026-05', 'v', 'Spaß', 5000, { priority: 'could' }),
    alloc('4', '2026-05', 'v', 'Kleinkram', 1000),
    alloc('5', '2026-05', 'r', 'Notgroschen', 10000, { priority: 'must' }),
    alloc('6', '2026-05', 'r', 'Auto', 5000),
    alloc('7', '2026-05', 'v', 'Einmal', 2000, { costType: 'fixed' }),
  ];
  const { metrics, warnings } = computeDistribution(data, '2026-05');
  assert.equal(metrics.mustCents, 50000);
  assert.equal(metrics.shouldCents, 20000);
  assert.equal(metrics.couldCents, 5000);
  assert.equal(metrics.unprioritizedCents, 8000);
  assert.equal(metrics.mustCovered, true);
  // fix (abgeleitet/explizit): Miete 40000 + Notgroschen 10000 + Auto 5000 + Einmal(explizit fixed) 2000 = 57000
  assert.equal(metrics.fixShareBp, 5700);
  assert.equal(metrics.reserveRateBp, 1500);
  // frei = 100000 − (Muss 50000 inkl. Notgroschen) − (Rücklage ohne Muss 5000)
  assert.equal(metrics.freeAfterMustAndReserveCents, 45000);
  assert.equal(warnings.length, 0);

  data.budget.allocations[0].amountCents = 99000; // Muss > verfügbar
  const bad = computeDistribution(data, '2026-05');
  assert.equal(bad.metrics.mustCovered, false);
  assert.ok(bad.metrics.freeAfterMustAndReserveCents < 0);
  assert.ok(bad.warnings.some((w) => w.includes('Muss')));
});

test('Warnungen: unbekannter Bereich, doppelte Kategorie, ungültige Eingaben, Kategorie-Überlappung', () => {
  const data = base();
  data.budget.areas = [area('v', 'Var', 'variable')];
  data.budget.allocations = [
    alloc('1', '2026-05', 'zz', 'Waise', 10),
    alloc('2', '2026-05', 'v', 'A', 100, { categoryId: 'groc' }),
    alloc('3', '2026-05', 'v', 'B', 100, { categoryId: 'groc' }),
    alloc('4', '2026-05', 'v', 'Eltern', 100, { categoryId: 'food' }),
  ];
  const d = computeDistribution(data, '2026-05');
  assert.equal(d.allocatedCents, 300); // Waise zählt nicht
  assert.ok(d.warnings.some((w) => w.includes('unbekannten Bereich')));
  assert.ok(d.warnings.some((w) => w.includes('mehrfach verplant')));
  assert.ok(d.warnings.some((w) => w.includes('doppelt zählen')));
  // Floats/negativ/ungültiger Monat werden abgewiesen
  data.budget.allocations = [alloc('x', '2026-05', 'v', 'F', 10.5)];
  assert.throws(() => computeDistribution(data, '2026-05'), RangeError);
  data.budget.allocations = [alloc('x', '2026-05', 'v', 'N', -1)];
  assert.throws(() => computeDistribution(data, '2026-05'), RangeError);
  assert.throws(() => computeDistribution(base(), '2026-13'), RangeError);
});

test('Eingabe wird nie verändert', () => {
  const data = base();
  data.budget.areas = [area('v', 'Var', 'variable')];
  data.budget.allocations = [alloc('1', '2026-05', 'v', 'Essen', 100, { categoryId: 'food' })];
  data.ledger.transactions = [tx('t', '2026-05-01', 50, 'groc'), tx('h', '2026-04-01', 90, 'fun')];
  const before = structuredClone(data);
  computeDistribution(data, '2026-05');
  computePriorityMatrix(data, '2026-05');
  computeMonthGrid(data, '2026-05', 3);
  suggestAllocations(data, '2026-05');
  assert.deepEqual(data, before);
});

test('Prioritätsmatrix: Kostenart × Priorität (3 × 4) aus Planbeträgen', () => {
  const data = base();
  data.budget.areas = [area('f', 'Fix', 'fixed'), area('v', 'Var', 'variable'), area('e', 'Umschlag', 'envelope'), area('o', 'Einmal', 'oneoff'), area('r', 'Rück', 'reserve')];
  data.budget.allocations = [
    alloc('1', '2026-05', 'f', 'Miete', 40000, { priority: 'must' }),
    alloc('2', '2026-05', 'f', 'Netz', 3000, { priority: 'must' }),
    alloc('3', '2026-05', 'v', 'Essen', 20000, { priority: 'should' }),
    alloc('4', '2026-05', 'e', 'Kleidung', 4000), // variable, unset
    alloc('5', '2026-05', 'o', 'Reparatur', 7000, { priority: 'could' }), // one_off
    alloc('6', '2026-05', 'r', 'Rücklage', 9000, { costType: 'variable', priority: 'must' }), // explizit überschrieben
    alloc('7', '2026-05', 'r', 'Rücklage2', 1000), // reserve → fixed, unset
    alloc('8', '2026-06', 'f', 'Anderer Monat', 777),
  ];
  const m = computePriorityMatrix(data, '2026-05');
  assert.deepEqual(m.costTypes, ['fixed', 'variable', 'one_off']);
  assert.deepEqual(m.priorities, ['must', 'should', 'could', 'unset']);
  assert.equal(m.rows.length, 3);
  const cell = (ct, p) => m.rows.find((r) => r.costType === ct).cells[p];
  assert.deepEqual(cell('fixed', 'must'), { plannedCents: 43000, count: 2 });
  assert.deepEqual(cell('fixed', 'unset'), { plannedCents: 1000, count: 1 });
  assert.deepEqual(cell('variable', 'should'), { plannedCents: 20000, count: 1 });
  assert.deepEqual(cell('variable', 'unset'), { plannedCents: 4000, count: 1 });
  assert.deepEqual(cell('variable', 'must'), { plannedCents: 9000, count: 1 });
  assert.deepEqual(cell('one_off', 'could'), { plannedCents: 7000, count: 1 });
  assert.deepEqual(cell('one_off', 'must'), { plannedCents: 0, count: 0 });
  assert.equal(m.columnTotals.must.plannedCents, 52000);
  assert.equal(m.totalCents, 84000);
  assert.equal(m.count, 7);
  assert.equal(m.rows.reduce((s, r) => s + r.totalCents, 0), m.totalCents);
  // Leerer Monat: alles 0
  const empty = computePriorityMatrix(data, '2026-01');
  assert.equal(empty.totalCents, 0);
  assert.equal(empty.rows[0].cells.must.count, 0);
});

test('Monatsraster: Bereich × Monat mit Plan/Ist/Rest', () => {
  const data = base();
  data.budget.months = [
    { month: '2026-04', limitCents: 50000, categoryLimits: [] },
    { month: '2026-05', limitCents: 100000, categoryLimits: [] },
  ];
  data.budget.areas = [area('v', 'Variabel', 'variable', 1), area('f', 'Fix', 'fixed', 2)];
  data.budget.allocations = [
    alloc('1', '2026-04', 'v', 'Essen', 20000, { categoryId: 'food' }),
    alloc('2', '2026-05', 'v', 'Essen', 25000, { categoryId: 'food' }),
    alloc('3', '2026-05', 'f', 'Pauschal', 1000),
  ];
  data.ledger.transactions = [tx('a', '2026-04-03', 15000, 'groc'), tx('b', '2026-05-03', 26000, 'rest')];
  const g = computeMonthGrid(data, '2026-04', 3);
  assert.deepEqual(g.months, ['2026-04', '2026-05', '2026-06']);
  assert.equal(g.rows.length, 2);
  const v = g.rows[0];
  assert.deepEqual(v.cells.map((c) => [c.plannedCents, c.actualCents, c.restCents]), [
    [20000, 15000, 5000], [25000, 26000, -1000], [0, null, null],
  ]);
  assert.deepEqual(v.totals, { plannedCents: 45000, actualCents: 41000, restCents: 4000 });
  const f = g.rows[1];
  assert.equal(f.cells[1].partial, true);
  assert.equal(f.totals.actualCents, null);
  assert.deepEqual(g.monthTotals.map((m) => [m.availableCents, m.plannedCents, m.unallocatedCents]), [
    [50000, 20000, 30000], [100000, 26000, 74000], [null, 0, null],
  ]);
  assert.throws(() => computeMonthGrid(data, '2026-04', 0), RangeError);
  assert.throws(() => computeMonthGrid(data, 'x', 3), RangeError);
  // Jahreswechsel
  assert.deepEqual(computeMonthGrid(data, '2026-11', 3).months, ['2026-11', '2026-12', '2027-01']);
});

const recurring = (id, amountCents, interval, startDate, extra = {}) =>
  ({ id, type: 'expense', amountCents, accountId: 'acc', categoryId: 'ins', interval, startDate, ...extra });

test('Vorschläge Jahresrate: Centrest im Fälligkeitsmonat, Summe der 12 Monate = Jahresbetrag', () => {
  const data = base();
  data.ledger.recurring = [recurring('ins-y', 100001, 'yearly', '2026-03-15', { name: 'KFZ-Versicherung' })];
  const at = (m) => suggestAllocations(data, m).filter((s) => s.source === 'recurring');
  const window = ['2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03'];
  const amounts = window.map((m) => at(m)[0].amountCents);
  assert.equal(amounts.reduce((s, a) => s + a, 0), 100001);
  assert.deepEqual(amounts.slice(0, 11), Array(11).fill(8333));
  assert.equal(amounts[11], 8338); // Rest 5 ct im Fälligkeitsmonat
  const first = at('2026-03')[0];
  assert.equal(first.label, 'KFZ-Versicherung');
  assert.equal(first.areaKind, 'reserve');
  assert.deepEqual(first.refs, { recurringId: 'ins-y' });
  assert.equal(first.source, 'recurring');
  assert.equal(typeof first.note, 'string');
  assert.equal(at('2026-04')[0].amountCents, 8333); // nächster Zyklus beginnt
  assert.equal(at('2027-03')[0].amountCents, 8338);
  // vor dem ersten Zyklus (>11 Monate vor der ersten Fälligkeit) keine Rate
  assert.equal(at('2025-03').length, 0);
});

test('Vorschläge: Monats-/Wochenregeln, inaktiv, beendet, Einnahmen', () => {
  const data = base();
  data.ledger.recurring = [
    recurring('m', 5000, 'monthly', '2026-01-31'),
    recurring('w', 1000, 'weekly', '2026-01-05', { anchorDay: 1, categoryId: 'fun' }), // Montage
    recurring('off', 999, 'monthly', '2026-01-01', { active: false }),
    recurring('ended', 999, 'monthly', '2026-01-01', { endDate: '2026-03-31' }),
    recurring('future', 999, 'monthly', '2026-09-01'),
    { ...recurring('inc', 999, 'monthly', '2026-01-01'), type: 'income' },
  ];
  const s = suggestAllocations(data, '2026-02').filter((x) => x.source === 'recurring');
  assert.deepEqual(s.map((x) => x.refs.recurringId), ['m', 'w']);
  assert.equal(s[0].amountCents, 5000);
  assert.equal(s[0].areaKind, 'recurring');
  assert.equal(s[1].amountCents, 4000); // Februar 2026: 4 Montage
  const may = suggestAllocations(data, '2026-05').filter((x) => x.refs.recurringId === 'w');
  assert.equal(may[0].amountCents, 4000); // Mai 2026: Montage 4., 11., 18., 25.
});

test('Vorschläge: Ziele, Umschläge, Ø-Ist der letzten 3 Monate, keine Doppelvorschläge, nie gespeichert', () => {
  const data = base();
  data.goals = [
    { id: 'g1', name: 'Urlaub', targetCents: 100000, monthlyContributionCents: 7500, purposeId: 'g1', assignments: [] },
    { id: 'g2', name: 'Alt', targetCents: 1, monthlyContributionCents: 100, purposeId: 'g2', assignments: [], archived: true },
    { id: 'g3', name: 'Null', targetCents: 1, monthlyContributionCents: 0, purposeId: 'g3', assignments: [] },
    { id: 'g4', name: 'Fällig vorbei', targetCents: 1, monthlyContributionCents: 100, purposeId: 'g4', assignments: [], dueDate: '2026-03-01' },
  ];
  data.envelopes = {
    settings: null,
    buckets: [
      { id: 'b1', name: 'Kleidung', categoryIds: ['fun'] },
      { id: 'b2', name: 'Urlaubsumschlag', categoryIds: [], goalId: 'g1' },
      { id: 'b3', name: 'Archiv', categoryIds: [], archived: true },
    ],
    allocations: [
      { id: 'e1', month: '2026-05', bucketId: 'b1', amountCents: 3000 },
      { id: 'e2', month: '2026-05', bucketId: 'b1', amountCents: 501 },
      { id: 'e3', month: '2026-05', bucketId: 'b2', amountCents: 2000 },
      { id: 'e4', month: '2026-05', bucketId: 'b3', amountCents: 2000 },
      { id: 'e5', month: '2026-04', bucketId: 'b1', amountCents: 9999 },
    ],
  };
  data.ledger.transactions = [
    tx('h1', '2026-02-10', 30000, 'groc'), tx('h2', '2026-04-10', 10001, 'groc'),
    tx('h3', '2026-04-11', 6000, 'rent'), tx('h4', '2026-05-02', 99999, 'groc'), // laufender Monat zählt nicht
    tx('h5', '2026-01-31', 99999, 'groc'), // zu alt
    tx('h6', '2026-03-05', 4000, 'fun'), // durch Umschlag b1 abgedeckt (fun)
    tx('h7', '2026-03-06', 100, 'rest'), // 100/3 → 33
    tx('h8', '2026-03-07', 100, 'gone'), // gelöschte Kategorie: nie vorschlagen
  ];
  const before = structuredClone(data);
  const s = suggestAllocations(data, '2026-05');
  assert.deepEqual(data, before);
  const by = (src) => s.filter((x) => x.source === src);
  assert.deepEqual(by('goal').map((x) => [x.label, x.amountCents, x.areaKind]), [['Urlaub', 7500, 'reserve']]);
  assert.deepEqual(by('envelope').map((x) => [x.label, x.amountCents, x.areaKind, x.refs]), [['Kleidung', 3501, 'envelope', { bucketId: 'b1' }]]);
  const hist = by('history');
  const groc = hist.find((x) => x.refs.categoryId === 'groc');
  assert.equal(groc.amountCents, 13334); // (30000+10001)/3 = 13333,67 → 13334
  assert.equal(groc.label, 'Essen / Supermarkt');
  assert.equal(groc.areaKind, 'variable');
  assert.ok(hist.some((x) => x.refs.categoryId === 'rent' && x.amountCents === 2000));
  assert.ok(hist.some((x) => x.refs.categoryId === 'rest' && x.amountCents === 33));
  assert.ok(!hist.some((x) => x.refs.categoryId === 'fun'), 'Umschlag-Kategorie nicht doppelt');
  assert.ok(!hist.some((x) => x.refs.categoryId === 'gone'));
  for (const x of s) {
    assert.ok(Number.isSafeInteger(x.amountCents) && x.amountCents > 0);
    assert.ok(x.label.length >= 1 && x.label.length <= 80);
    assert.ok(['recurring', 'goal', 'envelope', 'history'].includes(x.source));
    assert.equal(typeof x.note, 'string');
  }
});

test('Vorschläge: bestehende Allokationen und Kategorien werden nicht doppelt vorgeschlagen', () => {
  const data = base();
  data.ledger.recurring = [recurring('r1', 4000, 'monthly', '2026-01-01', { categoryId: 'ins' }), recurring('r2', 900, 'monthly', '2026-01-01', { categoryId: 'fun' })];
  data.goals = [{ id: 'g1', name: 'Urlaub', targetCents: 1, monthlyContributionCents: 100, purposeId: 'g1', assignments: [] }];
  data.envelopes = { settings: null, buckets: [{ id: 'b1', name: 'Kleidung', categoryIds: [] }], allocations: [{ id: 'e', month: '2026-05', bucketId: 'b1', amountCents: 100 }] };
  data.ledger.transactions = [tx('h', '2026-04-01', 3000, 'groc'), tx('h2', '2026-04-01', 3000, 'ins'), tx('h3', '2026-04-01', 3000, 'rent')];
  data.budget.areas = [area('v', 'Var', 'variable')];
  data.budget.allocations = [
    alloc('1', '2026-05', 'v', 'Regel r1', 4000, { recurringId: 'r1' }),
    alloc('2', '2026-05', 'v', 'Ziel', 100, { goalId: 'g1' }),
    alloc('3', '2026-05', 'v', 'Umschlag', 100, { bucketId: 'b1' }),
    alloc('4', '2026-05', 'v', 'Essen gesamt', 5000, { categoryId: 'food' }), // deckt groc ab (Unterkategorie)
    alloc('5', '2026-05', 'v', 'Fun', 100, { categoryId: 'fun' }), // deckt Regel r2 (Kategorie fun)
    alloc('6', '2026-06', 'v', 'Anderer Monat', 100, { categoryId: 'rent' }), // zählt nur für Juni
  ];
  const s = suggestAllocations(data, '2026-05');
  assert.ok(!s.some((x) => x.refs.recurringId === 'r1'));
  assert.ok(!s.some((x) => x.refs.recurringId === 'r2'));
  assert.ok(!s.some((x) => x.refs.goalId === 'g1'));
  assert.ok(!s.some((x) => x.refs.bucketId === 'b1'));
  assert.ok(!s.some((x) => x.refs.categoryId === 'groc'));
  // ins: durch Regel r1 bereits als Allokation abgedeckt? r1 ist per recurringId verplant – Kategorie ins bleibt für Historie frei, aber nur 1× vorgeschlagen
  const ins = s.filter((x) => x.refs.categoryId === 'ins');
  assert.ok(ins.length <= 1);
  assert.ok(s.some((x) => x.refs.categoryId === 'rent' && x.source === 'history'));
  // Gleiche Quelle nie zweimal
  const keys = s.map((x) => JSON.stringify(x.refs));
  assert.equal(new Set(keys).size, keys.length);
});

test('Vorschläge: Regel und Historie derselben Kategorie erscheinen nicht doppelt', () => {
  const data = base();
  data.ledger.recurring = [recurring('r1', 4000, 'monthly', '2026-01-01', { categoryId: 'ins' })];
  data.ledger.transactions = [tx('h', '2026-04-01', 4000, 'ins'), tx('h2', '2026-04-01', 3000, 'groc')];
  const s = suggestAllocations(data, '2026-05');
  assert.equal(s.filter((x) => x.source === 'recurring').length, 1);
  assert.ok(!s.some((x) => x.source === 'history' && x.refs.categoryId === 'ins'));
  assert.ok(s.some((x) => x.source === 'history' && x.refs.categoryId === 'groc'));
  assert.deepEqual(suggestAllocations(base(), '2026-05'), []);
  assert.throws(() => suggestAllocations(base(), '2026-5'), RangeError);
});
