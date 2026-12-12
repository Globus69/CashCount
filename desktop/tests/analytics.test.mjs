import test from 'node:test';
import assert from 'node:assert/strict';
import { computePlanningAids, monthSeries, summarizeAnnotationBreakdowns, summarizeByPurpose, summarizeByStoreType, summarizeStatistics } from '../core/analytics.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { mount } from '../ui/analytics-ui.mjs';
import { makeDocument, descendants, button, find } from './acceptance/test-dom.mjs';

function sampleData() {
  const d = createEmptyDesktopData();
  d.ledger.settings = { defaultAccountId: 'bank' };
  d.ledger.accounts = [
    { id: 'cash', name: 'Bar', startBalanceCents: 10000 },
    { id: 'bank', name: 'Bank', startBalanceCents: 100000 },
  ];
  d.ledger.categories = [
    { id: 'living', name: 'Alltag', type: 'expense', parentId: null },
    { id: 'food', name: 'Lebensmittel', type: 'expense', parentId: 'living' },
    { id: 'mobility', name: 'Mobilität', type: 'expense', parentId: null },
    { id: 'salary', name: 'Gehalt', type: 'income', parentId: null },
  ];
  d.ledger.transactions = [
    { id: 't1', date: '2026-01-10', type: 'expense', amountCents: 20000, accountId: 'bank', categoryId: 'food' },
    { id: 't2', date: '2026-02-15', type: 'expense', amountCents: 25000, accountId: 'bank', categoryId: 'food' },
    { id: 't3', date: '2026-03-05', type: 'expense', amountCents: 15000, accountId: 'bank', categoryId: 'food' },
    { id: 't4', date: '2026-03-06', type: 'expense', amountCents: 5000, accountId: 'cash', categoryId: 'mobility' },
    { id: 't5', date: '2026-03-08', type: 'expense', amountCents: 1000, accountId: 'cash', categoryId: 'deleted-cat' },
    { id: 't6', date: '2026-03-01', type: 'income', amountCents: 80000, accountId: 'bank', categoryId: 'salary' },
  ];
  d.ledger.transfers = [
    { id: 'tr1', date: '2026-03-02', amountCents: 4000, fromAccountId: 'bank', toAccountId: 'cash' },
  ];
  d.ledger.recurring = [
    { id: 'r1', type: 'expense', amountCents: 30000, accountId: 'cash', categoryId: 'mobility', interval: 'monthly', startDate: '2026-01-20', active: true },
  ];
  d.budget.months = [
    { month: '2026-03', limitCents: 50000, categoryLimits: [{ categoryId: 'food', limitCents: 20000 }] },
  ];
  d.refunds = [
    { id: 'ref1', expenseTransactionId: 't3', refundTransactionId: 't6', amountCents: 2000 },
  ];
  d.goals = [
    { id: 'g1', name: 'Versicherung', targetCents: 12000, monthlyContributionCents: 1000 },
  ];
  return normalizeDesktopData(d);
}

test('monthSeries returns local calendar months ending at target month', () => {
  assert.deepEqual(monthSeries('2026-03', 4), ['2025-12', '2026-01', '2026-02', '2026-03']);
});

test('summarizeStatistics computes exact cents, groups, refunds, neutral transfers and deleted categories', () => {
  const data = sampleData();
  const original = structuredClone(data);
  const stats = summarizeStatistics(data, { month: '2026-03', asOfDate: '2026-03-10', trendMonths: 6 });
  assert.deepEqual(data, original);
  assert.equal(stats.incomeCents, 80000);
  assert.equal(stats.grossExpenseCents, 21000);
  assert.equal(stats.linkedRefundCents, 2000);
  assert.equal(stats.netExpenseCents, 19000);
  assert.equal(stats.netCashflowCents, 59000);
  assert.equal(stats.transferVolumeCents, 4000);
  assert.equal(stats.accountBalances.totalCents, 124000);
  assert.deepEqual(stats.topGroups.map(g => [g.name, g.amountCents]), [
    ['Alltag', 15000],
    ['Mobilität', 5000],
    ['Gelöschte Kategorie', 1000],
  ]);
  assert.equal(stats.dailyExpenses.length, 31);
  assert.equal(stats.dailyExpenses[4].expenseCents, 15000);
  assert.equal(stats.trend.length, 6);
  assert.equal(stats.trend.at(-1).budgetLimitCents, 50000);
});

