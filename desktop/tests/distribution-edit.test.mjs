// Bearbeitungsfunktionen der Verteilungsmatrix (ausschließlich synthetische Daten).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STANDARD_AREAS, setAvailableAmount, addArea, updateArea, removeArea, createStandardAreas,
  addAllocation, updateAllocation, removeAllocation, applySuggestion, copyFromPreviousMonth,
} from '../core/distribution-edit.mjs';
import { suggestAllocations } from '../core/distribution.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const fixture = () => {
  const d = createEmptyDesktopData();
  d.ledger.accounts = [{ id: 'acc', name: 'Giro', startBalanceCents: 0 }];
  d.ledger.categories = [
    { id: 'rent', name: 'Miete', type: 'expense', parentId: null },
    { id: 'food', name: 'Essen', type: 'both', parentId: null },
    { id: 'fun', name: 'Freizeit', type: 'expense', parentId: null },
    { id: 'old', name: 'Alt', type: 'expense', parentId: null, archived: true },
    { id: 'pay', name: 'Lohn', type: 'income', parentId: null },
  ];
  d.ledger.recurring = [{ id: 'rule', type: 'expense', amountCents: 5000, accountId: 'acc', categoryId: 'rent', interval: 'monthly', startDate: '2026-01-01' }];
  d.goals = [{ id: 'goal', name: 'Urlaub', targetCents: 60000, monthlyContributionCents: 5000 }];
  d.envelopes.settings = { fundingAccountIds: ['acc'], overdraft: 'reject' };
  d.envelopes.buckets = [{ id: 'bucket', name: 'Hobby', categoryIds: ['fun'] }];
  d.budget.months = [
    { month: '2026-01', limitCents: 100000, categoryLimits: [] },
    { month: '2026-02', limitCents: 80000, categoryLimits: [] },
    { month: '2026-03', limitCents: null, categoryLimits: [] },
    { month: '2026-04', limitCents: 0, categoryLimits: [] },
    { month: '2026-05', limitCents: 30000, categoryLimits: [{ categoryId: 'food', limitCents: 20000 }] },
  ];
  d.budget.areas = [
    { id: 'a-res', name: 'Rücklagen', kind: 'reserve', order: 0 },
    { id: 'a-fix', name: 'Fixkosten', kind: 'fixed', order: 1 },
    { id: 'a-var', name: 'Variabel', kind: 'variable', order: 2 },
  ];
  d.budget.allocations = [
    { id: 'p1', month: '2026-01', areaId: 'a-fix', label: 'Miete', amountCents: 60000, priority: 'must', costType: 'fixed', categoryId: 'rent' },
    { id: 'p2', month: '2026-01', areaId: 'a-res', label: 'Urlaub sparen', amountCents: 10000, goalId: 'goal' },
    { id: 'p3', month: '2026-01', areaId: 'a-var', label: 'Hobby', amountCents: 5000, bucketId: 'bucket' },
    { id: 'p4', month: '2026-01', areaId: 'a-fix', label: 'Abo', amountCents: 500, recurringId: 'rule', priority: 'should' },
    { id: 'p5', month: '2026-01', areaId: 'a-var', label: 'Sonstiges', amountCents: 0 },
  ];
  return normalizeDesktopData(d);
};

const frozenFixture = () => {
  const d = fixture();
  const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
  return deepFreeze(d);
};

const okResult = (r) => { assert.equal(r.ok, true, JSON.stringify(r)); return r; };
const failResult = (r, pattern, code) => {
  assert.equal(r.ok, false, 'Fehler erwartet');
  assert.equal(typeof r.error, 'string');
  if (pattern) assert.match(r.error, pattern);
  if (code) assert.equal(r.code, code, r.error);
  assert.equal(r.data, undefined);
  return r;
};
const monthSum = (data, month) => data.budget.allocations.filter((a) => a.month === month).reduce((s, a) => s + a.amountCents, 0);
const roundtrip = (r) => { assert.deepEqual(normalizeDesktopData(r.data), r.data); return r; };

// ---------------------------------------------------------------- Allgemein

test('Ergebnisse sind gültig und laufen unverändert durch die Modellvalidierung', () => {
  const d = fixture();
  const steps = [
    setAvailableAmount(d, '2026-03', 10000),
    addArea(d, { name: 'Neu', kind: 'oneoff' }),
    updateArea(d, 'a-var', { name: 'Variable Kosten' }),
    createStandardAreas(d),
    addAllocation(d, { month: '2026-02', areaId: 'a-var', label: 'Essen', amountCents: 1000, categoryId: 'food' }),
    updateAllocation(d, 'p3', { amountCents: 100 }),
    removeAllocation(d, 'p5'),
    copyFromPreviousMonth(d, '2026-02'),
  ];
  for (const r of steps) roundtrip(okResult(r));
});

