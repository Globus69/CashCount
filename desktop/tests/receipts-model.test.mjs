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

const detailed = () => receipt({
  time: '09:30', address: 'Beispielweg 1', paymentMethod: 'cash', receiptNumber: 'B-1',
  vatCents: 20, discountCents: 10, depositCents: 25,
  positions: [{ id: 'p1', product: 'Milch', amountCents: 129, unit: 'l', vatRatePercent: 7, discountCents: 5, isDeposit: true }],
});

test('Ein Beleg mit allen neuen Einzelheiten wird angenommen', () => {
  const root = withLedger();
  root.receipts = [detailed()];
  const r = normalizeDesktopData(root).receipts[0];
  assert.equal(r.time, '09:30');
  assert.equal(r.paymentMethod, 'cash');
  assert.equal(r.positions[0].unit, 'l');
  assert.equal(r.positions[0].vatRatePercent, 7);
  assert.equal(r.positions[0].isDeposit, true);
});

test('Ungueltige neue Beleg- und Positionsfelder werden abgewiesen', () => {
  const badReceipt = [
    { time: '24:00' }, { time: '9:30' }, { address: '' }, { address: 'x'.repeat(201) },
    { paymentMethod: 'bitcoin' }, { receiptNumber: ' B1' }, { vatCents: -1 }, { discountCents: 1.5 }, { depositCents: -5 },
  ];
  for (const patch of badReceipt) {
    const root = withLedger();
    root.receipts = [receipt(patch)];
    assert.throws(() => normalizeDesktopData(root), /./, JSON.stringify(patch));
  }
  const badPosition = [
    { unit: 'lb' }, { vatRatePercent: 101 }, { vatRatePercent: 7.123 }, { discountCents: -1 }, { isDeposit: false },
  ];
  for (const patch of badPosition) {
    const root = withLedger();
    root.receipts = [receipt({ positions: [{ id: 'p1', product: 'Milch', amountCents: 129, ...patch }] })];
    assert.throws(() => normalizeDesktopData(root), /./, JSON.stringify(patch));
  }
});

test('Die Desktop-Budgetdatei traegt die neuen Belegfelder', () => {
  const root = withLedger();
  root.receipts = [detailed()];
  const part = budgetPart(normalizeDesktopData(root));
  assert.equal(part.receipts[0].receiptNumber, 'B-1');
  assert.equal(part.receipts[0].positions[0].discountCents, 5);
});

const catalog = () => ({
  storeTypes: [{ id: 'type-1', name: 'Hofladen' }],
  storeTypeDefaults: [{ storeTypeId: 'bakery', categoryId: 'food' }],
  merchants: [{ id: 'm1', name: 'Lidl', storeTypeId: 'discounter', aliases: ['lidl gmbh'] }],
  products: [{ id: 'pr1', name: 'Milch', categoryId: 'food', aliases: [{ merchantId: 'm1', originalName: 'H-MILCH 1,5%' }] }],
});

test('catalog: fehlt er, ist er leer; ein gueltiger bleibt unveraendert', () => {
  const root = withLedger();
  delete root.catalog;
  assert.deepEqual(normalizeDesktopData(root).catalog, { storeTypes: [], storeTypeDefaults: [], merchants: [], products: [] });
  root.catalog = catalog();
  assert.deepEqual(normalizeDesktopData(root).catalog, catalog());
});

test('catalog: ungueltige Formen und Grenzen werden abgewiesen', () => {
  const bad = [
    c => { c.erfunden = []; },
    c => { c.storeTypes = [{ id: 'a', name: 'X' }, { id: 'b', name: 'x' }]; },
    c => { c.storeTypes = [{ id: 'a', name: 'x'.repeat(61) }]; },
    c => { c.storeTypeDefaults = [{ storeTypeId: 'bakery', categoryId: 'a' }, { storeTypeId: 'bakery', categoryId: 'b' }]; },
    c => { c.merchants = [{ id: 'm1', name: '' }]; },
    c => { c.merchants = [{ id: 'm1', name: 'Lidl', aliases: ['a', 'a'] }]; },
    c => { c.merchants = [{ id: 'm1', name: 'Lidl', aliases: Array.from({ length: 51 }, (_, i) => `a${i}`) }]; },
    c => { c.merchants = Array.from({ length: 2001 }, (_, i) => ({ id: `m${i}`, name: `H${i}`, aliases: [] })); },
    c => { c.products = [{ id: 'p', name: 'A', aliases: [{ merchantId: 'm1', originalName: 'x'.repeat(201) }] }]; },
    c => { c.products = [{ id: 'p', name: 'A' }, { id: 'p', name: 'B' }]; },
  ];
  for (const [index, mutate] of bad.entries()) {
    const root = withLedger();
    root.catalog = catalog();
    mutate(root.catalog);
    assert.throws(() => normalizeDesktopData(root), /./, `Fall ${index}`);
  }
});

test('Belege tragen merchantId und storeTypeId ohne Existenzpruefung', () => {
  const root = withLedger();
  root.receipts = [receipt({ merchantId: 'unbekannt', storeTypeId: 'supermarket' })];
  assert.equal(normalizeDesktopData(root).receipts[0].storeTypeId, 'supermarket');
  root.receipts = [receipt({ merchantId: ' ' })];
  assert.throws(() => normalizeDesktopData(root), /./);
});

test('Position mit coicop uebersteht Speichern und Sync, ungueltiger Code wird abgewiesen', () => {
  const root = withLedger();
  root.receipts = [receipt({ positions: [{ id: 'p1', product: 'Duschgel', amountCents: 129, categoryId: 'food', coicop: '13' }] })];
  const normalized = normalizeDesktopData(root);
  assert.equal(normalized.receipts[0].positions[0].coicop, '13');
  assert.equal(budgetPart(normalized).receipts[0].positions[0].coicop, '13');
  for (const bad of ['99', '1', 13]) {
    const broken = withLedger();
    broken.receipts = [receipt({ positions: [{ id: 'p1', product: 'Duschgel', amountCents: 129, categoryId: 'food', coicop: bad }] })];
    assert.throws(() => normalizeDesktopData(broken), /ENUM|coicop/, 'coicop ' + bad);
  }
});
