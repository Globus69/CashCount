import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUDGET_DESKTOP_VERSION, ModelValidationError, createEmptyDesktopData,
  normalizeDesktopData, validateDesktopData, validateLedger,
  assertSafeCents, addCents, isCalendarDay, isCalendarMonth, monthOfDay,
  AREA_KINDS, ALLOCATION_PRIORITIES, ALLOCATION_COST_TYPES
} from '../core/model.mjs';

const fixture = () => {
  const d = createEmptyDesktopData();
  d.ledger.settings = { defaultAccountId: 'cash' };
  d.ledger.accounts = [
    { id: 'cash', name: 'Synthetisch Bar', startBalanceCents: -100, order: 0 },
    { id: 'bank', name: 'Synthetisch Bank', startBalanceCents: 5000, order: 1 }
  ];
  d.ledger.categories = [
    { id: 'parent', name: 'Ausgaben', type: 'expense', parentId: null },
    { id: 'food', name: 'Essen', type: 'expense', parentId: 'parent' },
    { id: 'pay', name: 'Einnahmen', type: 'income', parentId: null }
  ];
  d.ledger.recurring = [{ id: 'rule', type: 'expense', amountCents: 200, accountId: 'cash', categoryId: 'food', interval: 'monthly', anchorDay: 29, startDate: '2024-02-29', endDate: null }];
  d.ledger.transactions = [
    { id: 'out', type: 'expense', date: '2024-02-29', amountCents: 1000, accountId: 'cash', categoryId: 'food', recurringId: 'rule', importedId: 'unchanged' },
    { id: 'in', type: 'income', date: '2024-03-01', amountCents: 400, accountId: 'bank', categoryId: 'pay' }
  ];
  d.ledger.transfers = [{ id: 'move', date: '2024-03-02', amountCents: 50, fromAccountId: 'cash', toAccountId: 'bank' }];
  d.budget.templates = [{ id: 'tmpl', name: 'Vorschlag', limitCents: 3000, categoryLimits: [{ categoryId: 'food', limitCents: 1500 }] }];
  d.budget.months = [{ month: '2024-02', limitCents: 3000, categoryLimits: [{ categoryId: 'food', limitCents: 1500 }], templateId: 'tmpl' }];
  d.budget.carryovers = [{ month: '2024-03', mode: 'signed' }];
  d.goals = [{ id: 'goal', name: 'Versicherung', targetCents: 12000, monthlyContributionCents: 1000, dueDate: '2024-12-31', categoryId: 'food' }];
  d.plans.events = [{ id: 'event', date: '2024-03-02', type: 'transfer', amountCents: 50, fromAccountId: 'cash', toAccountId: 'bank', goalId: 'goal' }];
  d.plans.links = [{ id: 'link', eventId: 'event', transferId: 'move' }];
  d.envelopes.settings = { fundingAccountIds: ['cash','bank'], overdraft: 'reject' };
  d.envelopes.buckets = [{ id: 'bucket', name: 'Essen', categoryIds: ['food'] }];
  d.envelopes.allocations = [{ id: 'alloc', month: '2024-02', bucketId: 'bucket', amountCents: 100 }];
  d.refunds = [{ id: 'refund', expenseTransactionId: 'out', refundTransactionId: 'in', amountCents: 400 }];
  return d;
};
const bad = (edit, code) => {
  const d = fixture();
  const before = structuredClone(d);
  edit(d);
  const snapshot = structuredClone(d);
  assert.throws(() => normalizeDesktopData(d), e => e instanceof ModelValidationError && e.code === code);
  assert.deepEqual(d, snapshot, 'failed validation must not mutate input');
  assert.notDeepEqual(d, before);
};

