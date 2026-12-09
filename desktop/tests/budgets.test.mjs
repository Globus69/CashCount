import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertDate, assertMonth, calculateBudgetMonth, calculateBudgetHistory,
  copyBudgetPlan, copyBudgetTemplate, nextMonth,
} from '../core/budgets.mjs';

const tx = (id, date, amountCents, categoryId = 'food', type = 'expense') =>
  ({ id, date, amountCents, categoryId, type, accountId: 'synthetic-account' });
const plan = (month, limitCents, categoryLimits = []) => ({ month, limitCents, categoryLimits });
const limit = (categoryId, limitCents) => ({ categoryId, limitCents });

test('all booked expenses count once, including unbudgeted categories and accounts', () => {
  const transactions = [
    tx('a', '2026-03-01', 26000), tx('b', '2026-03-31', 23000, 'travel'),
    tx('c', '2026-03-15', 10000, 'other'), tx('d', '2026-03-16', 5000, 'salary', 'income'),
    tx('e', '2026-04-01', 999, 'food'),
  ];
  transactions[2].accountId = 'other-synthetic-account';
  const before = structuredClone(transactions);
  const result = calculateBudgetMonth({ month: '2026-03', plan: plan('2026-03', 100000, [limit('food', 30000), limit('travel', 20000)]), transactions });
  assert.equal(result.grossActualCents, 59000);
  assert.equal(result.actualCents, 59000);
  assert.equal(result.restCents, 41000);
  assert.equal(result.categories.food.restCents, 4000);
  assert.equal(result.categories.travel.restCents, -3000);
  assert.equal(result.categories.travel.exceededCents, 3000);
  assert.equal(result.categories.other.actualCents, 10000);
  assert.equal(result.categories.other.restCents, null);
  assert.deepEqual(transactions, before);
});

test('missing limit differs from zero and negative rests survive', () => {
  const transactions = [tx('a', '2026-01-10', 1)];
  const missing = calculateBudgetMonth({ month: '2026-01', transactions });
  assert.equal(missing.restCents, null);
  assert.equal(missing.actualCents, 1);
  assert.equal(missing.categories.food.restCents, null);
  const zero = calculateBudgetMonth({ month: '2026-01', transactions, plan: plan('2026-01', 0, [limit('food', 0)]) });
  assert.equal(zero.restCents, -1);
  assert.equal(zero.categories.food.restCents, -1);
  assert.equal(zero.exceededCents, 1);
});

test('copy is deliberate and deep enough to edit without changing history', () => {
  const original = plan('2026-01', 100, [limit('food', 50)]);
  const copied = copyBudgetPlan(original, '2026-02');
  copied.categoryLimits[0].limitCents = 70;
  assert.equal(original.categoryLimits[0].limitCents, 50);
  assert.equal(copied.month, '2026-02');
  assert.deepEqual(copyBudgetTemplate({ id: 'template', name: 'Synthetisch', limitCents: 0, categoryLimits: [] }, '2026-03'),
    { month: '2026-03', limitCents: 0, categoryLimits: [], templateId: 'template' });
  assert.equal(calculateBudgetMonth({ month: '2026-02', transactions: [] }).limitCents, null);
});

test('carryover is opt-in per incoming month: off, positive and signed', () => {
  const months = [plan('2026-01', 100), plan('2026-02', 100), plan('2026-03', 100)];
  const transactions = [tx('a', '2026-01-01', 120), tx('b', '2026-02-01', 20)];
  const off = calculateBudgetHistory({ months, transactions });
  assert.deepEqual(off.map((row) => row.restCents), [-20, 80, 100]);
  const positive = calculateBudgetHistory({ months, transactions, carryovers: [{ month: '2026-02', mode: 'positive' }, { month: '2026-03', mode: 'positive' }] });
  assert.deepEqual(positive.map((row) => row.restCents), [-20, 80, 180]);
  const signed = calculateBudgetHistory({ months, transactions, carryovers: [{ month: '2026-02', mode: 'signed' }, { month: '2026-03', mode: 'signed' }] });
  assert.deepEqual(signed.map((row) => row.restCents), [-20, 60, 160]);
  assert.equal(signed[1].carryInCents, -20);
});

test('category plans only split the monthly view and never consume budget twice', () => {
  const months = [plan('2026-03', 500, [limit('food', 400), limit('travel', 400)])];
  const carryovers = [{ month: '2026-03', mode: 'off' }];
  const transactions = [tx('one', '2026-03-01', 100), tx('two', '2026-03-02', 200, 'travel')];
  const before = structuredClone({ months, carryovers, transactions });
  const [result] = calculateBudgetHistory({ months, carryovers, transactions });
  assert.equal(result.actualCents, 300);
  assert.equal(result.restCents, 200);
  assert.equal(result.categories.food.actualCents + result.categories.travel.actualCents, 300);
  assert.deepEqual({ months, carryovers, transactions }, before);
});

