// Datenvertrag Verteilungsmatrix: budget.areas[] und budget.allocations[] (synthetische Daten).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AREA_KINDS, ALLOCATION_PRIORITIES, ALLOCATION_COST_TYPES, ModelValidationError,
  createEmptyDesktopData, normalizeDesktopData
} from '../core/model.mjs';

const base = () => {
  const d = createEmptyDesktopData();
  d.ledger.accounts = [{ id: 'acc', name: 'Giro', startBalanceCents: 0 }];
  d.ledger.categories = [
    { id: 'parent', name: 'Wohnen', type: 'expense', parentId: null },
    { id: 'rent', name: 'Miete', type: 'expense', parentId: 'parent' },
    { id: 'food', name: 'Essen', type: 'both', parentId: null },
    { id: 'old', name: 'Alt', type: 'expense', parentId: null, archived: true },
    { id: 'pay', name: 'Lohn', type: 'income', parentId: null }
  ];
  d.ledger.recurring = [{ id: 'rule', type: 'expense', amountCents: 5000, accountId: 'acc', categoryId: 'rent', interval: 'monthly', startDate: '2026-01-01' }];
  d.goals = [{ id: 'goal', name: 'Urlaub', targetCents: 60000, monthlyContributionCents: 5000 }];
  d.envelopes.settings = { fundingAccountIds: ['acc'], overdraft: 'reject' };
  d.envelopes.buckets = [{ id: 'bucket', name: 'Hobby', categoryIds: ['food'] }];
  d.budget.months = [
    { month: '2026-01', limitCents: 100000, categoryLimits: [] },
    { month: '2026-02', limitCents: 50000, categoryLimits: [] },
    { month: '2026-03', limitCents: null, categoryLimits: [] }
  ];
  d.budget.areas = [
    { id: 'a-res', name: 'Rücklagen', kind: 'reserve', order: 0 },
    { id: 'a-fix', name: 'Fixkosten', kind: 'fixed', order: 1 },
    { id: 'a-var', name: 'Variabel', kind: 'variable' }
  ];
  d.budget.allocations = [
    { id: 'p1', month: '2026-01', areaId: 'a-fix', label: 'Miete', amountCents: 60000, priority: 'must', costType: 'fixed', categoryId: 'rent' },
    { id: 'p2', month: '2026-01', areaId: 'a-res', label: 'Urlaub sparen', amountCents: 10000, priority: null, goalId: 'goal' },
    { id: 'p3', month: '2026-01', areaId: 'a-var', label: 'Hobby', amountCents: 5000, bucketId: 'bucket' },
    { id: 'p4', month: '2026-01', areaId: 'a-fix', label: 'Abo', amountCents: 500, recurringId: 'rule', priority: 'should' },
    { id: 'p5', month: '2026-01', areaId: 'a-var', label: 'Sonstiges', amountCents: 0 }
  ];
  return d;
};
const bad = (edit, code, pathPart) => {
  const d = base();
  edit(d);
  const snapshot = structuredClone(d);
  assert.throws(() => normalizeDesktopData(d), e => {
    assert.ok(e instanceof ModelValidationError, String(e));
    assert.equal(e.code, code, e.message);
    if (pathPart) assert.ok(e.path.includes(pathPart), e.path);
    return true;
  });
  assert.deepEqual(d, snapshot, 'abgewiesene Eingabe bleibt unverändert');
};

test('Konstanten sind exportiert und eingefroren', () => {
  assert.deepEqual([...AREA_KINDS], ['reserve', 'fixed', 'recurring', 'variable', 'envelope', 'oneoff']);
  assert.deepEqual([...ALLOCATION_PRIORITIES], ['must', 'should', 'could']);
  assert.deepEqual([...ALLOCATION_COST_TYPES], ['fixed', 'variable', 'one_off']);
  assert.ok(Object.isFrozen(AREA_KINDS) && Object.isFrozen(ALLOCATION_PRIORITIES) && Object.isFrozen(ALLOCATION_COST_TYPES));
});

test('gültige Verteilung: tiefe Kopie, Eingabe unverändert, alle Referenzarten', () => {
  const d = base();
  const before = structuredClone(d);
  const n = normalizeDesktopData(d);
  assert.deepEqual(d, before);
  assert.deepEqual(n.budget.areas, before.budget.areas);
  assert.deepEqual(n.budget.allocations, before.budget.allocations);
  assert.notEqual(n.budget.areas, d.budget.areas);
  assert.notEqual(n.budget.allocations[0], d.budget.allocations[0]);
  n.budget.allocations[0].amountCents = 1;
  assert.equal(d.budget.allocations[0].amountCents, 60000);
  assert.deepEqual(normalizeDesktopData(normalizeDesktopData(d)), normalizeDesktopData(d), 'idempotent');
});

