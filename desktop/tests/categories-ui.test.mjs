import test from 'node:test';
import assert from 'node:assert/strict';

import { mount } from '../ui/categories-ui.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { TestNode, button, field, find, makeDocument, settle } from './acceptance/test-dom.mjs';

function fixture() {
  const root = createEmptyDesktopData();
  root.ledger.accounts = [{ id: 'bank', name: 'Test Bank', startBalanceCents: 10000 }];
  root.ledger.categories = [
    { id: 'expense', name: 'Test Ausgabe', type: 'expense' },
    { id: 'income', name: 'Test Einnahme', type: 'income' },
  ];
  root.ledger.transactions = [{ id: 'tx1', date: '2026-03-01', type: 'expense', amountCents: 1000, accountId: 'bank', categoryId: 'expense' }];
  let state = normalizeDesktopData(root);
  let writes = 0;
  let fail = false;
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
      if (fail) throw new Error('Test: Speichern fehlgeschlagen');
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
    set fail(value) { fail = value; },
    close: () => { globalThis.document = previous; },
  };
}
async function set(root, label, value, event = 'input') {
  const node = field(root, label);
  assert.ok(node, label);
  node.value = value;
  await node.fire(event);
}

test('Die Liste zeigt die Kategorien mit Art und Buchungszahl', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    assert.match(f.container.textContent, /Kategorien im Bestand/);
    const row = find(f.container, 'tr', node => node.textContent.includes('Test Ausgabe'));
    assert.ok(row, 'die Liste nennt die Kategorie');
    const cells = row.children.filter(node => node.tagName === 'td');
    assert.equal(cells[0].textContent, 'Test Ausgabe');
    assert.equal(cells[1].textContent, 'Ausgabe');
    assert.equal(cells[2].textContent, '1');
    cleanup();
  } finally { f.close(); }
});

test('Eine Kategorie laesst sich on the fly umbenennen und behaelt ihre Kennung', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await button(f.container, 'Umbenennen').fire('click');
    await set(f.container, 'Neuer Name der Kategorie', 'Test Ausgabe neu');
    await button(f.container, 'Name speichern').fire('click');
    await settle();
    assert.equal(f.writes, 1);
    const renamed = f.state.ledger.categories.find(row => row.id === 'expense');
    assert.equal(renamed.name, 'Test Ausgabe neu');
    assert.equal(f.state.ledger.transactions[0].categoryId, 'expense', 'die Buchung behaelt ihre Kategorie');
    assert.match(f.container.textContent, /Test Ausgabe neu/);
    cleanup();
  } finally { f.close(); }
});

test('Eine Kategorie laesst sich on the fly anlegen', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Name der Kategorie', 'Test Neu');
    await button(f.container, 'Kategorie anlegen').fire('click');
    await settle();
    assert.equal(f.writes, 1);
    assert.ok(f.state.ledger.categories.some(row => row.name === 'Test Neu'));
    assert.match(f.container.textContent, /Test Neu/);
    cleanup();
  } finally { f.close(); }
});

test('Ein Fehler beim Speichern laesst die Eingabe stehen', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    f.fail = true;
    await set(f.container, 'Name der Kategorie', 'Test Neu');
    await button(f.container, 'Kategorie anlegen').fire('click');
    await settle();
    assert.equal(f.state.ledger.categories.length, 2, 'nichts wurde angelegt');
    assert.match(f.container.textContent, /Speichern fehlgeschlagen/);
    cleanup();
  } finally { f.close(); }
});

test('Der Zweck einer Kategorie laesst sich setzen und wieder entfernen', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Zweck von Test Ausgabe', '09', 'change');
    await settle();
    assert.equal(f.state.ledger.categories.find(row => row.id === 'expense').coicop, '09');
    await set(f.container, 'Zweck von Test Ausgabe', '', 'change');
    await settle();
    const category = f.state.ledger.categories.find(row => row.id === 'expense');
    assert.ok(!('coicop' in category), 'ohne Zweck fehlt das Feld');
    cleanup();
  } finally { f.close(); }
});
