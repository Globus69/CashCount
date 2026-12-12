import test from 'node:test';
import assert from 'node:assert/strict';
import { fundingBalance, summarizeEnvelopes, allocateToEnvelope, moveEnvelopeFunds } from '../core/envelopes.mjs';
import { normalizeDesktopData } from '../core/model.mjs';

const fixture = () => ({
  budgetDesktopVersion: 1,
  ledger: {
    settings: { defaultAccountId: 'cash' },
    accounts: [
      { id: 'cash', name: 'Cash', startBalanceCents: 10000 },
      { id: 'bank', name: 'Bank', startBalanceCents: 5000 },
      { id: 'debt', name: 'Debt', startBalanceCents: -1000 },
    ],
    categories: [
      { id: 'groceries', name: 'Groceries', type: 'expense' },
      { id: 'housing', name: 'Housing', type: 'expense' },
      { id: 'salary', name: 'Salary', type: 'income' },
    ], recurring: [],
    transactions: [], transfers: [],
  },
  envelopes: {
    settings: { fundingAccountIds: ['cash', 'bank'], overdraft: 'reject' },
    buckets: [
      { id: 'food', name: 'Food', categoryIds: ['groceries'] },
      { id: 'rent', name: 'Rent', categoryIds: ['housing'], archived: true },
    ],
    allocations: [],
  },
  refunds: [],
});

test('explicit account selection, negative and zero money, transfer neutrality', () => {
  const d = fixture();
  assert.equal(summarizeEnvelopes(d).balanceCents, 15000);
  d.ledger.transfers.push({ id: 'tr', date: '2026-03-01', amountCents: 2000, fromAccountId: 'cash', toAccountId: 'bank' });
  assert.equal(summarizeEnvelopes(d).balanceCents, 15000);
  d.envelopes.settings.fundingAccountIds = ['cash'];
  assert.equal(summarizeEnvelopes(d).balanceCents, 8000);
  d.envelopes.settings.fundingAccountIds = ['debt'];
  const negative = summarizeEnvelopes(d);
  assert.equal(negative.balanceCents, -1000);
  assert.equal(negative.covered, false);
  d.ledger.accounts[2].startBalanceCents = 0;
  assert.equal(summarizeEnvelopes(d).balanceCents, 0);
  assert.throws(() => fundingBalance({ accounts: d.ledger.accounts, selectedAccountIds: ['missing'] }), /unknown/);
});

test('the v1 model accepts the envelope shape and keeps ledger records unchanged', () => {
  const d = fixture();
  const original = structuredClone(d.ledger);
  const normalized = normalizeDesktopData(d);
  const next = allocateToEnvelope(normalized, { id: 'allocation', month: '2026-03', bucketId: 'food', amountCents: 500 });
  assert.deepEqual(normalizeDesktopData(next).ledger, original);
  assert.deepEqual(d.ledger, original);
});

test('booked spending and only explicitly linked refunds affect envelope remainder', () => {
  const d = fixture();
  d.envelopes.allocations.push({ id: 'a', month: '2026-03', bucketId: 'food', amountCents: 5000 });
  d.ledger.transactions.push(
    { id: 'exp', date: '2026-03-02', accountId: 'cash', categoryId: 'groceries', type: 'expense', amountCents: 1200 },
    { id: 'income', date: '2026-03-03', accountId: 'cash', categoryId: 'salary', type: 'income', amountCents: 400 },
  );
  let r = summarizeEnvelopes(d, { asOfDate: '2026-03-03' });
  assert.equal(r.envelopes[0].remainingCents, 3800);
  assert.equal(r.balanceCents, 14200);
  assert.equal(r.unassignedCents, 10400);
  assert.equal(r.controlCents, r.balanceCents);
  d.refunds.push({ id: 'refund', expenseTransactionId: 'exp', refundTransactionId: 'income', amountCents: 300 });
  r = summarizeEnvelopes(d, { asOfDate: '2026-03-03' });
  assert.equal(r.envelopes[0].remainingCents, 4100);
  assert.throws(() => summarizeEnvelopes({ ...d, refunds: [{ ...d.refunds[0], amountCents: 500 }] }), /exceeds/);
});

test('overassignment and competing purposes are blocked; proposals are immutable', () => {
  const d = fixture();
  const before = structuredClone(d);
  assert.throws(() => allocateToEnvelope(d, { id: 'too-much', month: '2026-03', bucketId: 'food', amountCents: 15001 }), /exceeds/);
  assert.deepEqual(d, before);
  const next = allocateToEnvelope(d, { id: 'a', month: '2026-03', bucketId: 'food', amountCents: 10000 });
  assert.equal(d.envelopes.allocations.length, 0);
  assert.equal(next.envelopes.allocations.length, 1);
  assert.throws(() => allocateToEnvelope(next, { id: 'b', month: '2026-03', bucketId: 'rent', amountCents: 5001 }), /exceeds/);
  const competing = summarizeEnvelopes(next, { otherReservations: [{ id: 'goal-1', purposeId: 'goal', amountCents: 5001 }] });
  assert.equal(competing.covered, false);
  assert.equal(competing.unassignedCents, -1);
  assert.throws(() => summarizeEnvelopes(next, { otherReservations: [{ id: 'goal-1', purposeId: 'food', amountCents: 1 }] }), /reserved twice/);
  assert.throws(() => allocateToEnvelope(d, { id: 'future', month: '2026-04', bucketId: 'food', amountCents: 1 },
    { asOfDate: '2026-03-31' }), /future allocation/);
});