test('Eingabe bleibt bei Erfolg und Fehler unverändert (auch tief eingefrorene Daten)', () => {
  const d = frozenFixture();
  const before = structuredClone(d);
  const runs = [
    () => setAvailableAmount(d, '2026-03', 5000),
    () => setAvailableAmount(d, '2026-01', 1),
    () => addArea(d, { name: 'X', kind: 'fixed' }),
    () => addArea(d, { name: 'x', kind: 'nope' }),
    () => updateArea(d, 'a-res', { name: 'Neu' }),
    () => removeArea(d, 'a-fix'),
    () => removeArea(d, 'a-res'),
    () => createStandardAreas(d),
    () => addAllocation(d, { month: '2026-02', areaId: 'a-var', label: 'Y', amountCents: 5 }),
    () => addAllocation(d, { month: '2026-01', areaId: 'a-var', label: 'Y', amountCents: 999999 }),
    () => updateAllocation(d, 'p1', { amountCents: 1 }),
    () => removeAllocation(d, 'p1'),
    () => applySuggestion(d, '2026-02', { label: 'Z', amountCents: 10, areaKind: 'variable', refs: {} }),
    () => copyFromPreviousMonth(d, '2026-02'),
    () => copyFromPreviousMonth(d, '2026-03'),
  ];
  for (const run of runs) assert.doesNotThrow(run);
  assert.deepEqual(d, before);
});

test('Rückgabedaten teilen keine Referenzen mit der Eingabe', () => {
  const d = fixture();
  const r = okResult(addArea(d, { name: 'Neu', kind: 'oneoff' }));
  r.data.budget.areas[0].name = 'Mutiert';
  r.data.budget.months[0].limitCents = 1;
  assert.equal(d.budget.areas[0].name, 'Rücklagen');
  assert.equal(d.budget.months[0].limitCents, 100000);
});

test('ungültige Eingangsdaten werden als Fehler gemeldet, nicht als Ausnahme', () => {
  failResult(addArea(null, { name: 'A', kind: 'fixed' }), /Eingangsdaten ungültig/);
  const broken = fixture();
  broken.budget.allocations[0].amountCents = 1.5;
  failResult(removeAllocation(broken, 'p1'), /Eingangsdaten ungültig/);
  failResult(setAvailableAmount({}, '2026-01', 1), /Eingangsdaten ungültig/);
});

test('ältere Daten ohne areas/allocations werden ergänzt und bearbeitet', () => {
  const old = createEmptyDesktopData();
  delete old.budget.areas;
  delete old.budget.allocations;
  const r = okResult(createStandardAreas(old));
  assert.equal(r.data.budget.areas.length, 5);
  assert.deepEqual(r.data.budget.allocations, []);
});

// ---------------------------------------------------------------- setAvailableAmount

test('setAvailableAmount: bestehender Monat, neuer Monat, null', () => {
  const d = fixture();
  let r = okResult(setAvailableAmount(d, '2026-02', 90000));
  assert.equal(r.data.budget.months.find((m) => m.month === '2026-02').limitCents, 90000);
  assert.equal(r.month, '2026-02');
  assert.equal(r.limitCents, 90000);
  r = okResult(setAvailableAmount(d, '2026-09', 12345));
  assert.deepEqual(r.data.budget.months.find((m) => m.month === '2026-09'), { month: '2026-09', limitCents: 12345, categoryLimits: [] });
  assert.equal(r.data.budget.months.length, d.budget.months.length + 1);
  r = okResult(setAvailableAmount(d, '2026-02', null));
  assert.equal(r.data.budget.months.find((m) => m.month === '2026-02').limitCents, null);
});

test('setAvailableAmount: Grenzfälle exakt auf der Summe', () => {
  const d = fixture();
  const planned = monthSum(d, '2026-01');
  assert.equal(planned, 75500);
  okResult(setAvailableAmount(d, '2026-01', planned));
  failResult(setAvailableAmount(d, '2026-01', planned - 1), /kleiner als die bereits verplante Summe/, 'PLAN_OVERALLOCATION');
  okResult(setAvailableAmount(d, '2026-03', 0));
});

test('setAvailableAmount: null nur ohne Posten', () => {
  failResult(setAvailableAmount(fixture(), '2026-01', null), /nicht entfernt werden/, 'REFERENCE');
});

test('setAvailableAmount: nicht unter Σ Kategorielimits', () => {
  const d = fixture();
  okResult(setAvailableAmount(d, '2026-05', 20000));
  failResult(setAvailableAmount(d, '2026-05', 19999), /Kategorielimits/, 'PLAN_OVERALLOCATION');
  const r = okResult(setAvailableAmount(d, '2026-05', 25000));
  assert.deepEqual(r.data.budget.months.find((m) => m.month === '2026-05').categoryLimits, [{ categoryId: 'food', limitCents: 20000 }]);
});

test('setAvailableAmount: ungültige Eingaben', () => {
  const d = fixture();
  for (const bad of [-1, 1.5, '100', NaN, Infinity, undefined, Number.MAX_SAFE_INTEGER + 2]) {
    failResult(setAvailableAmount(d, '2026-01', bad), /Centbetrag/, 'CENTS');
  }
  for (const bad of ['2026-13', '2026-1', '26-01', '', null, undefined, 202601, '0000-01']) {
    failResult(setAvailableAmount(d, bad, 100), /Monat/, 'MONTH');
  }
  okResult(setAvailableAmount(d, '2026-01', Number.MAX_SAFE_INTEGER));
});

// ---------------------------------------------------------------- Bereiche