test('exports and empty desktop root', () => {
  assert.equal(BUDGET_DESKTOP_VERSION, 1);
  const empty = createEmptyDesktopData();
  assert.deepEqual(validateDesktopData(empty), empty);
  assert.deepEqual(empty.ledger.accounts, []);
  assert.deepEqual(empty.annotations, []);
  assert.deepEqual(empty.budget.areas, []);
  assert.deepEqual(empty.budget.allocations, []);
  assert.equal(AREA_KINDS.length, 6);
  assert.deepEqual([...ALLOCATION_PRIORITIES], ['must', 'should', 'could']);
  assert.deepEqual([...ALLOCATION_COST_TYPES], ['fixed', 'variable', 'one_off']);
  assert.equal(typeof validateLedger, 'function');
  assert.equal(typeof assertSafeCents, 'function');
});

test('normalization is a deep copy and keeps imported ledger identifiers', () => {
  const original = fixture();
  const untouched = structuredClone(original);
  const expected = structuredClone(original);
  expected.goals[0].purposeId = 'goal';
  expected.goals[0].assignments = [];
  expected.plans.events[0].purposeId = 'goal';
  const result = normalizeDesktopData(original);
  assert.deepEqual(original, untouched);
  assert.deepEqual(result, expected);
  assert.notStrictEqual(result, original);
  assert.notStrictEqual(result.ledger.transactions[0], original.ledger.transactions[0]);
  result.ledger.transactions[0].importedId = 'changed in copy';
  assert.equal(original.ledger.transactions[0].importedId, 'unchanged');
  assert.deepEqual(validateLedger(original.ledger), original.ledger);
});

test('existing both categories accept both flows and expense budget leaves', () => {
  const d = fixture();
  d.ledger.categories.push({ id: 'shared', name: 'Beides', type: 'both', parentId: null });
  d.ledger.transactions[0].categoryId = 'shared';
  d.ledger.transactions[1].categoryId = 'shared';
  d.budget.months[0].categoryLimits = [{ categoryId: 'shared', limitCents: 1500 }];
  d.budget.templates[0].categoryLimits = [{ categoryId: 'shared', limitCents: 1500 }];
  const result = normalizeDesktopData(d);
  assert.equal(result.ledger.transactions[0].categoryId, 'shared');
  assert.equal(result.ledger.transactions[1].categoryId, 'shared');
  assert.equal(result.budget.months[0].categoryLimits[0].categoryId, 'shared');
  d.ledger.categories.find(c => c.id === 'shared').parentId = 'parent';
  assert.equal(normalizeDesktopData(d).ledger.categories.find(c => c.id === 'shared').parentId, 'parent');
});

test('deleted recurring rule and deleted category remain historical transaction provenance', () => {
  const d = fixture();
  d.ledger.recurring = [];
  d.ledger.transactions[0].recurringId = 'deleted-rule';
  d.ledger.transactions[0].categoryId = 'deleted-category';
  const result = normalizeDesktopData(d);
  assert.equal(result.ledger.transactions[0].recurringId, 'deleted-rule');
  assert.equal(result.ledger.transactions[0].categoryId, 'deleted-category');
  assert.deepEqual(d.ledger.recurring, []);
  d.plans.events[0].recurringId = 'deleted-rule';
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'REFERENCE' && e.path === 'plans.events[0].recurringId');
  d.plans.events[0].recurringId = undefined;
  d.ledger.recurring = [{ id: 'rule', type: 'expense', amountCents: 200, accountId: 'cash', categoryId: 'deleted-category', interval: 'monthly', startDate: '2024-02-29', endDate: null }];
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'REFERENCE' && e.path === 'ledger.recurring[0].categoryId');
});