test('Σ-Grenze: genau gleich dem Limit gilt, ein Cent mehr wird abgewiesen', () => {
  const d = base();
  d.budget.allocations[4].amountCents = 24500; // 60000+10000+5000+500+24500 = 100000
  assert.equal(normalizeDesktopData(d).budget.allocations[4].amountCents, 24500);
  bad(x => { x.budget.allocations[4].amountCents = 24501; }, 'PLAN_OVERALLOCATION', 'allocations[4].amountCents');
  // Summen gelten je Monat getrennt
  const e = base();
  e.budget.allocations.push({ id: 'f1', month: '2026-02', areaId: 'a-fix', label: 'Februar', amountCents: 50000 });
  assert.ok(normalizeDesktopData(e));
  bad(x => x.budget.allocations.push({ id: 'f1', month: '2026-02', areaId: 'a-fix', label: 'Februar', amountCents: 50001 }), 'PLAN_OVERALLOCATION');
});

test('Limit 0 erlaubt nur Allokationen mit 0 Cent', () => {
  const d = base();
  d.budget.months[1].limitCents = 0;
  d.budget.allocations.push({ id: 'z', month: '2026-02', areaId: 'a-var', label: 'Nichts', amountCents: 0 });
  assert.ok(normalizeDesktopData(d));
  bad(x => { x.budget.months[1].limitCents = 0; x.budget.allocations.push({ id: 'z', month: '2026-02', areaId: 'a-var', label: 'Eins', amountCents: 1 }); }, 'PLAN_OVERALLOCATION');
});

test('Monat ohne Datensatz oder ohne Gesamtlimit nimmt keine Allokation an', () => {
  bad(x => x.budget.allocations.push({ id: 'n', month: '2026-03', areaId: 'a-var', label: 'Ohne Limit', amountCents: 0 }), 'REFERENCE', '.month');
  bad(x => x.budget.allocations.push({ id: 'n', month: '2027-05', areaId: 'a-var', label: 'Ohne Monat', amountCents: 0 }), 'REFERENCE', '.month');
});

test('Meldungen sind deutsch', () => {
  const d = base();
  d.budget.allocations[4].amountCents = 99999999;
  assert.throws(() => normalizeDesktopData(d), /übersteigt/);
  const e = base(); e.budget.areas[0].extra = 1;
  assert.throws(() => normalizeDesktopData(e), /unbekanntes Feld/);
});

test('Bereiche: Pflichtfelder, Typen, Eindeutigkeit, order', () => {
  bad(x => { x.budget.areas[0].id = ''; }, 'ID', 'areas[0].id');
  bad(x => { x.budget.areas[0].id = ' a '; }, 'ID');
  bad(x => { x.budget.areas[1].id = 'a-res'; }, 'DUPLICATE', 'areas[1].id');
  bad(x => { delete x.budget.areas[0].name; }, 'STRING', 'name');
  bad(x => { x.budget.areas[0].name = ' Rücklagen'; }, 'STRING');
  bad(x => { x.budget.areas[0].name = ''; }, 'STRING');
  bad(x => { x.budget.areas[0].name = 'x'.repeat(61); }, 'STRING');
  bad(x => { x.budget.areas[1].name = 'RÜCKLAGEN'; }, 'DUPLICATE', 'areas[1].name');
  bad(x => { x.budget.areas[0].kind = 'sonstiges'; }, 'ENUM', 'kind');
  bad(x => { delete x.budget.areas[0].kind; }, 'ENUM');
  bad(x => { x.budget.areas[0].order = -1; }, 'INTEGER', 'order');
  bad(x => { x.budget.areas[0].order = 1.5; }, 'INTEGER');
  bad(x => { x.budget.areas[0].order = Number.MAX_SAFE_INTEGER + 1; }, 'INTEGER');
  bad(x => { x.budget.areas[0].order = null; }, 'INTEGER');
  bad(x => { x.budget.areas[0].color = 'rot'; }, 'UNKNOWN_FIELD', 'color');
  bad(x => { x.budget.areas = {}; }, 'ARRAY');
  bad(x => { x.budget.areas[0] = []; }, 'OBJECT');
  const ok = base();
  ok.budget.areas.push({ id: 'a-x', name: 'x'.repeat(60), kind: 'oneoff', order: 0 });
  for (const kind of AREA_KINDS) ok.budget.areas.push({ id: `k-${kind}`, name: `Art ${kind}`, kind });
  assert.equal(normalizeDesktopData(ok).budget.areas.length, 3 + 1 + AREA_KINDS.length);
});