test('addArea: Erfolg mit generierter und mit eigener ID, Name wird getrimmt', () => {
  const d = fixture();
  let r = okResult(addArea(d, { name: '  Spielgeld  ', kind: 'envelope', order: 7 }));
  assert.match(r.area.id, UUID);
  assert.deepEqual({ ...r.area, id: 'x' }, { id: 'x', name: 'Spielgeld', kind: 'envelope', order: 7 });
  assert.equal(r.data.budget.areas.length, 4);
  r = okResult(addArea(d, { id: 'mein-id', name: 'Eigen', kind: 'recurring', order: null }));
  assert.deepEqual(r.area, { id: 'mein-id', name: 'Eigen', kind: 'recurring' });
});

test('addArea: Fehlerfälle', () => {
  const d = fixture();
  failResult(addArea(d, { name: 'rücklagen', kind: 'reserve' }), /doppelt/, 'DUPLICATE');
  failResult(addArea(d, { name: 'RÜCKLAGEN ', kind: 'fixed' }), /doppelt/, 'DUPLICATE');
  failResult(addArea(d, { name: '', kind: 'fixed' }), null, 'STRING');
  failResult(addArea(d, { name: '   ', kind: 'fixed' }), null, 'STRING');
  failResult(addArea(d, { name: 'x'.repeat(61), kind: 'fixed' }), null, 'STRING');
  okResult(addArea(d, { name: 'x'.repeat(60), kind: 'fixed' }));
  failResult(addArea(d, { name: 'A', kind: 'sonstiges' }), null, 'ENUM');
  failResult(addArea(d, { name: 'A', kind: 'fixed', order: -1 }), null, 'INTEGER');
  failResult(addArea(d, { name: 'A', kind: 'fixed', order: 1.5 }), null, 'INTEGER');
  failResult(addArea(d, { name: 'A', kind: 'fixed', farbe: 'rot' }), /Unbekanntes Feld/, 'UNKNOWN_FIELD');
  failResult(addArea(d, { id: 'a-fix', name: 'A', kind: 'fixed' }), /bereits vergeben/, 'DUPLICATE');
  failResult(addArea(d, { id: ' x', name: 'A', kind: 'fixed' }), null, 'ID');
  failResult(addArea(d, null), /Objekt/, 'OBJECT');
  failResult(addArea(d, [1]), /Objekt/, 'OBJECT');
});

test('updateArea: name, kind, order; order null entfernt', () => {
  const d = fixture();
  let r = okResult(updateArea(d, 'a-fix', { name: ' Dauerkosten ', kind: 'recurring' }));
  assert.deepEqual(r.area, { id: 'a-fix', name: 'Dauerkosten', kind: 'recurring', order: 1 });
  r = okResult(updateArea(d, 'a-fix', { order: null }));
  assert.equal('order' in r.area, false);
  r = okResult(updateArea(d, 'a-fix', { name: 'FIXKOSTEN' }));
  assert.equal(r.area.name, 'FIXKOSTEN', 'eigener Name bleibt änderbar (Groß-/Kleinschreibung)');
  okResult(updateArea(d, 'a-fix', {}));
  assert.equal(r.data.budget.allocations.length, d.budget.allocations.length, 'Posten bleiben erhalten');
});

test('updateArea: Fehlerfälle', () => {
  const d = fixture();
  failResult(updateArea(d, 'gibt-es-nicht', { name: 'A' }), /existiert nicht/, 'REFERENCE');
  failResult(updateArea(d, 'a-fix', { name: 'Rücklagen' }), /doppelt/, 'DUPLICATE');
  failResult(updateArea(d, 'a-fix', { name: '' }), null, 'STRING');
  failResult(updateArea(d, 'a-fix', { kind: 'x' }), null, 'ENUM');
  failResult(updateArea(d, 'a-fix', { order: -3 }), null, 'INTEGER');
  failResult(updateArea(d, 'a-fix', { id: 'neu' }), /Unbekanntes Feld/, 'UNKNOWN_FIELD');
  failResult(updateArea(d, 'a-fix', 'name'), /Objekt/, 'OBJECT');
});

test('removeArea: nur ohne Posten', () => {
  const d = fixture();
  failResult(removeArea(d, 'a-fix'), /2 Posten hängen noch daran/, 'AREA_IN_USE');
  failResult(removeArea(d, 'a-res'), /1 Posten hängt noch daran/, 'AREA_IN_USE');
  failResult(removeArea(d, 'nope'), /existiert nicht/, 'REFERENCE');
  const added = okResult(addArea(d, { name: 'Leer', kind: 'oneoff' }));
  const r = okResult(removeArea(added.data, added.area.id));
  assert.equal(r.removedId, added.area.id);
  assert.deepEqual(r.data.budget.areas, d.budget.areas);
  // Nach dem Entfernen des letzten Postens ist auch der Bereich löschbar.
  const emptied = okResult(removeAllocation(d, 'p2'));
  okResult(removeArea(emptied.data, 'a-res'));
});

test('createStandardAreas: legt fünf Bereiche an und ist idempotent', () => {
  const empty = createEmptyDesktopData();
  const r = okResult(createStandardAreas(empty));
  assert.equal(r.added.length, 5);
  assert.deepEqual(r.data.budget.areas.map((a) => [a.name, a.kind, a.order]), [
    ['Rücklagen', 'reserve', 0], ['Dauerausgaben', 'fixed', 1], ['Wiederkehrende', 'recurring', 2],
    ['Variable/Umschläge', 'variable', 3], ['Einmalig', 'oneoff', 4],
  ]);
  assert.deepEqual(STANDARD_AREAS.map((a) => a.kind), ['reserve', 'fixed', 'recurring', 'variable', 'oneoff']);
  assert.ok(Object.isFrozen(STANDARD_AREAS));
  for (const a of r.data.budget.areas) assert.match(a.id, UUID);
  assert.equal(new Set(r.data.budget.areas.map((a) => a.id)).size, 5);
  const again = okResult(createStandardAreas(r.data));
  assert.deepEqual(again.added, []);
  assert.deepEqual(again.data, r.data);
});

