import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { calculateBudgetHistory, calculateBudgetMonth } from '../../core/budgets.mjs';
import { summarizeEnvelopes } from '../../core/envelopes.mjs';
import { estimateFreeToUse, forecastDesktop } from '../../core/forecast.mjs';
import { normalizeDesktopData } from '../../core/model.mjs';
import { refundAdjustments } from '../../core/refunds.mjs';
import { baseline, desktopSnapshot, IDS } from '../integration/fixtures.mjs';

const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const expense = (id, date, amountCents, categoryId = IDS.food, accountId = IDS.cash) =>
  ({ id, date, amountCents, categoryId, accountId, type: 'expense' });
const income = (id, date, amountCents) =>
  ({ id, date, amountCents, categoryId: IDS.salary, accountId: IDS.bank, type: 'income' });
const plan = (month, limitCents, categoryLimits = []) => ({ month, limitCents, categoryLimits });

test('budget equality: all accounts and unplanned categories count once; zero differs from absent', () => {
  const data = normalizeDesktopData(desktopSnapshot());
  const ledgerHash = digest(data.ledger);
  const march = calculateBudgetMonth({
    month: '2026-03', plan: plan('2026-03', 100_000, [
      { categoryId: IDS.food, limitCents: 30_000 },
      { categoryId: IDS.mobility, limitCents: 20_000 },
    ]), transactions: data.ledger.transactions,
  });
  const manuallyBooked = 26_000 + 23_000 + 10_000;
  assert.equal(march.grossActualCents, manuallyBooked);
  assert.equal(march.restCents + march.grossActualCents, 100_000);
  assert.equal(march.categories[IDS.food].restCents + 26_000, 30_000);
  assert.equal(march.categories[IDS.mobility].restCents + 23_000, 20_000);
  assert.equal(march.categories[IDS.other].limitCents, null);
  const missing = calculateBudgetMonth({ month: '2026-03', transactions: data.ledger.transactions });
  const zero = calculateBudgetMonth({ month: '2026-03', plan: plan('2026-03', 0), transactions: data.ledger.transactions });
  assert.equal(missing.restCents, null);
  assert.equal(zero.restCents, -manuallyBooked);
  assert.equal(digest(data.ledger), ledgerHash);
  assert.equal(digest(baseline), ledgerHash);
});

test('gap month breaks carry chain; historical edit recalculates downstream without changing plans', () => {
  const months = [plan('2026-01', 10_000), plan('2026-03', 8_000), plan('2026-04', 6_000)];
  const carryovers = [{ month: '2026-03', mode: 'signed' }, { month: '2026-04', mode: 'signed' }];
  const original = [expense('jan', '2026-01-31', 4_000), expense('mar', '2026-03-10', 3_000)];
  const before = structuredClone({ months, carryovers, original });
  const rows = calculateBudgetHistory({ months, carryovers, transactions: original });
  assert.deepEqual(rows.map((row) => row.restCents), [6_000, 5_000, 11_000]);
  assert.equal(rows[1].carryInCents, 0); // February has no plan: January's 6,000 cannot jump to March.
  const corrected = original.map((tx) => tx.id === 'mar' ? { ...tx, date: '2026-01-30' } : tx);
  const after = calculateBudgetHistory({ months, carryovers, transactions: corrected });
  assert.deepEqual(after.map((row) => row.restCents), [3_000, 8_000, 14_000]);
  assert.deepEqual({ months, carryovers, original }, before);
});