test('Allokationen: Pflichtfelder und Typen', () => {
  bad(x => { x.budget.allocations[0].id = ''; }, 'ID');
  bad(x => { x.budget.allocations[1].id = 'p1'; }, 'DUPLICATE', 'allocations[1].id');
  bad(x => { x.budget.allocations[0].month = '2026-13'; }, 'MONTH');
  bad(x => { x.budget.allocations[0].month = '2026-1'; }, 'MONTH');
  bad(x => { delete x.budget.allocations[0].month; }, 'MONTH');
  bad(x => { x.budget.allocations[0].areaId = 'fehlt'; }, 'REFERENCE', 'areaId');
  bad(x => { delete x.budget.allocations[0].areaId; }, 'ID');
  bad(x => { x.budget.allocations[0].label = ''; }, 'STRING', 'label');
  bad(x => { x.budget.allocations[0].label = ' Miete'; }, 'STRING');
  bad(x => { x.budget.allocations[0].label = 'x'.repeat(81); }, 'STRING');
  bad(x => { delete x.budget.allocations[0].label; }, 'STRING');
  bad(x => { x.budget.allocations[0].amountCents = -1; }, 'CENTS', 'amountCents');
  bad(x => { x.budget.allocations[0].amountCents = 10.5; }, 'CENTS');
  bad(x => { x.budget.allocations[0].amountCents = '100'; }, 'CENTS');
  bad(x => { x.budget.allocations[0].amountCents = Number.MAX_SAFE_INTEGER + 1; }, 'CENTS');
  bad(x => { delete x.budget.allocations[0].amountCents; }, 'CENTS');
  bad(x => { x.budget.allocations[0].priority = 'nice'; }, 'ENUM', 'priority');
  bad(x => { x.budget.allocations[0].costType = 'monthly'; }, 'ENUM', 'costType');
  bad(x => { x.budget.allocations[0].note = 'x'; }, 'UNKNOWN_FIELD', 'note');
  bad(x => { x.budget.allocations = [null]; }, 'OBJECT');
  const ok = base();
  ok.budget.months[0].limitCents = 1000000;
  const rows = [];
  for (const priority of [null, ...ALLOCATION_PRIORITIES])
    for (const costType of [null, ...ALLOCATION_COST_TYPES])
      rows.push({ id: `c-${rows.length}`, month: '2026-01', areaId: 'a-var', label: 'Kombi', amountCents: 1, priority, costType });
  ok.budget.allocations = rows;
  assert.equal(normalizeDesktopData(ok).budget.allocations.length, 16);
  assert.equal(normalizeDesktopData(ok).budget.allocations[0].priority, null, 'null bleibt null, nichts wird ergänzt');
});

test('Referenzen: höchstens eine, jede muss existieren', () => {
  bad(x => { x.budget.allocations[0].goalId = 'goal'; }, 'REFERENCE'); // category + goal
  bad(x => { x.budget.allocations[1].bucketId = 'bucket'; }, 'REFERENCE');
  bad(x => { x.budget.allocations[2].recurringId = 'rule'; }, 'REFERENCE');
  bad(x => { x.budget.allocations[0].categoryId = 'gibts-nicht'; }, 'REFERENCE', 'categoryId');
  bad(x => { x.budget.allocations[0].categoryId = 'pay'; }, 'REFERENCE', 'categoryId'); // Einnahme-Kategorie
  bad(x => { x.budget.allocations[0].categoryId = 'old'; }, 'REFERENCE', 'categoryId'); // archiviert
  bad(x => { x.budget.allocations[1].goalId = 'gibts-nicht'; }, 'REFERENCE', 'goalId');
  bad(x => { x.budget.allocations[2].bucketId = 'gibts-nicht'; }, 'REFERENCE', 'bucketId');
  bad(x => { x.budget.allocations[3].recurringId = 'gibts-nicht'; }, 'REFERENCE', 'recurringId');
  bad(x => { x.budget.allocations[1].goalId = ''; }, 'ID');
  bad(x => { x.budget.allocations[1].goalId = 7; }, 'ID');
  // null zählt nicht als gesetzte Referenz
  const ok = base();
  ok.budget.allocations[0].goalId = null; ok.budget.allocations[0].bucketId = null;
  assert.ok(normalizeDesktopData(ok));
  // Ober- und gemischte Kategorie sind zulässig (Ist enthält Unterkategorien)
  const parentAlloc = base();
  parentAlloc.budget.allocations[0].categoryId = 'parent';
  parentAlloc.budget.allocations[4].categoryId = 'food';
  assert.ok(normalizeDesktopData(parentAlloc));
});