test('backdated edits and deletion recalculate the historical chain', () => {
  const months = [plan('2026-01', 20000, [limit('food', 20000)]), plan('2026-02', 15000, [limit('food', 15000)])];
  const carryovers = [{ month: '2026-02', mode: 'signed' }];
  const initial = [tx('jan', '2026-01-10', 22000), tx('feb', '2026-02-10', 9000)];
  const first = calculateBudgetHistory({ months, carryovers, transactions: initial });
  assert.deepEqual(first.map((row) => row.restCents), [-2000, 4000]);
  const changed = [...initial, tx('late', '2026-01-31', 1000)];
  assert.deepEqual(calculateBudgetHistory({ months, carryovers, transactions: changed }).map((row) => row.restCents), [-3000, 3000]);
  const moved = changed.map((entry) => entry.id === 'late' ? { ...entry, date: '2026-02-01' } : entry);
  assert.deepEqual(calculateBudgetHistory({ months, carryovers, transactions: moved }).map((row) => row.restCents), [-2000, 3000]);
  assert.deepEqual(calculateBudgetHistory({ months, carryovers, transactions: initial.filter((entry) => entry.id !== 'jan') }).map((row) => row.restCents), [20000, 26000]);
});

test('category carry follows the same explicit incoming rule', () => {
  const months = [plan('2026-01', 100, [limit('food', 50)]), plan('2026-02', 100, [limit('food', 50)])];
  const transactions = [tx('jan', '2026-01-15', 60)];
  const positive = calculateBudgetHistory({ months, transactions, carryovers: [{ month: '2026-02', mode: 'positive' }] });
  assert.equal(positive[1].carryInCents, 40);
  assert.equal(positive[1].categories.food.carryInCents, 0);
  const signed = calculateBudgetHistory({ months, transactions, carryovers: [{ month: '2026-02', mode: 'signed' }] });
  assert.equal(signed[1].carryInCents, 40);
  assert.equal(signed[1].categories.food.carryInCents, -10);
  assert.equal(signed[1].categories.food.restCents, 40);
});

test('archive history is preserved and a missing intervening plan stops rollover', () => {
  const months = [plan('2026-01', 100, [limit('old-id', 100)]), plan('2026-03', 100, [limit('new-id', 100)])];
  const transactions = [tx('historical', '2026-01-31', 40, 'old-id')];
  const result = calculateBudgetHistory({ months, transactions, carryovers: [{ month: '2026-03', mode: 'signed' }] });
  assert.equal(result[0].categories['old-id'].actualCents, 40);
  assert.equal(result[1].carryInCents, 0);
  assert.equal(result[1].categories['old-id'], undefined);
});

test('linked refunds affect only an explicitly requested net view', () => {
  const transactions = [tx('expense', '2026-01-10', 1000), tx('refund', '2026-02-01', 400, 'income-cat', 'income'), tx('unlinked', '2026-02-02', 50, 'income-cat', 'income')];
  const refundLinks = [{ id: 'link', expenseTransactionId: 'expense', refundTransactionId: 'refund', amountCents: 400 }];
  const gross = calculateBudgetMonth({ month: '2026-02', plan: plan('2026-02', 0), transactions, refundLinks });
  assert.equal(gross.actualCents, 0);
  const net = calculateBudgetMonth({ month: '2026-02', plan: plan('2026-02', 0), transactions, refundLinks, includeLinkedRefunds: true });
  assert.equal(net.actualCents, -400);
  assert.equal(net.restCents, 400);
  assert.equal(net.categories.food.actualCents, -400);
});

test('calendar and cent errors are explicit, including leap day and overflow', () => {
  assert.equal(assertDate('2028-02-29'), '2028-02-29');
  assert.equal(nextMonth('2026-12'), '2027-01');
  for (const date of ['2026-02-29', '2026-04-31', '0000-01-01', '2026-13-01']) assert.throws(() => assertDate(date), RangeError);
  assert.throws(() => assertMonth('0000-01'), RangeError);
  assert.throws(() => calculateBudgetMonth({ month: '2026-01', transactions: [tx('bad', '2026-01-01', 0)] }), RangeError);
  assert.throws(() => calculateBudgetMonth({ month: '2026-01', transactions: [tx('bad', '2026-01-01', 1.5)] }), RangeError);
  assert.throws(() => calculateBudgetMonth({ month: '2026-01', transactions: [tx('a', '2026-01-01', Number.MAX_SAFE_INTEGER), tx('b', '2026-01-02', 1)] }), RangeError);
  assert.throws(() => calculateBudgetMonth({ month: '2026-01', plan: plan('2026-01', -1) }), RangeError);
  assert.throws(() => calculateBudgetHistory({ months: [plan('2026-01', 1), plan('2026-01', 2)] }), RangeError);
  assert.throws(() => calculateBudgetHistory({ months: [plan('2026-01', 1, [limit('food', 1), limit('food', 2)])] }), RangeError);
  assert.throws(() => calculateBudgetHistory({ months: [plan('2026-01', 1)], carryovers: [{ month: '2026-01', mode: 'unknown' }] }), RangeError);
  assert.throws(() => calculateBudgetHistory({ months: [plan('2026-01', Number.MAX_SAFE_INTEGER), plan('2026-02', 1)], carryovers: [{ month: '2026-02', mode: 'signed' }] }), RangeError);
});