test('createStandardAreas: ergänzt nur fehlende Bereiche, achtet auf Art und Name', () => {
  const d = fixture(); // Rücklagen (reserve), Fixkosten (fixed), Variabel (variable)
  const r = okResult(createStandardAreas(d));
  assert.deepEqual(r.added.map((a) => a.kind), ['recurring', 'oneoff']);
  assert.deepEqual(r.added.map((a) => a.order), [3, 4]);
  assert.equal(r.data.budget.areas.length, 5);
  // Umbenannter Rücklagenbereich: gleiche Art -> nicht doppelt anlegen.
  const renamed = okResult(updateArea(d, 'a-res', { name: 'Sparen' }));
  assert.equal(okResult(createStandardAreas(renamed.data)).data.budget.areas.some((a) => a.name === 'Rücklagen'), false);
  // Gleicher Name mit anderer Art blockiert den Standardnamen, ohne Fehler.
  const clash = okResult(addArea(createEmptyDesktopData(), { name: 'einmalig', kind: 'variable' }));
  const withStd = okResult(createStandardAreas(clash.data));
  assert.equal(withStd.data.budget.areas.filter((a) => a.name.toLowerCase() === 'einmalig').length, 1);
});

test('createStandardAreas: ohne order bei bestehenden Bereichen ohne order', () => {
  const d = okResult(addArea(createEmptyDesktopData(), { name: 'Eigen', kind: 'reserve' })).data;
  const r = okResult(createStandardAreas(d));
  assert.equal(r.added.length, 4);
  assert.ok(r.added.every((a) => !('order' in a)));
});

// ---------------------------------------------------------------- Posten

test('addAllocation: Erfolg, Bezüge, getrimmtes Label, Σ genau am Limit', () => {
  const d = fixture();
  let r = okResult(addAllocation(d, { month: '2026-02', areaId: 'a-var', label: '  Essen  ', amountCents: 2500, priority: 'could', costType: 'variable', categoryId: 'food' }));
  assert.match(r.allocation.id, UUID);
  assert.deepEqual({ ...r.allocation, id: 'x' }, { id: 'x', month: '2026-02', areaId: 'a-var', label: 'Essen', amountCents: 2500, priority: 'could', costType: 'variable', categoryId: 'food' });
  r = okResult(addAllocation(d, { month: '2026-02', areaId: 'a-var', label: 'Alles', amountCents: 80000 }));
  assert.equal(monthSum(r.data, '2026-02'), 80000);
  failResult(addAllocation(r.data, { month: '2026-02', areaId: 'a-var', label: 'Ein Cent', amountCents: 1 }), /Überplant/, 'PLAN_OVERALLOCATION');
  // Betrag 0 ist erlaubt, auch bei vollem Limit.
  okResult(addAllocation(r.data, { month: '2026-02', areaId: 'a-var', label: 'Null', amountCents: 0 }));
  for (const [key, id] of [['bucketId', 'bucket'], ['goalId', 'goal'], ['recurringId', 'rule']]) {
    const x = okResult(addAllocation(d, { month: '2026-02', areaId: 'a-res', label: key, amountCents: 1, [key]: id }));
    assert.equal(x.allocation[key], id);
  }
});

test('addAllocation: null-Felder werden nicht gespeichert, eigene ID wird übernommen', () => {
  const r = okResult(addAllocation(fixture(), { id: 'neu', month: '2026-02', areaId: 'a-var', label: 'X', amountCents: 1, priority: null, costType: null, categoryId: null, goalId: null }));
  assert.deepEqual(r.allocation, { id: 'neu', month: '2026-02', areaId: 'a-var', label: 'X', amountCents: 1 });
});

test('addAllocation: Limit-Überschreitung mit klarer Meldung (exakt 1 Cent drüber)', () => {
  const d = fixture();
  const free = 100000 - monthSum(d, '2026-01'); // 24500
  okResult(addAllocation(d, { month: '2026-01', areaId: 'a-var', label: 'Rest', amountCents: free }));
  const r = failResult(addAllocation(d, { month: '2026-01', areaId: 'a-var', label: 'Zu viel', amountCents: free + 1 }), /Überplant/, 'PLAN_OVERALLOCATION');
  assert.match(r.error, /1\.000,01 €|1\.000,00 €/);
  assert.match(r.error, /0,01 € zu viel/);
});

test('addAllocation: Monat ohne Limit oder ohne Datensatz', () => {
  const d = fixture();
  failResult(addAllocation(d, { month: '2026-03', areaId: 'a-var', label: 'X', amountCents: 1 }), /kein Betrag „zur Verfügung“/, 'REFERENCE');
  failResult(addAllocation(d, { month: '2027-01', areaId: 'a-var', label: 'X', amountCents: 1 }), /kein Betrag „zur Verfügung“/, 'REFERENCE');
  failResult(addAllocation(d, { month: '2026-04', areaId: 'a-var', label: 'X', amountCents: 1 }), /Überplant/, 'PLAN_OVERALLOCATION');
  okResult(addAllocation(d, { month: '2026-04', areaId: 'a-var', label: 'X', amountCents: 0 }));
});

