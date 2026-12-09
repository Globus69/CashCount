import test from 'node:test';
import assert from 'node:assert/strict';
import { linkedNetExpenses, refundAdjustments, unlinkedIncomeCents, validateRefundLinks } from '../core/refunds.mjs';
import { calculateBudgetMonth } from '../core/budgets.mjs';

const tx = (id, type, date, amountCents, categoryId = type === 'expense' ? 'cat-old' : 'income-cat') =>
  ({ id, type, date, amountCents, categoryId, accountId: 'account-a' });
const link = (id, expenseTransactionId, refundTransactionId, amountCents) =>
  ({ id, expenseTransactionId, refundTransactionId, amountCents });

test('same-month partial refund is opt-in; regular income is excluded and ledger stays unchanged', () => {
  const transactions = [tx('expense', 'expense', '2026-03-05', 12_000),
    tx('refund', 'income', '2026-03-10', 5_000), tx('salary', 'income', '2026-03-20', 90_000)];
  const refunds = [link('r1', 'expense', 'refund', 3_000)];
  const before = structuredClone({ transactions, refunds });
  assert.deepEqual(linkedNetExpenses({ transactions, refundLinks: refunds, month: '2026-03' }),
    { month: '2026-03', grossCents: 12_000, linkedRefundCents: 0, netCents: 12_000, adjustments: null });
  const net = linkedNetExpenses({ transactions, refundLinks: refunds, month: '2026-03', includeLinkedRefunds: true });
  assert.equal(net.grossCents, 12_000);
  assert.equal(net.linkedRefundCents, 3_000);
  assert.equal(net.netCents, 9_000);
  assert.equal(unlinkedIncomeCents({ transactions, refundLinks: refunds, incomeTransactionId: 'refund' }), 2_000);
  assert.equal(unlinkedIncomeCents({ transactions, refundLinks: refunds, incomeTransactionId: 'salary' }), 90_000);
  assert.deepEqual({ transactions, refunds }, before);
});

test('next-month refund can make linked net expenses negative; original category survives archive and reassignment', () => {
  const transactions = [tx('old-expense', 'expense', '2026-01-31', 8_000, 'archived-cat'),
    tx('later-refund', 'income', '2026-02-01', 5_000), tx('feb-expense', 'expense', '2026-02-04', 1_000, 'new-cat')];
  const refunds = [link('r1', 'old-expense', 'later-refund', 5_000)];
  const calls = [];
  const adjustment = refundAdjustments({ transactions, refundLinks: refunds, month: '2026-02',
    resolveBudgetId: (categoryId, expenseMonth, expenseId) => {
      calls.push([categoryId, expenseMonth, expenseId]);
      return 'old-budget';
    } });
  assert.deepEqual(calls, [['archived-cat', '2026-01', 'old-expense']]);
  assert.equal(adjustment.totalCents, 5_000);
  assert.deepEqual(adjustment.byCategoryCents, { 'archived-cat': 5_000 });
  assert.deepEqual(adjustment.byBudgetCents, { 'old-budget': 5_000 });
  assert.equal(adjustment.entries[0].date, '2026-02-01');
  assert.equal(linkedNetExpenses({ transactions, refundLinks: refunds, month: '2026-01', includeLinkedRefunds: true }).netCents, 8_000);
  assert.equal(linkedNetExpenses({ transactions, refundLinks: refunds, month: '2026-02', includeLinkedRefunds: true }).netCents, -4_000);
  const budgetMonth = calculateBudgetMonth({ month: '2026-02',
    plan: { month: '2026-02', limitCents: 2_000, categoryLimits: [{ categoryId: 'archived-cat', limitCents: 2_000 }] },
    transactions, refundLinks: refunds, includeLinkedRefunds: true });
  assert.equal(budgetMonth.grossActualCents, 1_000);
  assert.equal(budgetMonth.refundCents, 5_000);
  assert.equal(budgetMonth.actualCents, -4_000);
  assert.equal(budgetMonth.restCents, 6_000);
  assert.equal(budgetMonth.categories['archived-cat'].actualCents, -5_000);
});

test('multiple partial payments stop at original amount and cannot double count income', () => {
  const transactions = [tx('expense', 'expense', '2026-01-01', 10_000),
    tx('refund-a', 'income', '2026-01-02', 4_000), tx('refund-b', 'income', '2026-02-02', 7_000)];
  const refunds = [link('r1', 'expense', 'refund-a', 4_000), link('r2', 'expense', 'refund-b', 6_000)];
  assert.equal(validateRefundLinks({ transactions, refundLinks: refunds }).length, 2);
  assert.equal(refundAdjustments({ transactions, refundLinks: refunds, month: '2026-01' }).totalCents, 4_000);
  assert.equal(refundAdjustments({ transactions, refundLinks: refunds, month: '2026-02' }).totalCents, 6_000);
  assert.equal(unlinkedIncomeCents({ transactions, refundLinks: refunds, incomeTransactionId: 'refund-b' }), 1_000);
  assert.throws(() => validateRefundLinks({ transactions, refundLinks: [...refunds, link('r3', 'expense', 'refund-b', 1)] }), /exceed expense/);
  const secondExpense = tx('expense-2', 'expense', '2026-01-03', 1_000);
  assert.throws(() => validateRefundLinks({ transactions: [...transactions, secondExpense],
    refundLinks: [...refunds, link('r3', 'expense-2', 'refund-b', 1_001)] }), /exceed income/);
});

test('deleted expense, changed transaction type, duplicate IDs and invalid amounts fail visibly', () => {
  const transactions = [tx('expense', 'expense', '2026-03-01', 500), tx('refund', 'income', '2026-03-02', 500)];
  const refunds = [link('r1', 'expense', 'refund', 500)];
  assert.throws(() => validateRefundLinks({ transactions: transactions.slice(1), refundLinks: refunds }), /missing expense/);
  assert.throws(() => validateRefundLinks({ transactions: [{ ...transactions[0], type: 'income' }, transactions[1]], refundLinks: refunds }), /not an expense/);
  assert.throws(() => validateRefundLinks({ transactions: [transactions[0], { ...transactions[1], type: 'expense' }], refundLinks: refunds }), /not income/);
  assert.throws(() => validateRefundLinks({ transactions, refundLinks: [refunds[0], { ...refunds[0] }] }), /duplicate link ID/);
  assert.throws(() => validateRefundLinks({ transactions: [...transactions, transactions[0]], refundLinks: refunds }), /duplicate transaction ID/);
  for (const amountCents of [0, -1, 0.1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validateRefundLinks({ transactions, refundLinks: [{ ...refunds[0], amountCents }] }), /positive safe cent integer/);
  }
  assert.throws(() => validateRefundLinks({ transactions: [{ ...transactions[0], date: '2026-02-30' }, transactions[1]], refundLinks: refunds }), /calendar date/);
  assert.throws(() => refundAdjustments({ transactions, refundLinks: refunds, month: '2026-13' }), /month/);
});
