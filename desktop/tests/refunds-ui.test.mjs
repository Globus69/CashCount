import test from 'node:test';
import assert from 'node:assert/strict';
import { mount } from '../ui/refunds-ui.mjs';
import { desktopSnapshot, IDS } from './integration/fixtures.mjs';

class Node {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.listeners = {}; this.value = ''; this.disabled = false; this.textContent = ''; }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  setAttribute(name, value) { this[name] = value; }
  fire(name) { return this.listeners[name]?.({ preventDefault() {} }); }
}
const all = (root, tag) => [root, ...root.children.flatMap(child => all(child, tag))].filter(node => node.tagName === tag);
const text = root => [root.textContent, ...root.children.map(text)].join(' ');

test('explicit partial refund saves only link, reports refund month, then deletes', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  globalThis.crypto ??= { randomUUID: () => 'synthetic-link-1' };
  let data = desktopSnapshot(); let saves = 0;
  const originalLedger = structuredClone(data.ledger);
  const root = new Node();
  const ctx = { getData: () => data, updateData: async next => { data = next; saves++; return data; }, today: () => '2026-03-20', notify() {}, subscribe: () => () => {} };
  const cleanup = mount(root, ctx);
  let selects = all(root, 'select');
  selects[0].value = IDS.income; selects[1].value = IDS.foodExpense;
  all(root, 'input').find(node => node.type === 'text').value = '12,50';
  all(root, 'form')[0].fire('submit');
  await Promise.resolve(); await Promise.resolve();
  assert.equal(saves, 1);
  assert.deepEqual(data.ledger, originalLedger);
  assert.equal(data.refunds[0].amountCents, 1250);
  assert.equal(all(root, 'select')[0].value, '');
  assert.equal(all(root, 'select')[1].value, '');
  assert.equal(all(root, 'input').find(node => node.type === 'text').value, '');
  assert.match(text(root), /Zugeordnete Erstattungen: 12,50/);
  assert.match(text(root), /Test Lebensmittel \(Kategorie der Originalausgabe\)/);
  all(root, 'button').find(node => node.textContent === 'Zuordnung löschen').fire('click');
  await Promise.resolve(); await Promise.resolve();
  assert.equal(data.refunds.length, 0);
  assert.deepEqual(data.ledger, originalLedger);
  cleanup();
});

test('overpayment is rejected before persistence', () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); let saves = 0;
  const data = desktopSnapshot();
  mount(root, { getData: () => data, updateData: async () => { saves++; }, today: () => '2026-03-20', notify() {}, subscribe: () => () => {} });
  const selects = all(root, 'select'); selects[0].value = IDS.income; selects[1].value = IDS.foodExpense;
  all(root, 'input').find(node => node.type === 'text').value = '50,01';
  all(root, 'form')[0].fire('submit');
  assert.equal(saves, 0);
  assert.match(text(root), /Teilbetrag übersteigt/);
  assert.equal(all(root, 'select')[0].value, IDS.income);
  assert.equal(all(root, 'select')[1].value, IDS.foodExpense);
  const amount = all(root, 'input').find(node => node.type === 'text');
  assert.equal(amount.value, '50,01');
  assert.equal(amount['aria-invalid'], 'true');
  assert.equal(amount['aria-describedby'], 'refund-form-error');
  assert.equal(all(root, 'p').find(node => node.role === 'alert')?.id, 'refund-form-error');
});

test('save rejection and subscription render keep editable refund draft and ledger', async () => {
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: tag => new Node(tag) };
  try {
    const data = desktopSnapshot(); const ledger = structuredClone(data.ledger);
    let writes = 0; let listener;
    const root = new Node();
    const ctx = { getData: () => data, updateData: async () => { writes++; throw new Error('Speichern fehlgeschlagen'); },
      today: () => '2026-03-20', notify() {}, subscribe: fn => { listener = fn; return () => {}; } };
    const cleanup = mount(root, ctx);
    let selects = all(root, 'select'); selects[0].value = IDS.income; selects[0].fire('change');
    selects[1].value = IDS.foodExpense; selects[1].fire('change');
    let amount = all(root, 'input').find(node => node.type === 'text');
    amount.value = '10,00'; amount.fire('input');
    listener();
    selects = all(root, 'select'); amount = all(root, 'input').find(node => node.type === 'text');
    assert.equal(selects[0].value, IDS.income);
    assert.equal(selects[1].value, IDS.foodExpense);
    assert.equal(amount.value, '10,00');
    all(root, 'form')[0].fire('submit');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes, 1);
    assert.equal(all(root, 'select')[0].value, IDS.income);
    assert.equal(all(root, 'select')[1].value, IDS.foodExpense);
    assert.equal(all(root, 'input').find(node => node.type === 'text').value, '10,00');
    assert.match(text(root), /Speichern fehlgeschlagen/);
    assert.deepEqual(data.ledger, ledger);
    assert.deepEqual(data.refunds, []);
    cleanup();
  } finally { globalThis.document = oldDocument; }
});