test('recurring anchors follow the mobile interval format, including Sunday zero', () => {
  const d = fixture();
  const rule = d.ledger.recurring[0];
  rule.interval = 'weekly';
  rule.anchorDay = 0;
  assert.equal(normalizeDesktopData(d).ledger.recurring[0].anchorDay, 0);
  rule.anchorDay = 6;
  assert.equal(normalizeDesktopData(d).ledger.recurring[0].anchorDay, 6);
  rule.anchorDay = 7;
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'INTEGER' && e.path === 'ledger.recurring[0].anchorDay');
  rule.anchorDay = -1;
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'INTEGER' && e.path === 'ledger.recurring[0].anchorDay');
  rule.interval = 'daily';
  rule.anchorDay = 1;
  assert.equal(normalizeDesktopData(d).ledger.recurring[0].anchorDay, 1);
  rule.anchorDay = 0;
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'INTEGER' && e.path === 'ledger.recurring[0].anchorDay');
  rule.interval = 'monthly';
  rule.anchorDay = 31;
  assert.equal(normalizeDesktopData(d).ledger.recurring[0].anchorDay, 31);
  rule.anchorDay = 0;
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'INTEGER' && e.path === 'ledger.recurring[0].anchorDay');
  rule.interval = 'yearly';
  rule.anchorDay = 29;
  assert.equal(normalizeDesktopData(d).ledger.recurring[0].anchorDay, 29);
  rule.anchorDay = 28;
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'INTEGER' && e.path === 'ledger.recurring[0].anchorDay');
  delete rule.anchorDay;
  assert.equal(normalizeDesktopData(d).ledger.recurring[0].anchorDay, undefined);
  rule.endDate = '2025-02-29';
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'DATE' && e.path === 'ledger.recurring[0].endDate');
  rule.endDate = '2024-02-28';
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'DATE_RANGE' && e.path === 'ledger.recurring[0].endDate');
  rule.endDate = '2024-02-29';
  assert.equal(normalizeDesktopData(d).ledger.recurring[0].endDate, '2024-02-29');
});

test('shifted recurring occurrence and partial booking link retain their dates and cents', () => {
  const d = fixture();
  d.plans.events = [{ id: 'shifted', date: '2024-03-02', occurrenceDate: '2024-02-29',
    recurringId: 'rule', type: 'expense', amountCents: 500, accountId: 'cash', categoryId: 'food' }];
  d.plans.links = [{ id: 'partial', eventId: 'shifted', transactionId: 'out',
    amountCents: 200, occurrenceDate: '2024-02-29' }];
  const original = structuredClone(d);
  const result = normalizeDesktopData(d);
  assert.deepEqual(d, original);
  assert.deepEqual(result.plans.events[0], d.plans.events[0]);
  assert.deepEqual(result.plans.links[0], d.plans.links[0]);
  d.plans.links[0].amountCents = 501;
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'PLAN_OVERALLOCATION' && e.path === 'plans.links[0].amountCents');
  d.plans.links[0].amountCents = 200;
  d.plans.events[0].recurringId = 'deleted-rule';
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'REFERENCE' && e.path === 'plans.events[0].recurringId');
});

test('purpose links and virtual goal progress survive full normalization', () => {
  const d = fixture();
  d.goals[0].purposeId = 'insurance-purpose';
  d.goals[0].startMonth = '2024-01';
  d.goals[0].assignments = [{ id: 'assignment-1', month: '2024-02', assignedCents: 1000 }];
  d.budget.templates[0].categoryLimits[0].purposeId = 'insurance-purpose';
  d.budget.months[0].categoryLimits[0].purposeId = 'insurance-purpose';
  d.plans.events[0].purposeId = 'insurance-purpose';
  d.plans.links[0].amountCents = 25;
  const result = normalizeDesktopData(d);
  assert.deepEqual(result, d);
  assert.notStrictEqual(result.goals[0].assignments, d.goals[0].assignments);
  assert.equal(result.goals[0].dueDate, '2024-12-31');
  assert.equal(result.plans.links[0].amountCents, 25);
  delete d.plans.events[0].purposeId;
  assert.equal(normalizeDesktopData(d).plans.events[0].purposeId, 'insurance-purpose');
});