test('refund is credited only in receipt month and only by its explicit linked amount', () => {
  const transactions = [expense('old-expense', '2026-01-31', 8_000, IDS.insurance),
    income('partial-refund', '2026-02-01', 6_000), income('ordinary-income', '2026-02-02', 20_000),
    expense('feb-expense', '2026-02-03', 1_000, IDS.other)];
  const refundLinks = [{ id: 'refund-link', expenseTransactionId: 'old-expense', refundTransactionId: 'partial-refund', amountCents: 5_000 }];
  const before = structuredClone({ transactions, refundLinks });
  const january = calculateBudgetMonth({ month: '2026-01', plan: plan('2026-01', 10_000), transactions, refundLinks, includeLinkedRefunds: true });
  const februaryGross = calculateBudgetMonth({ month: '2026-02', plan: plan('2026-02', 0), transactions, refundLinks });
  const februaryNet = calculateBudgetMonth({ month: '2026-02', plan: plan('2026-02', 0), transactions, refundLinks, includeLinkedRefunds: true });
  assert.equal(january.actualCents, 8_000);
  assert.equal(februaryGross.actualCents, 1_000);
  assert.equal(februaryNet.actualCents, 1_000 - 5_000);
  assert.equal(februaryNet.categories[IDS.insurance].actualCents, -5_000);
  assert.equal(refundAdjustments({ transactions, refundLinks, month: '2026-02' }).totalCents, 5_000);
  assert.deepEqual({ transactions, refundLinks }, before);
});

test('forecast starts at booked as-of balance, subtracts only an open plan portion, and conserves transfers', () => {
  const data = normalizeDesktopData(desktopSnapshot());
  data.ledger.transactions = [expense('posted', '2026-03-09', 1_000, IDS.food, IDS.cash),
    expense('future-booking', '2026-03-13', 9_000, IDS.food, IDS.cash)];
  data.ledger.transfers = [{ id: 'booked-transfer', date: '2026-03-10', amountCents: 2_000, fromAccountId: IDS.bank, toAccountId: IDS.cash }];
  data.plans.events = [
    { id: 'planned-food', date: '2026-03-11', type: 'expense', amountCents: 3_000, accountId: IDS.cash, categoryId: IDS.food },
    { id: 'planned-transfer', date: '2026-03-12', type: 'transfer', amountCents: 4_000, fromAccountId: IDS.cash, toAccountId: IDS.bank },
  ];
  data.plans.links = [{ id: 'posted-link', eventId: 'planned-food', transactionId: 'posted', amountCents: 1_000 }];
  const validated = normalizeDesktopData(data);
  const snapshotHash = digest(validated);
  const result = forecastDesktop(validated, { asOf: '2026-03-10', days: 3 });
  const openingTotal = 100_000 + 200_000 + 30_000 + 50_000 - 1_000;
  assert.equal(result.rows[0].totalCents, openingTotal);
  assert.equal(result.rows[1].totalCents, openingTotal - (3_000 - 1_000));
  assert.equal(result.ending.totalCents, openingTotal - (3_000 - 1_000));
  assert.equal(result.ending.accounts[IDS.cash], 100_000 - 1_000 + 2_000 - 2_000 - 4_000);
  assert.equal(result.ending.accounts[IDS.bank], 200_000 - 2_000 + 4_000);
  assert.equal(result.ending.totalCents, Object.values(result.ending.accounts).reduce((a, b) => a + b, 0));
  assert.equal(digest(validated), snapshotHash);
});

test('a booked rule occurrence is already in opening cash and must not be forecast again', () => {
  const data = normalizeDesktopData(desktopSnapshot());
  data.ledger.transactions = [
    { ...expense('rule-posting', '2026-03-30', 5_000, IDS.food, IDS.cash), recurringId: 'monthly-rule', occurrenceDate: '2026-03-31' },
  ];
  data.ledger.transfers = [];
  data.ledger.recurring = [{ id: 'monthly-rule', type: 'expense', amountCents: 5_000,
    accountId: IDS.cash, categoryId: IDS.food, interval: 'monthly', anchorDay: 31,
    startDate: '2026-01-31', active: true }];
  const result = forecastDesktop(normalizeDesktopData(data), { asOf: '2026-03-30', days: 2 });
  assert.equal(result.ending.accounts[IDS.cash], 100_000 - 5_000);
  assert.equal(result.openEvents.find((e) => e.id === 'monthly-rule@2026-03-31').openCents, 0);
});

