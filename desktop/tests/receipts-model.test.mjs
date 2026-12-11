import test from 'node:test';
import assert from 'node:assert/strict';

import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { budgetPart } from '../core/sync.mjs';

const receipt = (overrides = {}) => ({
  id: 'receipt-1', date: '2026-03-10', store: 'Lidl', currency: 'EUR',
  totalCents: 129, source: 'manual',
  positions: [{ id: 'p1', product: 'Milch', amountCents: 129, categoryId: 'food' }],
  ...overrides,
});

function withLedger() {
  const root = createEmptyDesktopData();
  root.ledger.accounts = [{ id: 'bank', name: 'Test Bank', startBalanceCents: 100000 }];
  root.ledger.categories = [{ id: 'food', name: 'Lebensmittel', type: 'expense' }];
  return root;
}

test('Alte Daten ohne Belege bleiben gueltig und bekommen eine leere Belegliste', () => {
  const root = withLedger();
  delete root.receipts;
  const normalized = normalizeDesktopData(root);
  assert.deepEqual(normalized.receipts, []);
});

test('Ein Beleg mit gueltigem Aufbau wird kanonisch angenommen', () => {
  const root = withLedger();
  root.receipts = [receipt()];
  const normalized = normalizeDesktopData(root);
  assert.equal(normalized.receipts.length, 1);
  assert.equal(normalized.receipts[0].positions[0].product, 'Milch');
});

test('Ein Beleg mit unbekanntem Feld wird abgewiesen', () => {
  const root = withLedger();
  root.receipts = [receipt({ erfunden: true })];
  assert.throws(() => normalizeDesktopData(root), /UNKNOWN_FIELD/);
});

test('Ein Beleg mit ungueltigem Datum oder Betrag wird abgewiesen', () => {
  const root = withLedger();
  root.receipts = [receipt({ date: '10.03.2026' })];
  assert.throws(() => normalizeDesktopData(root), /DATE/);
  const other = withLedger();
  other.receipts = [receipt({ totalCents: 12.5 })];
  assert.throws(() => normalizeDesktopData(other), error => error.code === 'CENTS');
});

test('Eine Position ohne Produkt oder mit falscher Herkunft wird abgewiesen', () => {
  const root = withLedger();
  root.receipts = [receipt({ positions: [{ id: 'p1', amountCents: 129 }] })];
  assert.throws(() => normalizeDesktopData(root), /STRING/);
  const other = withLedger();
  other.receipts = [receipt({ source: 'internet' })];
  assert.throws(() => normalizeDesktopData(other), /ENUM/);
});

test('Die Waehrung fehlt und wird als Euro ergaenzt', () => {
  const root = withLedger();
  const withoutCurrency = receipt();
  delete withoutCurrency.currency;
  root.receipts = [withoutCurrency];
  assert.equal(normalizeDesktopData(root).receipts[0].currency, 'EUR');
});

test('Die Belege reisen in der Desktop-Budgetdatei und bleiben im leeren Bestand unsichtbar', () => {
  const root = withLedger();
  const empty = budgetPart(normalizeDesktopData(root));
  assert.equal('receipts' in empty, false, 'ein leerer Bestand bleibt byte-identisch');
  root.receipts = [receipt()];
  const filled = budgetPart(normalizeDesktopData(root));
  assert.equal(filled.receipts.length, 1);
  assert.equal(filled.receipts[0].store, 'Lidl');
});

test('Die Buchungsart fehlt und wird als Ausgabe ergaenzt', () => {
  const root = withLedger();
  root.receipts = [receipt()];
  assert.equal(normalizeDesktopData(root).receipts[0].direction, 'expense');
});

test('Eine ungueltige Buchungsart wird abgewiesen', () => {
  const root = withLedger();
  root.receipts = [receipt({ direction: 'beides' })];
  assert.throws(() => normalizeDesktopData(root), /ENUM/);
});