test('unknown contract fields and contradictory purpose references reject', () => {
  bad(d => { d.goals[0].targetDate = '2024-12-31'; }, 'UNKNOWN_FIELD');
  bad(d => { d.goals[0].purposeId = 'other'; d.plans.events[0].purposeId = 'goal'; }, 'REFERENCE');
  bad(d => { d.goals[0].assignments = [{ id: 'a', month: '2024-02', assignedCents: 1.5 }]; }, 'CENTS');
  bad(d => { d.goals[0].assignments = [{ id: 'a', month: '2024-02', assignedCents: 1 }, { id: 'a', month: '2024-03', assignedCents: 1 }]; }, 'DUPLICATE');
  bad(d => { d.goals[0].assignments = [{ id: 'a', month: '2024-02', assignedCents: Number.MAX_SAFE_INTEGER }, { id: 'b', month: '2024-03', assignedCents: 1 }]; }, 'CENTS_OVERFLOW');
  bad(d => { d.goals.push({ ...d.goals[0], id: 'second', purposeId: 'goal' }); }, 'DUPLICATE');
  bad(d => { d.budget.months[0].categoryLimits[0].unexpected = true; }, 'UNKNOWN_FIELD');
  bad(d => { d.plans.links[0].amountCents = 51; }, 'PLAN_OVERALLOCATION');
});

test('local calendar days and months have no UTC dependency', () => {
  assert.equal(isCalendarDay('2024-02-29'), true);
  assert.equal(isCalendarDay('2000-02-29'), true);
  for (const date of ['1900-02-29','2025-02-29','2024-04-31','2024-13-01','0000-01-01','2024-2-1']) assert.equal(isCalendarDay(date), false, date);
  assert.equal(isCalendarMonth('2024-02'), true);
  assert.equal(isCalendarMonth('2024-13'), false);
  assert.equal(monthOfDay('2024-03-31'), '2024-03');
  assert.throws(() => monthOfDay('2023-02-29'), ModelValidationError);
});

test('safe cent arithmetic rejects fractions and overflow', () => {
  assert.equal(addCents(100, -50, 25), 75);
  assert.throws(() => addCents(Number.MAX_SAFE_INTEGER, 1), e => e.code === 'CENTS_OVERFLOW');
  assert.throws(() => assertSafeCents(1.5), e => e.code === 'CENTS');
  assert.throws(() => assertSafeCents(0, 'amount', { positive: true }), e => e.code === 'CENTS');
});

test('adversarial data fail before any input mutation', () => {
  bad(d => { d.budgetDesktopVersion = 2; }, 'VERSION');
  bad(d => { d.ledger.transactions[0].amountCents = 1.5; }, 'CENTS');
  bad(d => { d.ledger.transactions[0].amountCents = 0; }, 'CENTS');
  bad(d => { d.ledger.accounts[0].startBalanceCents = Number.MAX_SAFE_INTEGER + 1; }, 'CENTS');
  bad(d => { d.ledger.accounts[0].archived = null; }, 'BOOLEAN');
  bad(d => { d.ledger.transactions = null; }, 'ARRAY');
  bad(d => { d.ledger.accounts[1].startBalanceCents = Number.MAX_SAFE_INTEGER; }, 'CENTS_OVERFLOW');
  bad(d => { d.ledger.transactions[0].date = '2023-02-29'; }, 'DATE');
  bad(d => { d.ledger.transactions.push(structuredClone(d.ledger.transactions[0])); }, 'DUPLICATE');
  bad(d => { d.ledger.transfers[0].id = 'out'; }, 'DUPLICATE');
  bad(d => { d.ledger.transactions[0].accountId = 'missing'; }, 'REFERENCE');
  bad(d => { d.ledger.categories[0].parentId = 'food'; }, 'CATEGORY_CYCLE');
  bad(d => { d.budget.months[0].categoryLimits[0].categoryId = 'parent'; }, 'REFERENCE');
  bad(d => { d.budget.months[0].categoryLimits[0].limitCents = 3001; }, 'PLAN_OVERALLOCATION');
  bad(d => { d.plans.links[0].transferId = 'missing'; }, 'REFERENCE');
  bad(d => { d.plans.events.push({ id: 'event2', date: '2024-03-02', type: 'transfer', amountCents: 50, fromAccountId: 'cash', toAccountId: 'bank' }); d.plans.links.push({ id: 'link2', eventId: 'event2', transferId: 'move' }); }, 'DUPLICATE');
  bad(d => { d.envelopes.buckets[0].categoryIds.push('food'); }, 'DUPLICATE');
  bad(d => { d.envelopes.allocations.push({ id: 'alloc2', month: '2024-02', bucketId: 'bucket', amountCents: Number.MAX_SAFE_INTEGER }); }, 'CENTS_OVERFLOW');
  bad(d => { d.refunds[0].amountCents = 401; }, 'REFUND_OVERPAYMENT');
  bad(d => { d.plans.events[0].date = '2024-03-32'; }, 'DATE');
  bad(d => { d.budget.months[0].limitCents = Number.MAX_SAFE_INTEGER + 1; }, 'CENTS');
});

