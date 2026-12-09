import test from 'node:test';
import assert from 'node:assert/strict';
import { computePlanningAids, monthSeries, summarizeStatistics } from '../core/analytics.mjs';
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
