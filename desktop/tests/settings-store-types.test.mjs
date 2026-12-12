import test from 'node:test';
import assert from 'node:assert/strict';
import { mount } from '../ui/settings-ui.mjs';
import { desktopSnapshot } from './integration/fixtures.mjs';
import { addStoreType, upsertMerchant } from '../core/catalog.mjs';

class Node {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.listeners = {}; this.value = ''; this.checked = false; this.disabled = false; this.textContent = ''; this.files = []; }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  setAttribute(name, value) { this[name] = value; }
  async fire(name) { await this.listeners[name]?.({ preventDefault() {} }); }
}
const all = (root, tag) => [root, ...root.children.flatMap(child => all(child, tag))].filter(node => node.tagName === tag);
const labelOf = (root, text) => all(root, 'label').find(node => node.textContent.startsWith(text));
const setup = (initial = desktopSnapshot()) => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); const notes = []; const state = { data: initial };
  const ctx = { getData: () => state.data, updateData: async next => { state.data = next; return next; }, today: () => '2026-03-15', notify: (m, k) => notes.push([m, k]), nativeRequest: async () => ({ additionalAccounts: [] }), subscribe: () => () => {} };
  mount(root, ctx);
  return { root, state, notes };
};
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const table = root => all(root, 'table').find(node => node['aria-label'] === 'Geschäftsarten');

test('Abschnitt zeigt 23 Standardarten', async () => {
  const { root } = setup(); await flush();
  const rows = all(table(root), 'tr');
  assert.equal(rows.length, 23);
  assert.equal(all(table(root), 'small').filter(n => n.textContent.includes('Standard')).length, 23);
});

test('neue Geschaeftsart anlegen', async () => {
  const { root, state } = setup(); await flush();
  const input = labelOf(root, 'Neue Geschäftsart').children[0];
  input.value = 'Eisdiele'; await input.fire('input');
  await all(root, 'button').find(b => b.textContent === 'Geschäftsart anlegen').fire('click'); await flush();
  assert.deepEqual(state.data.catalog.storeTypes.map(t => t.name), ['Eisdiele']);
  assert.equal(all(table(root), 'tr').length, 24);
});

test('Vorgabe-Kategorie landet in catalog.storeTypeDefaults', async () => {
  const { root, state } = setup(); await flush();
  const select = all(table(root), 'select')[0];
  const food = all(select, 'option').find(o => o.textContent === 'Test Lebensmittel');
  assert.ok(food);
  select.value = food.value; await select.fire('change'); await flush();
  assert.deepEqual(state.data.catalog.storeTypeDefaults, [{ storeTypeId: 'supermarket', categoryId: food.value }]);
});

test('Entfernen einer genutzten Art zeigt Fehler', async () => {
  let data = addStoreType(desktopSnapshot(), 'Eisdiele').data;
  const id = data.catalog.storeTypes[0].id;
  data = upsertMerchant(data, { name: 'Eis Roma', storeTypeId: id }).data;
  const { root, state, notes } = setup(data); await flush();
  await all(root, 'button').find(b => b.textContent === 'Entfernen').fire('click'); await flush();
  assert.equal(state.data.catalog.storeTypes.length, 1);
  assert.ok(notes.some(([, kind]) => kind === 'error'));
});