test('no implicit plan, no mutation on defaults, explicit cross references', () => {
  const d = { budgetDesktopVersion: 1, ledger: { settings: {}, accounts: [], categories: [], transactions: [], transfers: [], recurring: [] } };
  const copy = structuredClone(d);
  const normalized = normalizeDesktopData(d);
  assert.deepEqual(d, copy);
  assert.deepEqual(normalized.budget.months, []);
  assert.equal(normalized.envelopes.settings, null);
});

test('optional bucket goal link is canonical, unique and references an existing goal', () => {
  const d = fixture();
  assert.equal(normalizeDesktopData(d).envelopes.buckets[0].goalId, undefined);
  d.envelopes.buckets[0].goalId = 'goal';
  assert.equal(normalizeDesktopData(d).envelopes.buckets[0].goalId, 'goal');
  d.envelopes.buckets.push({ id: 'second', name: 'Zweiter', categoryIds: [], goalId: 'goal' });
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'DUPLICATE' && e.path === 'envelopes.buckets[1].goalId');
  d.envelopes.buckets[1].goalId = 'missing';
  assert.throws(() => normalizeDesktopData(d), e => e.code === 'REFERENCE' && e.path === 'envelopes.buckets[1].goalId');
});

test('legacy v1 input without annotations normalizes backward-compatibly to empty array', () => {
  const legacy = fixture();
  delete legacy.annotations;
  const untouched = structuredClone(legacy);
  const normalized = normalizeDesktopData(legacy);
  assert.deepEqual(legacy, untouched);
  assert.equal('annotations' in legacy, false);
  assert.deepEqual(normalized.annotations, []);
});

test('legacy v1 budget without areas/allocations normalizes backward-compatibly to empty arrays', () => {
  const legacy = fixture();
  delete legacy.budget.areas; delete legacy.budget.allocations;
  const untouched = structuredClone(legacy);
  const normalized = normalizeDesktopData(legacy);
  assert.deepEqual(legacy, untouched);
  assert.equal('areas' in legacy.budget, false);
  assert.deepEqual(normalized.budget.areas, []);
  assert.deepEqual(normalized.budget.allocations, []);
});