test('computePlanningAids calculates historical averages, recurring commitments, and deficit warnings', () => {
  const data = sampleData();
  const aids = computePlanningAids(data, { asOfDate: '2026-03-10', month: '2026-03', horizonDays: 30 });
  assert.deepEqual(aids.monthlyAverages.activeMonths, ['2026-01', '2026-02', '2026-03']);
  // (20000 + 25000 + 21000) / 3 = 22000
  assert.equal(aids.monthlyAverages.averageExpenseCents, 22000);
  const sugSum = aids.monthlyAverages.categorySuggestions.reduce((s, x) => s + x.averageExpenseCents, 0);
  assert.ok(sugSum <= aids.monthlyAverages.suggestedTotalLimitCents);
  assert.equal(aids.recurringCommitments.monthlyRecurringExpenseCents, 30000);
  assert.equal(aids.goalBurden.monthlyFrameworkBurdenCents, 1000);
  // cash has 10000 - 5000 - 1000 + 4000 = 8000; recurring 30000 on 2026-03-20 drops cash to -22000!
  assert.equal(aids.liquidityCheck.deficitAccounts.length, 1);
  assert.equal(aids.liquidityCheck.deficitAccounts[0].name, 'Bar');
  assert.equal(aids.liquidityCheck.deficitAccounts[0].lowest.balanceCents, -22000);
});

