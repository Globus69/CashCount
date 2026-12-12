import test from 'node:test';
import assert from 'node:assert/strict';
import { DESKTOP_CONFIG } from '../config.mjs';
import { reconcileAdditionalAccounts } from '../core/accounts.mjs';

function fixture() {
  return {
    budgetDesktopVersion: 1,
    ledger: {
      accounts: [
        { id: 'bar-id', name: 'Bar', startBalanceCents: 500, order: 10, archived: false },
        { id: 'sparda-id', name: 'Sparda', startBalanceCents: -12345, order: 20, archived: false },
        { id: 'revolut-id', name: 'Revolut', startBalanceCents: 0, order: 30, archived: true },
        { id: 'mercedes-id', name: 'Mercedes', startBalanceCents: -1, order: 40, archived: false },
      ],
      settings: { defaultAccountId: 'bar-id' },
      categories: [{ id: 'expense-cat', name: 'Test', type: 'expense' }],
      transactions: [{ id: 'tx-1', date: '2026-01-02', type: 'expense', accountId: 'sparda-id', categoryId: 'expense-cat', amountCents: 7 }],
      transfers: [{ id: 'tr-1', date: '2026-01-03', fromAccountId: 'bar-id', toAccountId: 'revolut-id', amountCents: 2 }],
      recurring: [{ id: 'rule-1', type: 'expense', amountCents: 3, accountId: 'mercedes-id', categoryId: 'expense-cat', interval: 'monthly', startDate: '2026-01-01' }],
    },
    budget: { months: [], templates: [], carryovers: [], areas: [], allocations: [] },
    plans: { events: [], links: [] },
    goals: [],
    envelopes: { settings: null, buckets: [], allocations: [] },
    refunds: [],
    annotations: [],
    importRules: [],
    receipts: [],
    catalog: { storeTypes: [], storeTypeDefaults: [], merchants: [], products: [] },
  };
}

test('empty desktop config preserves all imported accounts and references', () => {
  const before = fixture();
  const result = reconcileAdditionalAccounts(before, DESKTOP_CONFIG);
  assert.deepEqual(result, before);
  assert.notStrictEqual(result, before);
  assert.notStrictEqual(result.ledger.accounts, before.ledger.accounts);
});

test('explicit new ID is stable across starts; imported records stay identical', () => {
  const before = fixture();
  const original = structuredClone(before);
  const config = { additionalAccounts: [{ id: 'desktop-synthetic-1', name: ' Test Konto ', startBalanceCents: -250 }] };
  const first = reconcileAdditionalAccounts(before, config);
  const second = reconcileAdditionalAccounts(first, config);
  assert.deepEqual(before, original);
  assert.deepEqual(first.ledger.accounts.slice(0, 4), original.ledger.accounts);
  assert.deepEqual(first.ledger.settings, original.ledger.settings);
  assert.deepEqual(first.ledger.transactions, original.ledger.transactions);
  assert.deepEqual(first.ledger.transfers, original.ledger.transfers);
  assert.deepEqual(first.ledger.recurring, original.ledger.recurring);
  assert.deepEqual(first.ledger.accounts[4], {
    id: 'desktop-synthetic-1', name: 'Test Konto', startBalanceCents: -250,
    order: 50, archived: false,
  });
  assert.deepEqual(second, first);
});

test('invalid config rejects atomically before any addition', () => {
  const badEntries = [
    { id: 'new-id', name: '  ', startBalanceCents: 0 },
    { id: 'new-id', name: 'Test', startBalanceCents: NaN },
    { id: 'new-id', name: 'Test', startBalanceCents: Infinity },
    { id: 'new-id', name: 'Test', startBalanceCents: Number.MAX_SAFE_INTEGER + 1 },
    { id: 'new-id', name: 'Test', startBalanceCents: 0.1 },
    { id: '', name: 'Test', startBalanceCents: 0 },
    { id: 'bar-id', name: 'Umbenannt', startBalanceCents: 500 },
    { id: 'bar-id', name: 'Bar', startBalanceCents: 501 },
    { id: 'new-id', name: '  SPARDA  ', startBalanceCents: 0 },
    { id: 'new-id', name: 'Ｒｅｖｏｌｕｔ', startBalanceCents: 0 },
  ];
  for (const bad of badEntries) {
    const before = fixture();
    const original = structuredClone(before);
    assert.throws(() => reconcileAdditionalAccounts(before, {
      additionalAccounts: [{ id: 'valid-first', name: 'First', startBalanceCents: 1 }, bad],
    }));
    assert.deepEqual(before, original);
  }
});

test('duplicate config names and IDs reject whitespace, case and Unicode variants', () => {
  const first = { id: 'new-1', name: 'Büro Konto', startBalanceCents: 0 };
  for (const second of [
    { id: 'new-2', name: '  BÜRO   KONTO  ', startBalanceCents: 0 },
    { id: 'new-2', name: 'Bu\u0308ro Konto', startBalanceCents: 0 },
    { id: 'new-1', name: 'Other', startBalanceCents: 0 },
  ]) {
    assert.throws(() => reconcileAdditionalAccounts(fixture(), { additionalAccounts: [first, second] }));
  }
});

test('unknown imported account references cannot be silently assigned to new IDs', () => {
  const config = { additionalAccounts: [{ id: 'unknown-id', name: 'New', startBalanceCents: 0 }] };
  for (const collection of ['transactions', 'transfers', 'recurring']) {
    const before = fixture();
    if (collection === 'transfers') before.ledger.transfers[0].toAccountId = 'unknown-id';
    else before.ledger[collection][0].accountId = 'unknown-id';
    assert.throws(() => reconcileAdditionalAccounts(before, config));
    assert.equal(before.ledger.accounts.length, 4);
  }
  const before = fixture();
  before.ledger.settings.defaultAccountId = 'unknown-id';
  assert.throws(() => reconcileAdditionalAccounts(before, config));
});

test('accountBalanceAt: Zielkonto zaehlt toAmountCents (Mehrwaehrung)', async () => {
  const { accountBalanceAt } = await import('../core/accounts.mjs');
  const data = { ledger: {
    accounts: [{ id: 'a', startBalanceCents: 10000 }, { id: 'b', startBalanceCents: 0 }],
    transactions: [],
    transfers: [{ id: 't', date: '2026-01-05', fromAccountId: 'a', toAccountId: 'b', amountCents: 1000, toAmountCents: 900, toCurrency: 'USD' }],
  } };
  assert.equal(accountBalanceAt(data, 'a', '2026-01-31'), 9000);
  assert.equal(accountBalanceAt(data, 'b', '2026-01-31'), 900);
});