test('valid transaction annotations normalize canonically and deep copy', () => {
  const d = fixture();
  d.annotations = [
    {
      transactionId: 'out',
      costType: 'variable',
      scope: 'private',
      merchant: 'REWE Markt',
      location: 'Hamburg',
      tags: ['Wocheneinkauf', 'Bio'],
      note: 'Einkauf fuer die Woche'
    },
    {
      transactionId: 'in',
      costType: null,
      scope: null,
      merchant: null,
      location: null,
      note: null
    }
  ];
  const untouched = structuredClone(d);
  const result = normalizeDesktopData(d);
  assert.deepEqual(d, untouched);
  assert.equal(result.annotations.length, 2);
  assert.deepEqual(result.annotations[0], d.annotations[0]);
  assert.notStrictEqual(result.annotations[0], d.annotations[0]);
  assert.notStrictEqual(result.annotations[0].tags, d.annotations[0].tags);
  assert.deepEqual(result.annotations[1].tags, []);
  assert.equal(result.annotations[1].costType, null);
  assert.equal(result.annotations[1].scope, null);

  // Verify remaining enum values and exact max boundary lengths
  d.annotations = [
    {
      transactionId: 'out',
      costType: 'fixed',
      scope: 'business',
      merchant: 'M'.repeat(120),
      location: 'L'.repeat(120),
      tags: Array.from({ length: 20 }, (_, i) => `t${String(i).padStart(2, '0')}-${'x'.repeat(36)}`),
      note: 'N'.repeat(500)
    },
    {
      transactionId: 'in',
      costType: 'one_off'
    }
  ];
  const boundary = normalizeDesktopData(d);
  assert.equal(boundary.annotations[0].costType, 'fixed');
  assert.equal(boundary.annotations[0].scope, 'business');
  assert.equal(boundary.annotations[0].merchant.length, 120);
  assert.equal(boundary.annotations[0].location.length, 120);
  assert.equal(boundary.annotations[0].tags.length, 20);
  assert.equal(boundary.annotations[0].tags[0].length, 40);
  assert.equal(boundary.annotations[0].note.length, 500);
  assert.equal(boundary.annotations[1].costType, 'one_off');
  assert.deepEqual(boundary.annotations[1].tags, []);
});

test('invalid transaction annotations are rejected without input mutation', () => {
  bad(d => { d.annotations = null; }, 'ARRAY');
  bad(d => { d.annotations = [{ transactionId: 'missing-tx' }]; }, 'REFERENCE');
  bad(d => { d.annotations = [{ transactionId: 'move' }]; }, 'REFERENCE');
  bad(d => { d.annotations = [{ transactionId: '' }]; }, 'ID');
  bad(d => { d.annotations = [{ transactionId: 'out' }, { transactionId: 'out' }]; }, 'DUPLICATE');
  bad(d => { d.annotations = [{ transactionId: 'out', costType: 'recurring' }]; }, 'ENUM');
  bad(d => { d.annotations = [{ transactionId: 'out', scope: 'shared' }]; }, 'ENUM');
  bad(d => { d.annotations = [{ transactionId: 'out', merchant: 'M'.repeat(121) }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', merchant: '' }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', merchant: ' REWE' }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', location: 'L'.repeat(121) }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', location: '   ' }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', location: 'Berlin ' }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', note: 'N'.repeat(501) }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', note: '' }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', note: ' Notiz ' }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', tags: null }]; }, 'ARRAY');
  bad(d => { d.annotations = [{ transactionId: 'out', tags: ['Reise', 'reise'] }]; }, 'DUPLICATE');
  bad(d => { d.annotations = [{ transactionId: 'out', tags: [''] }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', tags: [' tag'] }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', tags: ['x'.repeat(41)] }]; }, 'STRING');
  bad(d => { d.annotations = [{ transactionId: 'out', tags: Array.from({ length: 21 }, (_, i) => `tag-${i}`) }]; }, 'ARRAY');
  bad(d => { d.annotations = [{ transactionId: 'out', extraField: 'nope' }]; }, 'UNKNOWN_FIELD');
});

test('import rules normalize canonically and stay a deep copy', () => {
  const d = fixture();
  d.importRules = [{ id: 'rule-import', pattern: 'beispielkaffee', target: 'expense', categoryId: 'food', accountId: 'cash', counterAccountId: 'bank', recurringId: 'rule', createdFrom: 'batch-1' }];
  const result = normalizeDesktopData(d);
  assert.equal(result.importRules.length, 1);
  assert.deepEqual(result.importRules[0], d.importRules[0]);
  assert.notStrictEqual(result.importRules[0], d.importRules[0]);
});