test('categoryId je Monat nur einmal; in anderem Monat erneut erlaubt', () => {
  bad(x => { x.budget.allocations[4].categoryId = 'rent'; }, 'DUPLICATE', 'allocations[4].categoryId');
  const ok = base();
  ok.budget.allocations.push({ id: 'feb', month: '2026-02', areaId: 'a-fix', label: 'Miete Feb', amountCents: 100, categoryId: 'rent' });
  assert.ok(normalizeDesktopData(ok));
  // dieselbe bucketId/goalId/recurringId darf mehrfach vorkommen
  const multi = base();
  multi.budget.allocations[4] = { id: 'p5', month: '2026-01', areaId: 'a-res', label: 'Urlaub 2', amountCents: 1, goalId: 'goal' };
  assert.ok(normalizeDesktopData(multi));
});

test('Altdaten ohne Felder werden kanonisch als [] ergänzt; Eingabe bleibt unverändert', () => {
  const legacy = base();
  delete legacy.budget.areas; delete legacy.budget.allocations;
  const untouched = structuredClone(legacy);
  const n = normalizeDesktopData(legacy);
  assert.deepEqual(legacy, untouched);
  assert.equal('areas' in legacy.budget, false);
  assert.deepEqual(n.budget.areas, []);
  assert.deepEqual(n.budget.allocations, []);
  const noBudget = base(); delete noBudget.budget;
  assert.deepEqual(normalizeDesktopData(noBudget).budget.areas, []);
  const empty = createEmptyDesktopData();
  assert.deepEqual(empty.budget.areas, []);
  assert.deepEqual(empty.budget.allocations, []);
  assert.deepEqual(normalizeDesktopData(empty), empty);
  const onlyAreas = base(); delete onlyAreas.budget.allocations;
  assert.deepEqual(normalizeDesktopData(onlyAreas).budget.allocations, []);
  // Allokationen ohne Bereiche sind ungültig
  bad(x => { x.budget.areas = []; }, 'REFERENCE', 'areaId');
});

test('bestehende Kategorielimits bleiben unabhängig gültig; Allokationen verändern nichts anderes', () => {
  const d = base();
  d.budget.months[0].categoryLimits = [{ categoryId: 'rent', limitCents: 100000 }];
  d.budget.allocations = [{ id: 'q', month: '2026-01', areaId: 'a-var', label: 'Klein', amountCents: 1 }];
  const before = structuredClone(d);
  const n = normalizeDesktopData(d);
  assert.deepEqual(n.ledger, before.ledger);
  assert.deepEqual(n.envelopes, before.envelopes);
  assert.deepEqual(n.goals.map(g => g.id), ['goal']);
  assert.equal(n.ledger.transactions.length, 0);
  // Σ categoryLimits ≤ limit bleibt unabhängige Regel
  bad(x => { x.budget.months[0].categoryLimits = [{ categoryId: 'rent', limitCents: 100001 }]; }, 'PLAN_OVERALLOCATION', 'categoryLimits');
});

test('Cent-Überlauf der Allokationssumme wird abgewiesen', () => {
  const d = base();
  d.budget.months[0].limitCents = Number.MAX_SAFE_INTEGER;
  d.budget.allocations = [
    { id: 'o1', month: '2026-01', areaId: 'a-var', label: 'Groß', amountCents: Number.MAX_SAFE_INTEGER },
    { id: 'o2', month: '2026-01', areaId: 'a-var', label: 'Eins', amountCents: 1 }
  ];
  assert.throws(() => normalizeDesktopData(d), e => e instanceof ModelValidationError && ['CENTS_OVERFLOW', 'PLAN_OVERALLOCATION'].includes(e.code));
});