test('addAllocation: Kategorie je Monat nur einmal, in anderem Monat erlaubt', () => {
  const d = fixture();
  failResult(addAllocation(d, { month: '2026-01', areaId: 'a-var', label: 'Zweite Miete', amountCents: 1, categoryId: 'rent' }), /schon im Posten „Miete“/, 'DUPLICATE');
  okResult(addAllocation(d, { month: '2026-02', areaId: 'a-var', label: 'Miete', amountCents: 1, categoryId: 'rent' }));
  // bucket/goal/recurring dürfen mehrfach vorkommen
  const r = okResult(addAllocation(d, { month: '2026-01', areaId: 'a-var', label: 'Hobby 2', amountCents: 1, bucketId: 'bucket' }));
  okResult(addAllocation(r.data, { month: '2026-01', areaId: 'a-var', label: 'Ziel 2', amountCents: 1, goalId: 'goal' }));
});

test('addAllocation: höchstens ein Bezug', () => {
  const d = fixture();
  failResult(addAllocation(d, { month: '2026-02', areaId: 'a-var', label: 'X', amountCents: 1, categoryId: 'food', goalId: 'goal' }), /höchstens eine Referenz/, 'REFERENCE');
  failResult(addAllocation(d, { month: '2026-02', areaId: 'a-var', label: 'X', amountCents: 1, bucketId: 'bucket', recurringId: 'rule' }), null, 'REFERENCE');
});

test('addAllocation: Referenzen müssen existieren und passen', () => {
  const d = fixture();
  const base = { month: '2026-02', areaId: 'a-var', label: 'X', amountCents: 1 };
  failResult(addAllocation(d, { ...base, categoryId: 'nope' }), /Ausgabe-Kategorie/, 'REFERENCE');
  failResult(addAllocation(d, { ...base, categoryId: 'old' }), /Ausgabe-Kategorie/, 'REFERENCE'); // archiviert
  failResult(addAllocation(d, { ...base, categoryId: 'pay' }), /Ausgabe-Kategorie/, 'REFERENCE'); // Einnahme
  failResult(addAllocation(d, { ...base, bucketId: 'nope' }), /Umschlag/, 'REFERENCE');
  failResult(addAllocation(d, { ...base, goalId: 'nope' }), /Ziel/, 'REFERENCE');
  failResult(addAllocation(d, { ...base, recurringId: 'nope' }), /Wiederkehrende/, 'REFERENCE');
  failResult(addAllocation(d, { ...base, areaId: 'nope' }), /Bereich existiert nicht/, 'REFERENCE');
});

test('addAllocation: ungültige Felder', () => {
  const d = fixture();
  const base = { month: '2026-02', areaId: 'a-var', label: 'X', amountCents: 1 };
  for (const bad of [-1, 1.5, '5', null, undefined, NaN]) failResult(addAllocation(d, { ...base, amountCents: bad }), /Centbetrag/, 'CENTS');
  for (const bad of ['2026-2', '2026-00', null, undefined]) failResult(addAllocation(d, { ...base, month: bad }), /Monat/, 'MONTH');
  failResult(addAllocation(d, { ...base, label: '' }), null, 'STRING');
  failResult(addAllocation(d, { ...base, label: '  ' }), null, 'STRING');
  failResult(addAllocation(d, { ...base, label: 'x'.repeat(81) }), null, 'STRING');
  okResult(addAllocation(d, { ...base, label: 'x'.repeat(80) }));
  failResult(addAllocation(d, { ...base, label: 5 }), null, 'STRING');
  failResult(addAllocation(d, { ...base, priority: 'wichtig' }), null, 'ENUM');
  failResult(addAllocation(d, { ...base, costType: 'laufend' }), null, 'ENUM');
  failResult(addAllocation(d, { ...base, farbe: 'x' }), /Unbekanntes Feld/, 'UNKNOWN_FIELD');
  failResult(addAllocation(d, { ...base, id: 'p1' }), /bereits vergeben/, 'DUPLICATE');
  failResult(addAllocation(d, undefined), /Objekt/, 'OBJECT');
});

test('addAllocation: Priorität wird nie stillschweigend gesetzt, keine Buchungen entstehen', () => {
  const d = fixture();
  const r = okResult(addAllocation(d, { month: '2026-02', areaId: 'a-var', label: 'X', amountCents: 100 }));
  assert.equal('priority' in r.allocation, false);
  assert.equal('costType' in r.allocation, false);
  assert.deepEqual(r.data.ledger, d.ledger);
  assert.deepEqual(r.data.envelopes, d.envelopes);
  assert.deepEqual(r.data.goals, d.goals);
  assert.deepEqual(r.data.budget.months, d.budget.months);
  assert.deepEqual(r.data.plans, d.plans);
});

test('addAllocation: Cent-Überlauf wird abgewiesen', () => {
  let d = okResult(setAvailableAmount(fixture(), '2026-02', Number.MAX_SAFE_INTEGER)).data;
  d = okResult(addAllocation(d, { month: '2026-02', areaId: 'a-var', label: 'Groß', amountCents: Number.MAX_SAFE_INTEGER })).data;
  const r = addAllocation(d, { month: '2026-02', areaId: 'a-var', label: 'Mehr', amountCents: 1 });
  assert.equal(r.ok, false);
});

