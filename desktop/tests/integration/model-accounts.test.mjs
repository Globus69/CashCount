import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDesktopData, ModelValidationError } from '../../core/model.mjs';
import { reconcileAdditionalAccounts } from '../../core/accounts.mjs';
import { IDS, desktopSnapshot, expected } from './fixtures.mjs';

test('Desktop-Snapshot bewahrt den synthetischen Ledger samt IDs und Centwerten', () => {
  const original = desktopSnapshot();
  const before = structuredClone(original.ledger);
  const normalized = normalizeDesktopData(original);
  assert.deepEqual(normalized.ledger, before);
  assert.notStrictEqual(normalized, original);
  assert.notStrictEqual(normalized.ledger.accounts, original.ledger.accounts);
  normalized.ledger.accounts[0].name = 'Nur Kopie';
  assert.deepEqual(original.ledger, before);
  assert.equal(expected.marchTotalBalanceCents,
    Object.values(expected.marchBalancesCents).reduce((sum, cents) => sum + cents, 0));
});

test('Konfig-Konto wird genau einmal ergänzt; bestehende Ledger-Referenzen bleiben erhalten', () => {
  const original = normalizeDesktopData(desktopSnapshot());
  const before = structuredClone(original.ledger);
  const extraId = '00000000-0000-4000-8000-000000000105';
  const config = { additionalAccounts: [{ id: extraId, name: 'Test Zusatzkonto', startBalanceCents: -1234 }] };
  const once = reconcileAdditionalAccounts(original, config);
  const twice = reconcileAdditionalAccounts(once, config);
  assert.equal(once.ledger.accounts.length, before.accounts.length + 1);
  assert.deepEqual(twice, once);
  assert.deepEqual(original.ledger, before);
  assert.deepEqual(once.ledger.accounts.slice(0, before.accounts.length), before.accounts);
  assert.deepEqual(once.ledger.transactions, before.transactions);
  assert.deepEqual(once.ledger.transfers, before.transfers);
  assert.equal(once.ledger.accounts.at(-1).id, extraId);
  assert.equal(once.ledger.accounts.at(-1).startBalanceCents, -1234);
  assert.deepEqual(normalizeDesktopData(once), once);
});

test('Ungültiger Link oder unsicherer Geldwert verhindert den gesamten Import ohne Mutation', () => {
  const original = desktopSnapshot();
  const before = structuredClone(original);
  original.refunds.push({ id: IDS.refund, expenseTransactionId: IDS.foodExpense,
    refundTransactionId: IDS.income, amountCents: 26001 });
  assert.throws(() => normalizeDesktopData(original), ModelValidationError);
  assert.deepEqual(original.ledger, before.ledger);

  const unsafe = desktopSnapshot();
  unsafe.ledger.transactions[0].amountCents = Number.MAX_SAFE_INTEGER + 1;
  assert.throws(() => normalizeDesktopData(unsafe), ModelValidationError);
  assert.deepEqual(unsafe.ledger.accounts, before.ledger.accounts);
});