test('legacy input without import rules normalizes backward-compatibly to an empty array', () => {
  const legacy = fixture();
  delete legacy.importRules;
  const normalized = normalizeDesktopData(legacy);
  assert.deepEqual(normalized.importRules, []);
  assert.equal('importRules' in legacy, false);
});

test('an empty desktop root carries an empty import rule list', () => {
  assert.deepEqual(createEmptyDesktopData().importRules, []);
});

test('invalid import rules are rejected without input mutation', () => {
  bad(d => { d.importRules = null; }, 'ARRAY');
  bad(d => { d.importRules = [null]; }, 'OBJECT');
  bad(d => { d.importRules = [{ id: 'r1' }]; }, 'STRING');
  bad(d => { d.importRules = [{ id: 'r1', pattern: '' }]; }, 'STRING');
  bad(d => { d.importRules = [{ id: 'r1', pattern: ' kaffee ' }]; }, 'STRING');
  bad(d => { d.importRules = [{ id: 'r1', pattern: 'k'.repeat(201) }]; }, 'STRING');
  bad(d => { d.importRules = [{ id: 'r1', pattern: 'kaffee', unexpected: true }]; }, 'UNKNOWN_FIELD');
  bad(d => { d.importRules = [{ id: 'r1', pattern: 'kaffee' }, { id: 'r1', pattern: 'tee' }]; }, 'DUPLICATE');
  bad(d => { d.importRules = [{ id: '', pattern: 'kaffee' }]; }, 'ID');
  bad(d => { d.importRules = [{ id: 'r1', pattern: 'kaffee', target: 'verbuchung' }]; }, 'ENUM');
  bad(d => { d.importRules = [{ id: 'r1', pattern: 'kaffee', ignore: true }]; }, 'UNKNOWN_FIELD');
  bad(d => { d.importRules = [{ id: 'r1', pattern: 'kaffee', categoryId: '' }]; }, 'ID');
});

test('import rules keep references to deleted categories, accounts and contracts valid', () => {
  const d = fixture();
  d.importRules = [{ id: 'r1', pattern: 'kaffee', categoryId: 'geloeschte-kategorie', accountId: 'geloeschtes-konto', recurringId: 'geloeschter-vertrag' }];
  const result = normalizeDesktopData(d);
  assert.equal(result.importRules[0].categoryId, 'geloeschte-kategorie');
  assert.equal(result.importRules[0].accountId, 'geloeschtes-konto');
  assert.equal(result.importRules[0].recurringId, 'geloeschter-vertrag');
});

// --- Mehrwaehrungs-Umbuchung (Revolut-Restarbeit) --------------------------

test('Eine Umbuchung darf zwei Betraege und zwei Waehrungen tragen', () => {
  const d = fixture();
  d.ledger.transfers.push({
    id: 'fx', date: '2024-03-02', amountCents: 244500,
    fromAccountId: 'bank', toAccountId: 'cash',
    fromCurrency: 'USD', toCurrency: 'EUR', toAmountCents: 208706,
  });
  const normalized = normalizeDesktopData(d);
  const transfer = normalized.ledger.transfers.find(row => row.id === 'fx');
  assert.equal(transfer.fromCurrency, 'USD');
  assert.equal(transfer.toCurrency, 'EUR');
  assert.equal(transfer.toAmountCents, 208706);
  assert.equal(transfer.amountCents, 244500);
});

