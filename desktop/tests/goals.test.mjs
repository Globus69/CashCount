import test from 'node:test';
import assert from 'node:assert/strict';
import {
  annualCostSchedule, distributeMonthlyCents, summarizeGoal, summarizeGoals, assertUniqueGoalPurposes,
  summarizeDesktopGoals,
} from '../core/goals.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';

const goal = Object.freeze({ id: 'g-insurance', purposeId: 'p-insurance', targetCents: 60_000, targetDate: '2027-06-30' });
const base = () => ({ goal, asOfMonth: '2027-01' });

test('annual cost is exactly twelve planned cent installments', () => {
  assert.equal(annualCostSchedule(60_000, '2027-01').length, 12);
  assert.deepEqual(annualCostSchedule(60_000, '2027-01').map(row => row.plannedCents), Array(12).fill(5_000));
  const odd = annualCostSchedule(10_001, '2027-01');
  assert.equal(odd.reduce((sum, row) => sum + row.plannedCents, 0), 10_001);
  assert.equal(odd.at(-1).plannedCents, 838);
  assert.deepEqual(annualCostSchedule(100, '2026-12').map(row => row.plannedCents),
    [...Array(11).fill(8), 12]);
});

test('explicit local day separates real coverage and payments from the monthly plan', () => {
  const raw = createEmptyDesktopData();
  raw.ledger.accounts.push({ id: 'bank', name: 'Synthetische Bank', startBalanceCents: 0 });
  raw.ledger.categories.push({ id: 'income', name: 'Einnahme', type: 'income' },
    { id: 'cost', name: 'Kosten', type: 'expense' });
  raw.goals.push({ id: 'goal', name: 'Jahresziel', targetCents: 8_000,
    monthlyContributionCents: 666, dueDate: '2027-01-31' });
  raw.envelopes.settings = { fundingAccountIds: ['bank'], overdraft: 'reject' };
  raw.envelopes.buckets.push({ id: 'bucket', name: 'Rücklage', categoryIds: ['cost'], goalId: 'goal' });
  raw.envelopes.allocations.push({ id: 'allocation', month: '2026-12', bucketId: 'bucket', amountCents: 8_000 });
  raw.ledger.transactions.push({ id: 'future-income', date: '2026-12-20', type: 'income',
    amountCents: 10_000, accountId: 'bank', categoryId: 'income' });
  const snapshot = normalizeDesktopData(raw);
  const before = structuredClone(snapshot);
  const today = summarizeDesktopGoals(snapshot, { asOfMonth: '2026-12', asOfDate: '2026-12-09' });
  const monthEnd = summarizeDesktopGoals(snapshot, { asOfMonth: '2026-12' });
  assert.equal(today.items[0].financedCents, 0);
  assert.equal(today.items[0].fundingStatus, 'ungedeckt');
  assert.equal(monthEnd.items[0].financedCents, 8_000);
  assert.equal(monthEnd.items[0].fundingStatus, 'gedeckt');
  assert.equal(today.items[0].monthlyRateCents, monthEnd.items[0].monthlyRateCents);
  assert.deepEqual(snapshot, before);

  raw.ledger.accounts[0].startBalanceCents = 10_000;
  raw.ledger.transactions = [{ id: 'future-expense', date: '2026-12-20', type: 'expense',
    amountCents: 9_000, accountId: 'bank', categoryId: 'cost', purposeId: 'goal' }];
  const expenseSnapshot = normalizeDesktopData(raw);
  const beforeExpense = summarizeDesktopGoals(expenseSnapshot, { asOfMonth: '2026-12', asOfDate: '2026-12-09' });
  const onExpense = summarizeDesktopGoals(expenseSnapshot, { asOfMonth: '2026-12', asOfDate: '2026-12-20' });
  assert.equal(beforeExpense.items[0].paidCents, 0);
  assert.equal(beforeExpense.items[0].financedCents, 8_000);
  assert.equal(onExpense.items[0].paidCents, 9_000);
  assert.equal(onExpense.items[0].financedCents, 0);
  assert.throws(() => summarizeDesktopGoals(expenseSnapshot,
    { asOfMonth: '2026-12', asOfDate: '2026-12-32' }), /real calendar day/);
});