test('updateAllocation: Felder ändern, null entfernt, Bezug wechseln nur explizit', () => {
  const d = fixture();
  let r = okResult(updateAllocation(d, 'p1', { amountCents: 40000, label: ' Kaltmiete ', priority: null, costType: 'variable' }));
  assert.deepEqual(r.allocation, { id: 'p1', month: '2026-01', areaId: 'a-fix', label: 'Kaltmiete', amountCents: 40000, costType: 'variable', categoryId: 'rent' });
  failResult(updateAllocation(d, 'p1', { goalId: 'goal' }), /höchstens einen Bezug/, 'REFERENCE');
  r = okResult(updateAllocation(d, 'p1', { goalId: 'goal', categoryId: null }));
  assert.equal(r.allocation.goalId, 'goal');
  assert.equal('categoryId' in r.allocation, false);
  r = okResult(updateAllocation(d, 'p2', { areaId: 'a-var', month: '2026-02' }));
  assert.equal(r.allocation.month, '2026-02');
  okResult(updateAllocation(d, 'p1', {}));
});

test('updateAllocation: Limitgrenzen (Erhöhen, Verschieben in anderen Monat)', () => {
  const d = fixture();
  const free = 100000 - monthSum(d, '2026-01');
  okResult(updateAllocation(d, 'p5', { amountCents: free }));
  failResult(updateAllocation(d, 'p5', { amountCents: free + 1 }), /Überplant/, 'PLAN_OVERALLOCATION');
  // Verschieben von p1 (60000) nach 2026-02 (Limit 80000) geht; mit Vorbelegung nicht.
  okResult(updateAllocation(d, 'p1', { month: '2026-02' }));
  const filled = okResult(addAllocation(d, { month: '2026-02', areaId: 'a-var', label: 'Füller', amountCents: 30000 })).data;
  failResult(updateAllocation(filled, 'p1', { month: '2026-02' }), /Überplant/, 'PLAN_OVERALLOCATION');
  failResult(updateAllocation(d, 'p1', { month: '2026-03' }), /kein Betrag „zur Verfügung“/, 'REFERENCE');
});

test('updateAllocation: Kategorie-Duplikat und weitere Fehlerfälle', () => {
  const d = fixture();
  const withFood = okResult(addAllocation(d, { month: '2026-01', areaId: 'a-var', label: 'Essen', amountCents: 100, categoryId: 'food' })).data;
  failResult(updateAllocation(withFood, 'p1', { categoryId: 'food' }), /schon im Posten/, 'DUPLICATE');
  const sameCat = okResult(updateAllocation(withFood, 'p1', { categoryId: 'rent' }));
  assert.equal(sameCat.allocation.categoryId, 'rent');
  failResult(updateAllocation(d, 'nope', { amountCents: 1 }), /existiert nicht/, 'REFERENCE');
  failResult(updateAllocation(d, 'p1', { id: 'neu' }), /Unbekanntes Feld/, 'UNKNOWN_FIELD');
  failResult(updateAllocation(d, 'p1', { amountCents: 1.2 }), /Centbetrag/, 'CENTS');
  failResult(updateAllocation(d, 'p1', { amountCents: -5 }), /Centbetrag/, 'CENTS');
  failResult(updateAllocation(d, 'p1', { areaId: 'nope' }), /Bereich/, 'REFERENCE');
  failResult(updateAllocation(d, 'p1', { month: 'x' }), /Monat/, 'MONTH');
  failResult(updateAllocation(d, 'p1', { label: '' }), null, 'STRING');
  failResult(updateAllocation(d, 'p1', { priority: 'x' }), null, 'ENUM');
  failResult(updateAllocation(d, 'p1', null), /Objekt/, 'OBJECT');
  failResult(updateAllocation(d, 'p1', { bucketId: 'nope', categoryId: null }), /Umschlag/, 'REFERENCE');
});

test('removeAllocation', () => {
  const d = fixture();
  const r = okResult(removeAllocation(d, 'p3'));
  assert.equal(r.removedId, 'p3');
  assert.equal(r.data.budget.allocations.length, d.budget.allocations.length - 1);
  assert.equal(r.data.budget.allocations.some((a) => a.id === 'p3'), false);
  failResult(removeAllocation(r.data, 'p3'), /existiert nicht/, 'REFERENCE');
  failResult(removeAllocation(d, 'nope'), /existiert nicht/, 'REFERENCE');
  // Letzten Posten entfernen erlaubt das Entfernen des Limits.
  let x = d;
  for (const a of d.budget.allocations) x = okResult(removeAllocation(x, a.id)).data;
  okResult(setAvailableAmount(x, '2026-01', null));
});

// ---------------------------------------------------------------- applySuggestion

