import test from 'node:test';
import assert from 'node:assert/strict';

import { mount } from '../ui/receipts-ui.mjs';
import { emitNativeEvent, takeNativeEvents } from '../ui/native-events.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { TestNode, button, descendants, field, find, makeDocument, settle } from './acceptance/test-dom.mjs';

function fixture() {
  const root = createEmptyDesktopData();
  root.ledger.accounts = [{ id: 'bank', name: 'Test Bank', startBalanceCents: 100000 }];
  root.ledger.categories = [
    { id: 'food', name: 'Lebensmittel', type: 'expense' },
    { id: 'milk', name: 'Milchprodukte', type: 'expense', parentId: 'food' },
    { id: 'service', name: 'Dienstleistung', type: 'income' },
  ];
  let state = normalizeDesktopData(root);
  let writes = 0;
  const listeners = new Set();
  const notices = [];
  const previous = globalThis.document;
  globalThis.document = makeDocument().document;
  const container = new TestNode();
  const ctx = {
    getData: () => structuredClone(state),
    today: () => '2026-03-10',
    notify: (...args) => notices.push(args),
    updateData: async next => {
      writes++;
      state = normalizeDesktopData(next);
      for (const cb of listeners) cb();
      return structuredClone(state);
    },
    subscribe: cb => { listeners.add(cb); return () => listeners.delete(cb); },
  };
  return {
    container, ctx, notices,
    get state() { return state; },
    get writes() { return writes; },
    close: () => { globalThis.document = previous; },
  };
}

async function set(root, label, value, event = 'input') {
  const node = field(root, label);
  assert.ok(node, 'Feld fehlt: ' + label);
  node.value = value;
  await node.fire(event);
}

test('Der Bereich zeigt den PIN, mit dem sich das iPhone verbindet', async () => {
  const f = fixture();
  try {
    f.ctx.nativeRequest = async operation => operation === 'receipt.pairing'
      ? { pin: '471823' }
      : null;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    assert.match(f.container.textContent, /471823/,
                 'Der PIN des Mac muss im Bereich stehen.');
    cleanup();
  } finally { f.close(); }
});

test('Ein Beleg, der ankam, als der Bereich nicht offen war, wird beim Oeffnen gezeigt', async () => {
  const f = fixture();
  try {
    // Der Beleg trifft ein, waehrend der Nutzer woanders ist.
    emitNativeEvent('receipt', { store: 'Lidl', totalCents: 158,
                                positions: [{ product: 'Milch', amountCents: 129 }] });
    const cleanup = mount(f.container, f.ctx);
    await settle();
    assert.equal(field(f.container, 'Laden').value, 'Lidl', 'Der Beleg darf nicht verloren gehen.');
    assert.equal(field(f.container, 'Produkt').value, 'Milch', 'Die Positionen muessen im Entwurf stehen.');
    cleanup();
  } finally { f.close(); takeNativeEvents('receipt'); takeNativeEvents('receiptError'); }
});

test('Ein zweiter Beleg wartet, bis der erste gebucht ist', async () => {
  const f = fixture();
  try {
    emitNativeEvent('receipt', { store: 'Lidl', totalCents: 158,
                                positions: [{ product: 'Milch', amountCents: 129 }] });
    const cleanup = mount(f.container, f.ctx);
    await settle();
    emitNativeEvent('receipt', { store: 'Aldi', totalCents: 250,
                                positions: [{ product: 'Brot', amountCents: 250 }] });
    await settle();
    assert.match(f.container.textContent, /1 Beleg wartet/, 'Der zweite Beleg muss warten.');
    assert.equal(field(f.container, 'Laden').value, 'Lidl', 'Der zweite Beleg ueberschreibt den ersten nicht.');
    cleanup();
  } finally { f.close(); takeNativeEvents('receipt'); takeNativeEvents('receiptError'); }
});

test('Der Bereich zeigt den leeren Belegbestand', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    assert.match(f.container.textContent, /Noch keine Belege erfasst/);
    cleanup();
  } finally { f.close(); }
});