test('planned income never becomes allocatable funding', () => {
  const d = fixture();
  d.ledger.accounts[0].startBalanceCents = 0;
  d.ledger.accounts[1].startBalanceCents = 0;
  d.plans = { events: [{ id: 'pay', date: '2026-03-01', type: 'income', amountCents: 9000,
    accountId: 'bank', categoryId: 'salary' }], links: [] };
  assert.equal(summarizeEnvelopes(d).balanceCents, 0);
  assert.throws(() => allocateToEnvelope(d, { id: 'a', month: '2026-03', bucketId: 'food', amountCents: 1 }), /exceeds/);
});

test('reallocation keeps total reserves and original input intact; archived bucket refs remain', () => {
  const d = fixture();
  d.envelopes.allocations.push({ id: 'food-a', month: '2026-03', bucketId: 'food', amountCents: 7000 });
  const next = moveEnvelopeFunds(d, 'food-a', 'rent', 2000, 'rent-a');
  const r = summarizeEnvelopes(next);
  assert.equal(r.reservedCents, 7000);
  assert.equal(r.envelopes.find((e) => e.id === 'rent').remainingCents, 2000);
  assert.equal(r.envelopes.find((e) => e.id === 'rent').archived, true);
  assert.equal(d.envelopes.allocations[0].amountCents, 7000);
  assert.throws(() => moveEnvelopeFunds(d, 'food-a', 'rent', 7001, 'bad'), /insufficient/);
});

test('overspending is visible and does not invent backed cash', () => {
  const d = fixture();
  d.envelopes.allocations.push({ id: 'a', month: '2026-03', bucketId: 'food', amountCents: 1000 });
  d.ledger.transactions.push({ id: 'big', date: '2026-03-04', accountId: 'cash', categoryId: 'groceries', type: 'expense', amountCents: 3000 });
  const r = summarizeEnvelopes(d);
  assert.equal(r.envelopes[0].remainingCents, -2000);
  assert.equal(r.envelopes[0].deficitCents, 2000);
  assert.deepEqual(r.overdraftViolations, ['food']);
  assert.equal(r.balanceCents, 12000);
  assert.equal(r.unassignedCents, 12000);
  assert.equal(r.controlCents, r.balanceCents);
});

test('unsafe cents, duplicate categories, and duplicate allocation IDs fail', () => {
  const d = fixture();
  d.ledger.accounts[0].startBalanceCents = Number.MAX_SAFE_INTEGER;
  assert.throws(() => summarizeEnvelopes(d), /safe/);
  d.ledger.accounts[0].startBalanceCents = 10000;
  d.envelopes.buckets[1].categoryIds.push('groceries');
  assert.throws(() => summarizeEnvelopes(d), /multiple envelopes/);
  d.envelopes.buckets[1].categoryIds.pop();
  d.envelopes.allocations.push({ id: 'same', month: '2026-03', bucketId: 'food', amountCents: 100 },
    { id: 'same', month: '2026-03', bucketId: 'rent', amountCents: 100 });
  assert.throws(() => summarizeEnvelopes(d), /duplicate allocation ID/);
});

test('Umschlag-Ausgabe von Nicht-Funding-Konto wirft nicht, sondern meldet eine Warnung', () => {
  const d = fixture();
  d.envelopes.settings.fundingAccountIds = ['cash'];
  d.ledger.transactions.push({ id: 'x1', date: '2026-03-02', type: 'expense', accountId: 'bank', categoryId: 'groceries', amountCents: 700 });
  const r = summarizeEnvelopes(d, { asOfDate: '2026-03-31' });
  assert.equal(r.envelopes.find(e => e.id === 'food').spentCents, 0);
  assert.equal(r.warnings.length, 1);
  assert.equal(r.warnings[0].transactionId, 'x1');
});

test('fundingBalance: Zielkonto zaehlt toAmountCents', () => {
  const d = fixture();
  d.ledger.transfers.push({ id: 'tr', date: '2026-03-01', amountCents: 2000, toAmountCents: 1800, fromAccountId: 'debt', toAccountId: 'cash' });
  const b = fundingBalance({ accounts: d.ledger.accounts, transfers: d.ledger.transfers, selectedAccountIds: ['cash'] });
  assert.equal(b, 11800);
});