test('analytics UI renders SVG charts, statistics, planning aids, and supports month/horizon navigation', () => {
  const { ids, document } = makeDocument();
  globalThis.document = document;
  const view = ids.get('view');
  const data = sampleData();
  const ctx = {
    getData: () => structuredClone(data),
    updateData: async () => { throw new Error('analytics must not mutate'); },
    today: () => '2026-03-10',
    notify() {},
    nativeRequest: async () => ({}),
    subscribe: () => () => {},
  };
  const cleanup = mount(view, ctx);
  const svgs = descendants(view).filter(n => n.tagName === 'svg');
  assert.ok(svgs.length >= 4, 'expected donut, trend, daily and forecast SVGs');
  assert.match(view.textContent, /Ausgaben nach Bereich/);
  assert.match(view.textContent, /Planungshilfen und Liquiditäts-Check/);
  assert.match(view.textContent, /Planungshinweis: Mindestens ein Konto sinkt laut Prognose unter 0,00 €/);
  button(view, '← Vormonat').fire('click');
  assert.match(view.textContent, /Februar 2026/);
  const horizon30 = find(view, 'button', n => n.textContent === '30 Tage');
  assert.ok(horizon30);
  horizon30.fire('click');
  assert.match(view.textContent, /Liquiditätsverlauf \(30 Tage/);
  cleanup();
  assert.equal(view.children.length, 0);
});

test('summarizeAnnotationBreakdowns handles missing or empty annotations defensively without mutating input', () => {
  const data = sampleData();
  delete data.annotations;
  const original = structuredClone(data);
  const res = summarizeAnnotationBreakdowns(data, { asOfDate: '2026-03-10' });
  assert.deepEqual(data, original);
  assert.equal(res.month, '2026-03');
  assert.equal(res.totalExpenseCount, 3);
  assert.equal(res.totalExpenseCents, 21000);
  assert.equal(res.classifiedCount, 0);
  assert.equal(res.unclassifiedCount, 3);
  assert.equal(res.unclassifiedCents, 21000);
  assert.deepEqual(res.topMerchants, []);
  assert.deepEqual(res.topLocations, []);
  assert.deepEqual(res.topTags, []);
  assert.deepEqual(res.byCostType, [
    { key: 'fixed', label: 'Fix', count: 0, amountCents: 0, shareBps: 0 },
    { key: 'variable', label: 'Variabel', count: 0, amountCents: 0, shareBps: 0 },
    { key: 'one_off', label: 'Einmalig', count: 0, amountCents: 0, shareBps: 0 },
    { key: 'none', label: 'Ohne Kostenart', count: 3, amountCents: 21000, shareBps: 10000 },
  ]);
  assert.deepEqual(res.byScope, [
    { key: 'private', label: 'Privat', count: 0, amountCents: 0, shareBps: 0 },
    { key: 'business', label: 'Beruflich', count: 0, amountCents: 0, shareBps: 0 },
    { key: 'none', label: 'Ohne Bereich', count: 3, amountCents: 21000, shareBps: 10000 },
  ]);

  const emptyMonth = summarizeAnnotationBreakdowns(sampleData(), { month: '2026-06' });
  assert.equal(emptyMonth.totalExpenseCount, 0);
  assert.equal(emptyMonth.totalExpenseCents, 0);
  assert.equal(emptyMonth.unclassifiedCents, 0);
  assert.ok(emptyMonth.byCostType.every(row => row.count === 0 && row.amountCents === 0 && row.shareBps === 0));
  assert.ok(emptyMonth.byScope.every(row => row.count === 0 && row.amountCents === 0 && row.shareBps === 0));
});

test('summarizeAnnotationBreakdowns validates month, asOfDate and topLimit', () => {
  const data = sampleData();
  assert.throws(() => summarizeAnnotationBreakdowns(data, { month: '2026-13' }), RangeError);
  assert.throws(() => summarizeAnnotationBreakdowns(data, { asOfDate: '2026-02-30' }), RangeError);
  assert.throws(() => summarizeAnnotationBreakdowns(data, {}), RangeError);
  assert.throws(() => summarizeAnnotationBreakdowns(data, { month: '2026-03', topLimit: -1 }), RangeError);
});

test('summarizeAnnotationBreakdowns computes exact cent sums, top merchants/locations sorting & limit, costType, scope, multi-tags and month isolation', () => {
  const raw = sampleData();
  raw.ledger.transactions.push(
    { id: 't7', date: '2026-03-11', type: 'expense', amountCents: 5000, accountId: 'bank', categoryId: 'food' },
    { id: 't8', date: '2026-03-12', type: 'expense', amountCents: 4000, accountId: 'bank', categoryId: 'mobility' },
    { id: 't9', date: '2026-03-14', type: 'expense', amountCents: 5000, accountId: 'cash', categoryId: 'food' },
  );
  // 2026-03 expenses:
  // t3: 15000 (REWE, München, variable, private, ['Wocheneinkauf', 'Bio'])
  // t4:  5000 (Bahn, Berlin, fixed, business, ['Pendeln', 'Bio'])
  // t5:  1000 (unclassified - empty annotation shell)
  // t7:  5000 (Aldi, Berlin, variable, private, ['Wocheneinkauf'])
  // t8:  4000 (REWE, Hamburg, one_off, business, ['Reise', 'Pendeln'])
  // t9:  5000 (Zara, Augsburg, null costType, null scope, [])
  // Total 2026-03 expenses = 35000 cents across 6 transactions
  // t1 (2026-01) and t6 (income in 2026-03) have annotations and MUST be ignored for 2026-03 expenses!
  raw.annotations = [
    { transactionId: 't1', costType: 'fixed', scope: 'private', merchant: 'Altmarkt', location: 'Köln', tags: ['Alt'] },
    { transactionId: 't6', costType: 'fixed', scope: 'business', merchant: 'Arbeitgeber', location: 'Stuttgart', tags: ['Gehalt'] },
    { transactionId: 't3', costType: 'variable', scope: 'private', merchant: 'REWE', location: 'München', tags: ['Wocheneinkauf', 'Bio'] },
    { transactionId: 't4', costType: 'fixed', scope: 'business', merchant: 'Bahn', location: 'Berlin', tags: ['Pendeln', 'Bio'] },
    { transactionId: 't5', costType: null, scope: null, merchant: null, location: null, tags: [] },
    { transactionId: 't7', costType: 'variable', scope: 'private', merchant: 'Aldi', location: 'Berlin', tags: ['Wocheneinkauf'] },
    { transactionId: 't8', costType: 'one_off', scope: 'business', merchant: 'REWE', location: 'Hamburg', tags: ['Reise', 'Pendeln'] },
    { transactionId: 't9', costType: null, scope: null, merchant: 'Zara', location: 'Augsburg', tags: [] },
  ];
  const data = normalizeDesktopData(raw);
  const res = summarizeAnnotationBreakdowns(data, { month: '2026-03', topLimit: 3 });

  assert.equal(res.month, '2026-03');
  assert.equal(res.totalExpenseCount, 6);
  assert.equal(res.totalExpenseCents, 35000);
  assert.equal(res.classifiedCount, 5);
  assert.equal(res.unclassifiedCount, 1);
  assert.equal(res.unclassifiedCents, 1000);

  // Merchants: REWE=19000 (2), Aldi=5000 (1), Bahn=5000 (1), Zara=5000 (1) -> top 3 tie-broken alphabetically (Aldi, Bahn)
  assert.deepEqual(res.topMerchants, [
    { label: 'REWE', count: 2, amountCents: 19000, shareBps: Math.round((19000 / 35000) * 10000) },
    { label: 'Aldi', count: 1, amountCents: 5000, shareBps: Math.round((5000 / 35000) * 10000) },
    { label: 'Bahn', count: 1, amountCents: 5000, shareBps: Math.round((5000 / 35000) * 10000) },
  ]);

  // Locations: München=15000 (1), Berlin=10000 (2), Augsburg=5000 (1), Hamburg=4000 (1) -> top 3
  assert.deepEqual(res.topLocations, [
    { label: 'München', count: 1, amountCents: 15000, shareBps: Math.round((15000 / 35000) * 10000) },
    { label: 'Berlin', count: 2, amountCents: 10000, shareBps: Math.round((10000 / 35000) * 10000) },
    { label: 'Augsburg', count: 1, amountCents: 5000, shareBps: Math.round((5000 / 35000) * 10000) },
  ]);

  // Cost types sum exactly to 35000 cents and 6 transactions
  assert.deepEqual(res.byCostType, [
    { key: 'fixed', label: 'Fix', count: 1, amountCents: 5000, shareBps: Math.round((5000 / 35000) * 10000) },
    { key: 'variable', label: 'Variabel', count: 2, amountCents: 20000, shareBps: Math.round((20000 / 35000) * 10000) },
    { key: 'one_off', label: 'Einmalig', count: 1, amountCents: 4000, shareBps: Math.round((4000 / 35000) * 10000) },
    { key: 'none', label: 'Ohne Kostenart', count: 2, amountCents: 6000, shareBps: Math.round((6000 / 35000) * 10000) },
  ]);
  assert.equal(res.byCostType.reduce((s, r) => s + r.amountCents, 0), res.totalExpenseCents);
  assert.equal(res.byCostType.reduce((s, r) => s + r.count, 0), res.totalExpenseCount);

  // Scopes sum exactly to 35000 cents and 6 transactions
  assert.deepEqual(res.byScope, [
    { key: 'private', label: 'Privat', count: 2, amountCents: 20000, shareBps: Math.round((20000 / 35000) * 10000) },
    { key: 'business', label: 'Beruflich', count: 2, amountCents: 9000, shareBps: Math.round((9000 / 35000) * 10000) },
    { key: 'none', label: 'Ohne Bereich', count: 2, amountCents: 6000, shareBps: Math.round((6000 / 35000) * 10000) },
  ]);
  assert.equal(res.byScope.reduce((s, r) => s + r.amountCents, 0), res.totalExpenseCents);
  assert.equal(res.byScope.reduce((s, r) => s + r.count, 0), res.totalExpenseCount);

  // Multi-tags: Bio=20000 (2), Wocheneinkauf=20000 (2) -> tie broken alphabetically (Bio, Wocheneinkauf), Pendeln=9000 (2), Reise=4000 (1)
  // Note sum of tag amounts (20000+20000+9000=49000) exceeds totalExpenseCents (35000) because multi-tag tx count per tag.
  assert.deepEqual(res.topTags, [
    { label: 'Bio', count: 2, amountCents: 20000 },
    { label: 'Wocheneinkauf', count: 2, amountCents: 20000 },
    { label: 'Pendeln', count: 2, amountCents: 9000 },
  ]);
  assert.ok(!('shareBps' in res.topTags[0]));

  // Month isolation check for 2026-01
  const jan = summarizeAnnotationBreakdowns(data, { month: '2026-01' });
  assert.equal(jan.totalExpenseCount, 1);
  assert.equal(jan.totalExpenseCents, 20000);
  assert.deepEqual(jan.topMerchants, [{ label: 'Altmarkt', count: 1, amountCents: 20000, shareBps: 10000 }]);
});

test('analytics UI renders annotation breakdown section without annotations cleanly and read-only', () => {
  const { ids, document } = makeDocument();
  globalThis.document = document;
  const view = ids.get('view');
  const data = sampleData();
  delete data.annotations;
  let updated = false;
  const ctx = {
    getData: () => structuredClone(data),
    updateData: async () => { updated = true; throw new Error('analytics must not mutate'); },
    today: () => '2026-03-10',
    notify() {},
    nativeRequest: async () => ({}),
    subscribe: () => () => {},
  };
  const cleanup = mount(view, ctx);
  assert.equal(updated, false);
  assert.match(view.textContent, /Ausgaben nach Geschäft, Ort & Art/);
  assert.match(view.textContent, /Noch keine Zuordnungen für 3 Ausgaben/);
  assert.match(view.textContent, /Unklassifiziert: 3 Buchungen/);
  assert.match(view.textContent, /Noch keine Geschäfte zugeordnet\./);
  assert.match(view.textContent, /Noch keine Orte zugeordnet\./);
  assert.match(view.textContent, /Ohne Kostenart/);
  assert.match(view.textContent, /Ohne Bereich/);
  assert.doesNotMatch(view.textContent, /Top-Tags/);
  cleanup();
});

test('analytics UI renders annotation breakdowns with merchants, locations, cost types, scopes, tags and escapes user text', () => {
  const { ids, document } = makeDocument();
  globalThis.document = document;
  const view = ids.get('view');
  const raw = sampleData();
  raw.annotations = [
    {
      transactionId: 't3',
      costType: 'variable',
      scope: 'private',
      merchant: 'REWE <img onerror=1>',
      location: 'München',
      tags: ['Wocheneinkauf', 'Bio'],
    },
    {
      transactionId: 't4',
      costType: 'fixed',
      scope: 'business',
      merchant: 'Deutsche Bahn',
      location: 'Berlin',
      tags: ['Pendeln'],
    },
  ];
  const data = normalizeDesktopData(raw);
  const ctx = {
    getData: () => structuredClone(data),
    updateData: async () => { throw new Error('analytics must not mutate'); },
    today: () => '2026-03-10',
    notify() {},
    nativeRequest: async () => ({}),
    subscribe: () => () => {},
  };
  const cleanup = mount(view, ctx);
  assert.match(view.textContent, /Ausgaben nach Geschäft, Ort & Art/);
  assert.match(view.textContent, /Zugeordnet: 2 von 3 Ausgaben · Unklassifiziert: 1 Buchung \(10,00 €/);
  assert.match(view.textContent, /REWE <img onerror=1>/);
  assert.match(view.textContent, /Deutsche Bahn/);
  assert.match(view.textContent, /München/);
  assert.match(view.textContent, /Berlin/);
  assert.match(view.textContent, /Fix/);
  assert.match(view.textContent, /Variabel/);
  assert.match(view.textContent, /Einmalig/);
  assert.match(view.textContent, /Privat/);
  assert.match(view.textContent, /Beruflich/);
  assert.match(view.textContent, /Top-Tags/);
  assert.match(view.textContent, /Wocheneinkauf: 150,00 € \(1×\)/);
  assert.match(view.textContent, /Bio: 150,00 € \(1×\)/);
  assert.match(view.textContent, /Pendeln: 50,00 € \(1×\)/);
  // Ensure user text never created injected HTML elements
  assert.equal(descendants(view).filter(n => n.tagName === 'img').length, 0);
  // Switching to February updates the annotation breakdown to that month
  button(view, '← Vormonat').fire('click');
  assert.match(view.textContent, /Noch keine Zuordnungen für 1 Ausgabe/);
  cleanup();

  // All expenses classified -> success message without unclassified warning
  const allRaw = sampleData();
  allRaw.annotations = [
    { transactionId: 't3', costType: 'variable', scope: 'private', merchant: 'REWE', location: 'München', tags: ['Alltag'] },
    { transactionId: 't4', costType: 'fixed', scope: 'business', merchant: 'Bahn', location: 'Berlin', tags: [] },
    { transactionId: 't5', costType: 'one_off', scope: 'private', merchant: 'Kiosk', location: 'München', tags: [] },
  ];
  const allData = normalizeDesktopData(allRaw);
  const cleanupAll = mount(view, {
    ...ctx,
    getData: () => structuredClone(allData),
  });
  assert.match(view.textContent, /Alle 3 Ausgaben \(210,00 €\) in März 2026 sind zugeordnet \(0 unklassifiziert\)\./);
  // Month with zero expenses (2026-04) shows clean empty state
  button(view, 'Folgemonat →').fire('click');
  assert.match(view.textContent, /Keine Ausgaben in diesem Monat vorhanden\./);
  cleanupAll();
});

test('computePlanningAids: quarterly/halfyearly/daily-Monatsaequivalent, beendete Regeln zaehlen nicht', () => {
  const data = sampleData();
  const base = { type: 'expense', accountId: data.ledger.accounts[0].id, categoryId: data.ledger.categories[0].id, startDate: '2026-01-01' };
  data.ledger.recurring = [
    { ...base, id: 'q', amountCents: 3000, interval: 'quarterly' },
    { ...base, id: 'h', amountCents: 6000, interval: 'halfyearly' },
    { ...base, id: 'x', amountCents: 99999, interval: 'monthly', status: 'ended' },
    { ...base, id: 'p', amountCents: 99999, interval: 'monthly', status: 'paused' },
  ];
  const aids = computePlanningAids(data, { asOfDate: '2026-03-10', month: '2026-03', horizonDays: 30 });
  assert.equal(aids.recurringCommitments.monthlyRecurringExpenseCents, 2000);
  assert.deepEqual(aids.recurringCommitments.activeRules.map(r => r.id).sort(), ['h', 'q']);
});

test('isActiveContract und monthlyEquivalentCents', async () => {
  const { isActiveContract, monthlyEquivalentCents } = await import('../core/recurring-math.mjs');
  assert.equal(isActiveContract({ active: true, status: 'ended' }), false);
  assert.equal(isActiveContract({ status: 'paused' }), false);
  assert.equal(isActiveContract({ active: false }), false);
  assert.equal(isActiveContract({ status: 'active' }), true);
  assert.equal(isActiveContract({}), true);
  assert.equal(monthlyEquivalentCents({ amountCents: 1200, interval: 'yearly' }), 100);
  assert.equal(monthlyEquivalentCents({ amountCents: 100, interval: 'daily' }), 3042);
  assert.equal(monthlyEquivalentCents({ amountCents: 500, interval: 'unbekannt' }), 500);
});

function purposeData() {
  const d = createEmptyDesktopData();
  d.ledger.accounts = [{ id: 'bank', name: 'Bank', startBalanceCents: 0 }];
  d.ledger.categories = [
    { id: 'einkauf', name: 'Einkauf', type: 'expense', parentId: null, coicop: '01' },
    { id: 'baecker', name: 'Bäcker', type: 'expense', parentId: 'einkauf' },
    { id: 'super', name: 'Supermarkt', type: 'expense', parentId: 'einkauf' },
    { id: 'sonst', name: 'Sonstiges', type: 'expense', parentId: null },
    { id: 'gehalt', name: 'Gehalt', type: 'income', parentId: null, coicop: '01' },
  ];
  const tx = (id, categoryId, amountCents, type = 'expense', date = '2026-03-05') => ({ id, date, type, amountCents, accountId: 'bank', categoryId });
  d.ledger.transactions = [
    tx('a', 'baecker', 300), tx('b', 'super', 1200), tx('c', 'sonst', 500),
    tx('d', 'gehalt', 9000, 'income'), tx('e', 'super', 700, 'expense', '2026-02-05'),
  ];
  d.ledger.transfers = [{ id: 'tr', date: '2026-03-02', amountCents: 4000, fromAccountId: 'bank', toAccountId: 'bank' }];
  return d;
}

test('summarizeByPurpose summiert Kinder über den Zweck der Eltern', () => {
  const res = summarizeByPurpose(purposeData(), { month: '2026-03' });
  assert.deepEqual(res[0], { code: '01', name: 'Nahrungsmittel & alkoholfreie Getränke', totalCents: 1500, count: 2 });
});

test('Ausgabe ohne Zweck landet in "Ohne Zweck"', () => {
  const res = summarizeByPurpose(purposeData(), { month: '2026-03' });
  assert.deepEqual(res[1], { code: null, name: 'Ohne Zweck', totalCents: 500, count: 1 });
});

test('Einnahmen und Umbuchungen zählen nicht', () => {
  const res = summarizeByPurpose(purposeData(), { month: '2026-03' });
  assert.equal(res.reduce((s, r) => s + r.totalCents, 0), 2000);
  assert.equal(res.reduce((s, r) => s + r.count, 0), 3);
});

test('Belegbuchung mit mehreren Positionsgruppen zählt je Buchung nach deren Kategorie', () => {
  const d = purposeData();
  d.ledger.transactions = [
    { id: 'r1', date: '2026-03-07', type: 'expense', amountCents: 800, accountId: 'bank', categoryId: 'super' },
    { id: 'r2', date: '2026-03-07', type: 'expense', amountCents: 450, accountId: 'bank', categoryId: 'sonst' },
  ];
  const res = summarizeByPurpose(d, { asOfDate: '2026-03-10' });
  assert.deepEqual(res.map(r => [r.code, r.totalCents, r.count]), [['01', 800, 1], [null, 450, 1]]);
  assert.throws(() => summarizeByPurpose(d, {}), RangeError);
});

test('summarizeByStoreType: Ort ueber placeId, Beleg-Haendler, Unbekannt, nur Ausgaben des Monats', () => {
  const d = createEmptyDesktopData();
  d.ledger.accounts = [{ id: 'bank', name: 'Bank', startBalanceCents: 0 }];
  d.catalog = {
    storeTypes: [], storeTypeDefaults: [], products: [],
    merchants: [
      { id: 'm1', name: 'Bäcker Schmidt', storeTypeId: 'bakery', aliases: [], placeIds: ['p1'] },
      { id: 'm2', name: 'Lidl', storeTypeId: 'discounter', aliases: [] },
    ],
  };
  const tx = (id, amountCents, extra = {}) => ({ id, date: '2026-03-05', type: 'expense', amountCents, accountId: 'bank', categoryId: 'c', ...extra });
  d.ledger.transactions = [
    tx('a', 300, { place: { id: 'p1', name: 'Irgendwas' } }),
    tx('b', 1200),
    tx('c', 500, { place: { id: 'p2', name: 'Lidl' } }),
    tx('d', 900, { type: 'income' }),
    tx('e', 700, { date: '2026-02-05' }),
  ];
  d.receipts = [{ id: 'r1', merchantId: 'm2', positions: [{ transactionId: 'b' }] }];
  const rows = summarizeByStoreType(d, { month: '2026-03' });
  assert.deepEqual(rows.map(r => [r.storeTypeId, r.name, r.totalCents, r.count]), [
    ['discounter', 'Discounter', 1700, 2],
    ['bakery', 'Bäckerei', 300, 1],
  ]);
  d.ledger.transactions.push(tx('f', 100));
  const withUnknown = summarizeByStoreType(d, { month: '2026-03' });
  assert.deepEqual(withUnknown.at(-1), { storeTypeId: null, name: 'Unbekannt', totalCents: 100, count: 1 });
  assert.throws(() => summarizeByStoreType(d, {}), RangeError);
});