test('Ein Beleg wird erfasst, geprueft und als eine Buchung je Position gebucht', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Laden', 'Lidl');
    await set(f.container, 'Belegsumme in Euro', '1,58');
    await button(f.container, '+ Position hinzufuegen').fire('click');
    await set(f.container, 'Produkt', 'Milch');
    await set(f.container, 'Betrag in Euro', '1,29');
    await set(f.container, 'Belegdatum', '2026-03-10');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    assert.match(f.container.textContent, /Summe der Positionen/);
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.equal(f.writes, 1, 'der Beleg wird mit einem einzigen Schreibvorgang gebucht');
    const receipt = f.state.receipts[0];
    assert.equal(receipt.store, 'Lidl');
    assert.equal(receipt.positions.length, 1);
    assert.equal(f.state.ledger.transactions.length, 1);
    const transaction = f.state.ledger.transactions[0];
    assert.equal(transaction.product, 'Milch');
    assert.equal(transaction.store, 'Lidl');
    assert.equal(transaction.amountCents, 129);
    assert.equal(transaction.categoryId, 'milk');
    assert.equal(transaction.receiptId, receipt.id);
    cleanup();
  } finally { f.close(); }
});

test('Der Beleg erscheint nach dem Buchen in der Liste', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Laden', 'Lidl');
    await set(f.container, 'Belegsumme in Euro', '1,29');
    await button(f.container, '+ Position hinzufuegen').fire('click');
    await set(f.container, 'Produkt', 'Milch');
    await set(f.container, 'Betrag in Euro', '1,29');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.match(f.container.textContent, /gebucht/);
    assert.match(f.container.textContent, /Lidl/);
    cleanup();
  } finally { f.close(); }
});

test('Ohne Position wird kein Beleg gebucht', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Laden', 'Lidl');
    await set(f.container, 'Belegsumme in Euro', '1,29');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    assert.equal(f.writes, 0);
    assert.match(f.container.textContent, /mindestens eine Position/);
    cleanup();
  } finally { f.close(); }
});

test('Die Buchung laesst sich zuruecknehmen', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Laden', 'Lidl');
    await set(f.container, 'Belegsumme in Euro', '1,29');
    await button(f.container, '+ Position hinzufuegen').fire('click');
    await set(f.container, 'Produkt', 'Milch');
    await set(f.container, 'Betrag in Euro', '1,29');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.equal(f.state.ledger.transactions.length, 1);
    await button(f.container, 'Buchung zuruecknehmen').fire('click');
    await settle();
    await button(f.container, 'Ja, zuruecknehmen').fire('click');
    await settle();
    assert.equal(f.state.ledger.transactions.length, 0);
    assert.equal(f.state.receipts.length, 1, 'der Beleg bleibt bestehen');
    cleanup();
  } finally { f.close(); }
});

test('Eine Ausgangsrechnung wird als Einnahme gebucht', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Buchungsart', 'income', 'change');
    await set(f.container, 'Laden', 'Kunden GmbH');
    await set(f.container, 'Belegsumme in Euro', '50,00');
    await button(f.container, '+ Position hinzufuegen').fire('click');
    await set(f.container, 'Produkt', 'Beratung');
    await set(f.container, 'Betrag in Euro', '50,00');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.equal(f.state.receipts[0].direction, 'income');
    const transaction = f.state.ledger.transactions[0];
    assert.equal(transaction.type, 'income');
    assert.equal(transaction.categoryId, 'service');
    cleanup();
  } finally { f.close(); }
});

test('Die Kategorien passen sich der Buchungsart an', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await button(f.container, '+ Position hinzufuegen').fire('click');
    await set(f.container, 'Buchungsart', 'income', 'change');
    await set(f.container, 'Laden', 'Kunden GmbH');
    await set(f.container, 'Belegsumme in Euro', '50,00');
    await set(f.container, 'Produkt', 'Beratung');
    await set(f.container, 'Betrag in Euro', '50,00');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.equal(f.state.ledger.transactions[0].categoryId, 'service');
    cleanup();
  } finally { f.close(); }
});