test('local day cutoff includes the day itself across month and leap-day boundaries', () => {
  const raw = createEmptyDesktopData();
  raw.ledger.accounts.push({ id: 'bank', name: 'Synthetische Bank', startBalanceCents: 2_000 });
  raw.ledger.categories.push({ id: 'cost', name: 'Kosten', type: 'expense' });
  raw.goals.push({ id: 'goal', name: 'Jahresziel', targetCents: 1_000,
    monthlyContributionCents: 83, assignments: [] });
  raw.ledger.transactions.push(
    { id: 'leap', date: '2024-02-29', type: 'expense', amountCents: 200,
      accountId: 'bank', categoryId: 'cost', purposeId: 'goal' },
    { id: 'march', date: '2024-03-01', type: 'expense', amountCents: 300,
      accountId: 'bank', categoryId: 'cost', purposeId: 'goal' });
  const snapshot = normalizeDesktopData(raw);
  const paid = (asOfMonth, asOfDate) => summarizeDesktopGoals(snapshot, { asOfMonth, asOfDate }).items[0].paidCents;
  assert.equal(paid('2024-02', '2024-02-28'), 0);
  assert.equal(paid('2024-02', '2024-02-29'), 200);
  assert.equal(paid('2024-03', '2024-03-01'), 500);
  assert.equal(paid('2024-02', '2024-03-01'), 200);
  assert.equal(summarizeDesktopGoals(snapshot, { asOfMonth: '2024-02' }).items[0].paidCents, 200);
  assert.throws(() => paid('2024-02', '2024-02-30'), /real calendar day/);
});

test('six months to due date and cent remainder in last month', () => {
  const result = summarizeGoal(base());
  assert.equal(result.remainingMonths, 6);
  assert.equal(result.monthlyRateCents, 10_000);
  assert.equal(result.monthlyPlan.at(-1).month, '2027-06');
  assert.deepEqual(distributeMonthlyCents(10_001, '2027-01', 6).map(row => row.plannedCents), [1666, 1666, 1666, 1666, 1666, 1671]);
});

test('partial payment reduces open obligation once; category plan and event share purpose', () => {
  const tx = Object.freeze({ id: 'tx-1', purposeId: goal.purposeId, type: 'expense', amountCents: 20_000, date: '2027-01-12' });
  const transactions = Object.freeze([tx]);
  const result = summarizeGoal({
    ...base(), transactions,
    categoryPlans: [{ purposeId: goal.purposeId, month: '2027-01', plannedCents: 10_000 }],
    plannedEvents: [{ purposeId: goal.purposeId, date: goal.targetDate, amountCents: 60_000 }],
  });
  assert.equal(result.paidCents, 20_000);
  assert.equal(result.openCents, 40_000);
  assert.equal(result.freeUseDeductionCents, 40_000);
  assert.equal(result.monthlyFrameworkBurdenCents, result.monthlyRateCents);
  assert.equal(result.linkedCategoryPlanCount, 1);
  assert.equal(result.linkedPlannedEventCount, 1);
  assert.equal(result.fundingStatus, 'ungedeckt');
  assert.deepEqual(transactions, [tx]);
});

test('overpayment does not make the remaining obligation negative', () => {
  const result = summarizeGoal({ ...base(), transactions: [
    { id: 'tx-over', purposeId: goal.purposeId, type: 'expense', amountCents: 70_000, date: '2027-01-12' },
  ] });
  assert.equal(result.paidCents, 70_000);
  assert.equal(result.openCents, 0);
  assert.equal(result.toPlanCents, 0);
  assert.equal(result.freeUseDeductionCents, 0);
});

test('past target stays overdue and does not invent an installment', () => {
  const result = summarizeGoal({ ...base(), asOfMonth: '2027-07' });
  assert.equal(result.overdue, true);
  assert.equal(result.monthlyRateCents, null);
  assert.deepEqual(result.monthlyPlan, []);
  assert.equal(result.openCents, 60_000);
});

test('duplicate purpose IDs and payment IDs are rejected', () => {
  assert.throws(() => assertUniqueGoalPurposes([goal, { ...goal, id: 'g-2' }]), /duplicate goal purposeId/);
  const payment = { id: 'tx-1', purposeId: goal.purposeId, type: 'expense', amountCents: 100, date: '2027-01-01' };
  assert.throws(() => summarizeGoal({ ...base(), transactions: [payment, payment] }), /duplicate transaction ID/);
});

test('aggregated purpose is charged once despite duplicate category and event references', () => {
  const result = summarizeGoals({
    goals: [goal], asOfMonth: '2027-01',
    categoryPlans: [
      { purposeId: goal.purposeId, month: '2027-01', plannedCents: 10_000 },
      { purposeId: goal.purposeId, month: '2027-01', plannedCents: 10_000 },
    ],
    plannedEvents: [
      { purposeId: goal.purposeId, date: goal.targetDate, amountCents: 60_000 },
      { purposeId: goal.purposeId, date: goal.targetDate, amountCents: 60_000 },
    ],
  });
  assert.equal(result.monthlyFrameworkBurdenCents, 10_000);
  assert.equal(result.openObligationsCents, 60_000);
  assert.equal(result.fundingStatus, 'ungedeckt');
  assert.throws(() => summarizeGoals({ goals: [goal, { ...goal, id: 'g-copy' }], asOfMonth: '2027-01' }), /duplicate goal purposeId/);
});