test('applySuggestion: Vorschläge aus suggestAllocations werden übernommen', () => {
  const d = fixture();
  d.budget.allocations = [];
  d.budget.months = d.budget.months.map((m) => (m.month === '2026-02' ? { ...m, limitCents: 500000 } : m));
  d.ledger.transactions = [{ id: 't1', type: 'expense', date: '2026-01-10', amountCents: 9000, accountId: 'acc', categoryId: 'food' }];
  const start = normalizeDesktopData(d);
  const suggestions = suggestAllocations(start, '2026-02');
  assert.ok(suggestions.length >= 3, JSON.stringify(suggestions));
  let current = okResult(createStandardAreas(start)).data;
  const applied = [];
  for (const s of suggestions) {
    const r = okResult(applySuggestion(current, '2026-02', s));
    current = r.data;
    applied.push(r.allocation);
    assert.equal(r.allocation.label, s.label);
    assert.equal(r.allocation.amountCents, s.amountCents);
    assert.equal(r.allocation.month, '2026-02');
    assert.equal('priority' in r.allocation, false);
    for (const [k, v] of Object.entries(s.refs)) assert.equal(r.allocation[k], v);
    const area = current.budget.areas.find((a) => a.id === r.allocation.areaId);
    assert.equal(area.kind, s.areaKind);
  }
  roundtrip({ data: current });
  assert.equal(monthSum(current, '2026-02'), suggestions.reduce((s, x) => s + x.amountCents, 0));
  // Nach der Übernahme gibt es keine bereits belegten Vorschläge mehr.
  assert.deepEqual(suggestAllocations(current, '2026-02'), []);
});

test('applySuggestion: Bereichswahl nach Art und Reihenfolge, areaId hat Vorrang', () => {
  const d = okResult(addArea(fixture(), { name: 'Variabel 2', kind: 'variable', order: 0 })).data;
  const sug = { label: 'Test', amountCents: 100, areaKind: 'variable', refs: {} };
  const r = okResult(applySuggestion(d, '2026-02', sug));
  assert.equal(r.data.budget.areas.find((a) => a.id === r.allocation.areaId).name, 'Variabel 2');
  const explicit = okResult(applySuggestion(d, '2026-02', { ...sug, areaId: 'a-var' }));
  assert.equal(explicit.allocation.areaId, 'a-var');
  failResult(applySuggestion(d, '2026-02', { ...sug, areaId: 'nope' }), /Bereich existiert nicht/, 'REFERENCE');
});

test('applySuggestion: Fehlerfälle', () => {
  const d = fixture();
  const sug = { label: 'Test', amountCents: 100, areaKind: 'variable', refs: {} };
  failResult(applySuggestion(d, '2026-02', { ...sug, areaKind: 'envelope' }), /keinen Bereich der Art „envelope“/, 'REFERENCE');
  failResult(applySuggestion(d, '2026-02', { ...sug, areaKind: undefined }), /keinen Bereich/, 'REFERENCE');
  failResult(applySuggestion(d, '2026-03', sug), /kein Betrag „zur Verfügung“/, 'REFERENCE');
  failResult(applySuggestion(d, '2026-02', { ...sug, amountCents: 80001 }), /Überplant/, 'PLAN_OVERALLOCATION');
  okResult(applySuggestion(d, '2026-02', { ...sug, amountCents: 80000 }));
  failResult(applySuggestion(d, '2026-02', { ...sug, amountCents: 1.5 }), /Centbetrag/, 'CENTS');
  failResult(applySuggestion(d, '2026-02', { ...sug, amountCents: -1 }), /Centbetrag/, 'CENTS');
  failResult(applySuggestion(d, '2026-02', { ...sug, label: '' }), null, 'STRING');
  failResult(applySuggestion(d, 'kaputt', sug), /Monat/, 'MONTH');
  failResult(applySuggestion(d, '2026-02', null), /Objekt/, 'OBJECT');
  failResult(applySuggestion(d, '2026-02', { ...sug, refs: { foo: 'bar' } }), /Unbekanntes Feld/, 'UNKNOWN_FIELD');
  failResult(applySuggestion(d, '2026-02', { ...sug, refs: { categoryId: 'food', goalId: 'goal' } }), /höchstens eine Referenz/, 'REFERENCE');
  failResult(applySuggestion(d, '2026-02', { ...sug, refs: { goalId: 'nope' } }), /Ziel/, 'REFERENCE');
  // Kategorie ist schon belegt (2026-01: rent)
  failResult(applySuggestion(d, '2026-01', { ...sug, areaKind: 'fixed', amountCents: 1, refs: { categoryId: 'rent' } }), /schon im Posten/, 'DUPLICATE');
});

// ---------------------------------------------------------------- copyFromPreviousMonth

test('copyFromPreviousMonth: kopiert alle Posten mit neuen IDs', () => {
  const d = okResult(setAvailableAmount(fixture(), '2026-02', 100000)).data;
  const r = okResult(copyFromPreviousMonth(d, '2026-02'));
  assert.equal(r.copied, 5);
  assert.equal(r.skipped, 0);
  assert.deepEqual(r.droppedRefs, []);
  const copies = r.data.budget.allocations.filter((a) => a.month === '2026-02');
  assert.equal(copies.length, 5);
  const originals = d.budget.allocations.filter((a) => a.month === '2026-01');
  copies.forEach((c, i) => {
    const o = originals[i];
    assert.notEqual(c.id, o.id);
    assert.match(c.id, UUID);
    assert.deepEqual({ ...c, id: o.id, month: o.month }, o);
  });
  assert.equal(monthSum(r.data, '2026-02'), 75500);
  assert.equal(r.data.budget.allocations.filter((a) => a.month === '2026-01').length, 5, 'Vormonat unverändert');
});