test('Der Saldo rechnet beim Zielkonto den umgerechneten Betrag', () => {
  const d = fixture();
  d.ledger.transfers.push({
    id: 'fx', date: '2024-03-02', amountCents: 244500,
    fromAccountId: 'bank', toAccountId: 'cash',
    fromCurrency: 'USD', toCurrency: 'EUR', toAmountCents: 208706,
  });
  const ledger = validateLedger(d.ledger);
  const balances = new Map(ledger.accounts.map(a => [a.id, a.startBalanceCents]));
  for (const t of ledger.transactions) {
    balances.set(t.accountId, balances.get(t.accountId) + (t.type === 'income' ? t.amountCents : -t.amountCents));
  }
  for (const t of ledger.transfers) {
    balances.set(t.fromAccountId, balances.get(t.fromAccountId) - t.amountCents);
    balances.set(t.toAccountId, balances.get(t.toAccountId) + (t.toAmountCents ?? t.amountCents));
  }
  // Startsaldo plus die Fixture-Buchungen: 400 Einnahme auf bank, 1000 Ausgabe auf cash.
  assert.equal(balances.get('bank'), 5000 + 400 + 50 - 244500);
  assert.equal(balances.get('cash'), -100 - 1000 - 50 + 208706);
});

test('Eine Umbuchung ohne Waehrung zum Zielbetrag wird abgewiesen', () => {
  const d = fixture();
  d.ledger.transfers.push({
    id: 'fx', date: '2024-03-02', amountCents: 244500,
    fromAccountId: 'bank', toAccountId: 'cash', toAmountCents: 208706,
  });
  assert.throws(() => normalizeDesktopData(d), /toCurrency/);
});

test('Eine Waehrungskennung muss aus Grossbuchstaben bestehen', () => {
  const d = fixture();
  d.ledger.transfers.push({
    id: 'fx', date: '2024-03-02', amountCents: 244500,
    fromAccountId: 'bank', toAccountId: 'cash', fromCurrency: 'usd', toCurrency: 'EUR', toAmountCents: 208706,
  });
  assert.throws(() => normalizeDesktopData(d), /fromCurrency/);
});

test('Eine Buchung darf mehrere Flag-Kategorien tragen', () => {
  const d = fixture();
  d.ledger.transactions[0].categoryIds = ['parent'];
  const next = normalizeDesktopData(d);
  assert.deepEqual(next.ledger.transactions[0].categoryIds, ['parent']);
  // eine Flag-Kategorie muss zur Buchungsart passen
  const wrong = fixture();
  wrong.ledger.transactions[0].categoryIds = ['pay'];
  assert.throws(() => normalizeDesktopData(wrong), e => e.code === 'REFERENCE' && e.path === 'ledger.transactions[0].categoryIds[0]');
  // doppelte Flags sind unzulaessig
  const twice = fixture();
  twice.ledger.transactions[0].categoryIds = ['parent', 'parent'];
  assert.throws(() => normalizeDesktopData(twice), e => e.code === 'DUPLICATE');
});

test('Kategorie: optionales coicop wird geprüft', () => {
  const d = fixture();
  d.ledger.categories[1].coicop = '09';
  assert.equal(validateLedger(d.ledger).categories[1].coicop, '09');
  bad(x => { x.ledger.categories[1].coicop = '99'; }, 'ENUM');
});

test('Buchung: optionale tags werden geprüft', () => {
  const d = fixture();
  d.ledger.transactions[0].tags = ['Boot', 'Urlaub 2026'];
  assert.deepEqual(validateLedger(d.ledger).transactions[0].tags, ['Boot', 'Urlaub 2026']);
  bad(x => { x.ledger.transactions[0].tags = Array.from({ length: 13 }, (_, i) => `t${i}`); }, 'ARRAY');
  bad(x => { x.ledger.transactions[0].tags = 'Boot'; }, 'ARRAY');
  bad(x => { x.ledger.transactions[0].tags = ['Boot', 'boot']; }, 'DUPLICATE');
  bad(x => { x.ledger.transactions[0].tags = ['']; }, 'STRING');
  bad(x => { x.ledger.transactions[0].tags = ['x'.repeat(41)]; }, 'STRING');
});