test('virtual assignments are planned progress and never invisible real funding', () => {
  const result = summarizeGoal({ ...base(), assignments: [
    { id: 'a-1', goalId: goal.id, month: '2027-01', assignedCents: 10_000 },
    { id: 'a-2', goalId: goal.id, month: '2027-02', assignedCents: 10_000 },
  ] });
  assert.equal(result.assignedCents, 10_000);
  assert.equal(result.plannedProgressCents, 10_000);
  assert.equal(result.openCents, 60_000);
  assert.equal(result.fundingStatus, 'ungedeckt');
  assert.equal(result.financedCents, null);
  assert.equal(result.monthlyRateCents, 8_333);
  assert.equal(result.monthlyPlan.at(-1).plannedCents, 8_335);
});

test('payment after virtual assignment does not count the same cent twice', () => {
  const result = summarizeGoal({ ...base(), assignments: [
    { id: 'a-1', goalId: goal.id, month: '2027-01', assignedCents: 30_000 },
  ], transactions: [
    { id: 'tx-1', purposeId: goal.purposeId, type: 'expense', amountCents: 20_000, date: '2027-01-20' },
  ] });
  assert.equal(result.plannedProgressCents, 30_000);
  assert.equal(result.toPlanCents, 30_000);
  assert.equal(result.openCents, 40_000);
  assert.equal(result.monthlyRateCents, 5_000);
});

test('desktop dueDate shape and invalid money or dates', () => {
  assert.equal(summarizeGoal({ ...base(), goal: { ...goal, targetDate: undefined, dueDate: goal.targetDate } }).remainingMonths, 6);
  assert.throws(() => annualCostSchedule(1.5, '2027-01'), /safe cent integer/);
  assert.throws(() => summarizeGoal({ ...base(), goal: { ...goal, targetDate: '2027-02-30' } }), /real calendar day/);
  assert.throws(() => summarizeGoal({ ...base(), assignments: [
    { id: 'a1', goalId: goal.id, month: '2027-01', assignedCents: Number.MAX_SAFE_INTEGER },
    { id: 'a2', goalId: goal.id, month: '2027-01', assignedCents: 1 },
  ] }), /safe integer range/);
});

test('canonical normalization roundtrip preserves purpose and virtual assignments', () => {
  const raw = createEmptyDesktopData();
  raw.goals.push({ id: 'g', name: 'Versicherung', targetCents: 60000, monthlyContributionCents: 5000,
    dueDate: '2027-06-30', assignments: [{ id: 'a', month: '2027-01', assignedCents: 10000 }] });
  const normalized = normalizeDesktopData(raw);
  assert.equal(normalized.goals[0].purposeId, 'g');
  assert.deepEqual(normalizeDesktopData(normalized), normalized);
  const report = summarizeDesktopGoals(normalized, { asOfMonth: '2027-01' });
  assert.equal(report.items[0].assignedCents, 10000);
  assert.equal(report.items[0].openCents, 60000);
  assert.equal(report.items[0].financedCents, 0);
  assert.equal(report.fundingStatus, 'ungedeckt');
  assert.equal(report.items[0].monthlyRateCents, 8333);
  assert.equal(report.items[0].monthlyPlan.at(-1).plannedCents, 8335);
});

test('linked actual consumes one purpose exactly once, including a partial link', () => {
  const raw = createEmptyDesktopData();
  raw.ledger.accounts.push({ id: 'bank', name: 'Testbank', startBalanceCents: 100000 });
  raw.ledger.categories.push({ id: 'insurance', name: 'Versicherung', type: 'expense' });
  raw.ledger.transactions.push({ id: 'paid', type: 'expense', date: '2027-01-15', amountCents: 20000,
    accountId: 'bank', categoryId: 'insurance', purposeId: 'p' });
  raw.goals.push({ id: 'g', purposeId: 'p', name: 'Versicherung', targetCents: 60000,
    monthlyContributionCents: 5000, dueDate: '2027-06-30', categoryId: 'insurance',
    assignments: [{ id: 'a', month: '2027-01', assignedCents: 30000 }] });
  raw.budget.months.push({ month: '2027-01', limitCents: 100000,
    categoryLimits: [{ categoryId: 'insurance', purposeId: 'p', limitCents: 5000 }] });
  raw.plans.events.push({ id: 'planned', type: 'expense', date: '2027-06-30', amountCents: 60000,
    accountId: 'bank', categoryId: 'insurance', goalId: 'g', purposeId: 'p' });
  raw.plans.links.push({ id: 'link', eventId: 'planned', transactionId: 'paid', amountCents: 20000 });
  const snapshot = normalizeDesktopData(raw);
  const before = structuredClone(snapshot);
  const report = summarizeDesktopGoals(snapshot, { asOfMonth: '2027-01' });
  assert.equal(report.items[0].paidCents, 20000);
  assert.equal(report.items[0].plannedProgressCents, 30000);
  assert.equal(report.items[0].toPlanCents, 30000);
  assert.equal(report.monthlyFrameworkBurdenCents, 5000);
  assert.equal(report.items[0].linkedCategoryPlanCount, 1);
  assert.equal(report.items[0].linkedPlannedEventCount, 1);
  assert.deepEqual(snapshot, before);
  delete raw.ledger.transactions[0].purposeId;
  raw.plans.links[0].amountCents = 10000;
  const partial = summarizeDesktopGoals(normalizeDesktopData(raw), { asOfMonth: '2027-01' });
  assert.equal(partial.items[0].paidCents, 10000);
});