test('copyFromPreviousMonth: Jahreswechsel', () => {
  let d = okResult(setAvailableAmount(fixture(), '2025-12', 1000)).data;
  d = okResult(addAllocation(d, { month: '2025-12', areaId: 'a-var', label: 'Dez', amountCents: 500 })).data;
  d = okResult(setAvailableAmount(d, '2026-01', 100000)).data;
  const r = okResult(copyFromPreviousMonth(d, '2026-01'));
  assert.ok(r.data.budget.allocations.some((a) => a.month === '2026-01' && a.label === 'Dez'));
  failResult(copyFromPreviousMonth(d, '0001-01'), /Monat/, 'MONTH');
});

test('copyFromPreviousMonth: schon belegte Kategorie wird ohne Bezug kopiert', () => {
  let d = okResult(addAllocation(fixture(), { month: '2026-02', areaId: 'a-var', label: 'Wohnen extra', amountCents: 100, categoryId: 'rent' })).data;
  const r = okResult(copyFromPreviousMonth(d, '2026-02'));
  assert.equal(r.copied, 5);
  assert.deepEqual(r.droppedRefs, [{ label: 'Miete', key: 'categoryId', reason: 'Kategorie in diesem Monat schon belegt' }]);
  const miete = r.data.budget.allocations.find((a) => a.month === '2026-02' && a.label === 'Miete');
  assert.equal('categoryId' in miete, false);
  assert.equal(miete.amountCents, 60000);
  assert.equal(miete.priority, 'must');
  assert.equal(r.data.budget.allocations.filter((a) => a.month === '2026-02' && a.categoryId === 'rent').length, 1);
});

test('copyFromPreviousMonth: Limit nicht gesetzt oder 0 -> klare Fehlermeldung', () => {
  const d = fixture();
  failResult(copyFromPreviousMonth(d, '2026-03'), /Vormonat 2026-02 gibt es keine Posten/, 'EMPTY');
  const noLimit = okResult(setAvailableAmount(d, '2026-02', null)).data;
  failResult(copyFromPreviousMonth(noLimit, '2026-02'), /kein Betrag „zur Verfügung“ gesetzt/, 'REFERENCE');
  const missingRecord = fixture();
  missingRecord.budget.months = missingRecord.budget.months.filter((m) => m.month !== '2026-02');
  failResult(copyFromPreviousMonth(missingRecord, '2026-02'), /kein Betrag „zur Verfügung“ gesetzt/, 'REFERENCE');
  const zero = okResult(setAvailableAmount(d, '2026-02', 0)).data;
  failResult(copyFromPreviousMonth(zero, '2026-02'), /0 €/, 'CENTS');
});

test('copyFromPreviousMonth: überschrittenes Limit -> Fehler, nichts wird kopiert', () => {
  const d = fixture(); // 2026-02: 80000, Vormonat Σ 75500
  const tight = okResult(setAvailableAmount(d, '2026-02', 75499)).data;
  const r = failResult(copyFromPreviousMonth(tight, '2026-02'), /Überplant/, 'PLAN_OVERALLOCATION');
  assert.match(r.error, /0,01 € zu viel/);
  assert.equal(tight.budget.allocations.filter((a) => a.month === '2026-02').length, 0);
  okResult(copyFromPreviousMonth(okResult(setAvailableAmount(d, '2026-02', 75500)).data, '2026-02'));
});

test('copyFromPreviousMonth: ohne Posten im Vormonat -> Fehler', () => {
  failResult(copyFromPreviousMonth(fixture(), '2026-04'), /Vormonat 2026-03 gibt es keine Posten/, 'EMPTY');
  failResult(copyFromPreviousMonth(fixture(), '2030-01'), /keine Posten/, 'EMPTY');
  failResult(copyFromPreviousMonth(fixture(), 'x'), /Monat/, 'MONTH');
});

test('copyFromPreviousMonth: zweites Kopieren erzeugt keine Doppelposten', () => {
  const d = okResult(setAvailableAmount(fixture(), '2026-02', 100000)).data;
  const first = okResult(copyFromPreviousMonth(d, '2026-02'));
  const second = okResult(copyFromPreviousMonth(first.data, '2026-02'));
  assert.equal(second.copied, 0);
  assert.equal(second.skipped, 5);
  assert.deepEqual(second.data, first.data);
  // Teilweise vorhandene Posten: nur die fehlenden kommen hinzu.
  const partial = okResult(addAllocation(d, { month: '2026-02', areaId: 'a-var', label: 'HOBBY', amountCents: 7 })).data;
  const r = okResult(copyFromPreviousMonth(partial, '2026-02'));
  assert.equal(r.copied, 4);
  assert.equal(r.skipped, 1);
});

test('copyFromPreviousMonth: erzeugt keine Buchungen oder sonstige Änderungen', () => {
  const d = okResult(setAvailableAmount(fixture(), '2026-02', 100000)).data;
  const r = okResult(copyFromPreviousMonth(d, '2026-02'));
  assert.deepEqual(r.data.ledger, d.ledger);
  assert.deepEqual(r.data.goals, d.goals);
  assert.deepEqual(r.data.envelopes, d.envelopes);
  assert.deepEqual(r.data.plans, d.plans);
  assert.deepEqual(r.data.budget.areas, d.budget.areas);
  assert.deepEqual(r.data.budget.months, d.budget.months);
});