test('an explicit partial link consumes its linked cents, not the whole booked transaction', () => {
  const data = normalizeDesktopData(desktopSnapshot());
  data.ledger.transactions = [expense('split-posting', '2026-03-10', 1_000)];
  data.ledger.transfers = [];
  data.plans.events = [{ id: 'split-plan', date: '2026-03-11', type: 'expense',
    amountCents: 3_000, accountId: IDS.cash, categoryId: IDS.food }];
  data.plans.links = [{ id: 'split-link', eventId: 'split-plan', transactionId: 'split-posting', amountCents: 500 }];
  const result = forecastDesktop(normalizeDesktopData(data), { asOf: '2026-03-10', days: 2 });
  assert.equal(result.openEvents[0].openCents, 3_000 - 500);
  assert.equal(result.ending.accounts[IDS.cash], 100_000 - 1_000 - 2_500);
});

test('covered envelopes use actual cash once and keep separate purpose reserves distinct', () => {
  const data = normalizeDesktopData(desktopSnapshot());
  data.envelopes.settings = { fundingAccountIds: [IDS.cash, IDS.bank], overdraft: 'reject' };
  data.envelopes.buckets = [{ id: 'food-bucket', name: 'Food', categoryIds: [IDS.food] }];
  data.envelopes.allocations = [{ id: 'food-allocation', month: '2026-03', bucketId: 'food-bucket', amountCents: 30_000 }];
  const snapshot = normalizeDesktopData(data);
  const ledgerHash = digest(snapshot.ledger);
  const value = summarizeEnvelopes(snapshot, { asOfDate: '2026-03-31', otherReservations: [
    { id: 'goal-a-reserve', purposeId: 'goal-a', amountCents: 40_000 },
    { id: 'goal-b-reserve', purposeId: 'goal-b', amountCents: 20_000 },
  ] });
  const cash = 100_000 + 200_000 - 26_000 - 23_000 + 5_000; // Transfer is internal to the selected pool.
  const foodRemainder = 30_000 - 26_000;
  assert.equal(value.balanceCents, cash);
  assert.equal(value.envelopes[0].spentCents, 26_000);
  assert.equal(value.envelopes[0].remainingCents, foodRemainder);
  assert.equal(value.reservedCents, foodRemainder + 40_000 + 20_000);
  assert.equal(value.unassignedCents + value.reservedCents, cash);
  assert.equal(digest(snapshot.ledger), ledgerHash);
});

test('forecast reserves for multiple purposes subtract only the unplanned remainder of each', () => {
  const data = normalizeDesktopData(desktopSnapshot());
  data.ledger.transactions = [];
  data.ledger.transfers = [];
  data.plans.events = [
    { id: 'goal-a-payment', date: '2026-03-11', type: 'expense', amountCents: 6_000, accountId: IDS.cash, categoryId: IDS.food, purposeId: 'goal-a' },
    { id: 'goal-b-payment', date: '2026-03-11', type: 'expense', amountCents: 2_000, accountId: IDS.bank, categoryId: IDS.other, purposeId: 'goal-b' },
  ];
  const result = forecastDesktop(normalizeDesktopData(data), { asOf: '2026-03-10', days: 2 });
  const totalStart = 100_000 + 200_000 + 30_000 + 50_000;
  assert.equal(result.ending.totalCents, totalStart - 6_000 - 2_000);
  const available = estimateFreeToUse(result, [
    { purposeId: 'goal-a', amountCents: 7_000 },
    { purposeId: 'goal-b', amountCents: 2_000 },
    { purposeId: 'goal-c', amountCents: 3_000 },
  ]);
  assert.equal(available.additionalReserveCents, 1_000 + 0 + 3_000);
  assert.equal(available.estimatedCents, totalStart - 6_000 - 2_000 - 4_000);
});