test('only an explicitly linked, verified envelope covers an open goal', () => {
  const raw = createEmptyDesktopData();
  raw.ledger.accounts.push({ id: 'bank', name: 'Testbank', startBalanceCents: 100000 });
  raw.ledger.categories.push({ id: 'insurance', name: 'Versicherung', type: 'expense' });
  raw.goals.push({ id: 'g', name: 'Versicherung', targetCents: 60000,
    monthlyContributionCents: 5000, dueDate: '2027-06-30', categoryId: 'insurance',
    assignments: [{ id: 'assigned', month: '2027-01', assignedCents: 30000 }] });
  raw.envelopes.settings = { fundingAccountIds: ['bank'], overdraft: 'reject' };
  raw.envelopes.buckets.push({ id: 'bucket', name: 'Testumschlag', categoryIds: ['insurance'], goalId: 'g' });
  raw.envelopes.allocations.push({ id: 'allocation', month: '2027-01', bucketId: 'bucket', amountCents: 30000 });
  const result = summarizeDesktopGoals(normalizeDesktopData(raw), { asOfMonth: '2027-01' });
  assert.equal(result.items[0].financedCents, 30000);
  assert.equal(result.items[0].unfundedPlannedCents, 0);
  raw.envelopes.settings.fundingAccountIds = ['bank'];
  raw.ledger.accounts[0].startBalanceCents = 10000;
  const shortfall = summarizeDesktopGoals(normalizeDesktopData(raw), { asOfMonth: '2027-01' });
  assert.equal(shortfall.items[0].financedCents, 0);
  assert.equal(shortfall.items[0].unfundedPlannedCents, 30000);
});

test('a linked real reserve covers an open goal without virtual assignments and falls after one booked payment', () => {
  const raw = createEmptyDesktopData();
  raw.ledger.accounts.push({ id: 'bank', name: 'Synthetische Bank', startBalanceCents: 100_000 });
  raw.ledger.categories.push({ id: 'cost', name: 'Jahreskosten', type: 'expense' });
  raw.goals.push({ id: 'goal', purposeId: 'purpose', name: 'Jahreskosten', targetCents: 60_000,
    monthlyContributionCents: 3_000, categoryId: 'cost' });
  raw.envelopes.settings = { fundingAccountIds: ['bank'], overdraft: 'reject' };
  raw.envelopes.buckets.push({ id: 'bucket', name: 'Rücklage', categoryIds: ['cost'], goalId: 'goal' });
  raw.envelopes.allocations.push({ id: 'real', month: '2027-01', bucketId: 'bucket', amountCents: 60_000 });
  const initial = summarizeDesktopGoals(normalizeDesktopData(raw), { asOfMonth: '2027-01' }).items[0];
  assert.equal(initial.assignedCents, 0);
  assert.equal(initial.financedCents, 60_000);
  assert.equal(initial.freeUseDeductionCents, 0);
  raw.goals[0].targetCents = 30_000;
  assert.equal(summarizeDesktopGoals(normalizeDesktopData(raw), { asOfMonth: '2027-01' }).items[0].financedCents, 30_000);
  raw.goals[0].targetCents = 60_000;
  raw.ledger.transactions.push({ id: 'payment', date: '2027-01-20', type: 'expense', amountCents: 20_000,
    accountId: 'bank', categoryId: 'cost', purposeId: 'purpose' });
  const paid = summarizeDesktopGoals(normalizeDesktopData(raw), { asOfMonth: '2027-01' }).items[0];
  assert.equal(paid.paidCents, 20_000);
  assert.equal(paid.openCents, 40_000);
  assert.equal(paid.financedCents, 40_000);
  assert.equal(paid.freeUseDeductionCents, 0);
});
