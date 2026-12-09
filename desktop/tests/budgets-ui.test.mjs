import test from 'node:test';
import assert from 'node:assert/strict';
import { mount, parseEuro } from '../ui/budgets-ui.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';

class Node {
  constructor(tagName) { this.tagName = tagName; this.children = []; this.listeners = new Map(); this._text = ''; this.value = ''; this.disabled = false; }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; this._text = ''; }
  setAttribute(name, value) { this[name] = value; }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  async fire(name) { const result = this.listeners.get(name)?.(); if (result?.then) await result; }
}
globalThis.document = { createElement: tag => new Node(tag) };
const walk = node => [node, ...node.children.flatMap(walk)];
const byText = (root, tag, text) => {
  const found = walk(root).find(node => node.tagName === tag && node.textContent === text);
  assert.ok(found, `Missing ${tag}: ${text}`); return found;
};
const inputAfter = (root, label) => {
  const wrapper = byText(root, 'label', label);
  const input = wrapper.children.find(node => node.tagName === 'input');
  assert.ok(input); return input;
};
const make = () => {
  const initial = createEmptyDesktopData();
  initial.ledger.accounts.push({ id: 'a', name: 'Testkonto', startBalanceCents: 100000 });
  initial.ledger.categories.push(
    { id: 'food', name: 'Lebensmittel', type: 'expense' },
    { id: 'other', name: 'Sonstiges', type: 'expense' },
    { id: 'income', name: 'Einnahmen', type: 'income' }
  );
  initial.ledger.transactions.push(
    { id: 'e1', date: '2026-03-10', type: 'expense', amountCents: 26000, accountId: 'a', categoryId: 'food' },
    { id: 'e2', date: '2026-03-11', type: 'expense', amountCents: 10000, accountId: 'a', categoryId: 'other' },
    { id: 'i1', date: '2026-03-12', type: 'income', amountCents: 5000, accountId: 'a', categoryId: 'income' }
  );
  let data = normalizeDesktopData(initial);
  const listeners = new Set(), notices = [];
  const ctx = {
    getData: () => data,
    updateData: async next => { data = normalizeDesktopData(next); for (const listener of listeners) listener(); return data; },
    today: () => '2026-03-15',
    notify: (message, kind) => notices.push({ message, kind }),
    nativeRequest: async () => { throw new Error('No native request expected'); },
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }
  };
  const container = new Node('root');
  return { container, ctx, notices, get data() { return data; }, setData(next) { data = normalizeDesktopData(next); for (const listener of listeners) listener(); }, listeners };
};

test('Euro parser accepts exact cents and rejects floating or invalid input', () => {
  assert.equal(parseEuro('1,20'), 120);
  assert.equal(parseEuro('0'), 0);
  assert.throws(() => parseEuro('1.20'));
  assert.throws(() => parseEuro('-1'));
  assert.throws(() => parseEuro('1,234'));
  assert.throws(() => parseEuro('90071992547410'));
});

test('month editor shows all gross expenses, category remainder and no limit versus zero', async () => {
  const app = make(); const cleanup = mount(app.container, app.ctx);
  assert.match(app.container.textContent, /Kein Gesamtlimit/);
  assert.match(app.container.textContent, /360,00/);
  inputAfter(app.container, 'Gesamtlimit in Euro (leer = kein Limit; 0 = echtes Nulllimit)').value = '500,00';
  inputAfter(app.container, 'Lebensmittel · Limit in Euro (leer = kein Kategorielimit)').value = '300,00';
  await byText(app.container, 'button', 'Monatsplan speichern').fire('click');
  assert.equal(app.data.budget.months[0].limitCents, 50000);
  assert.deepEqual(app.data.ledger.transactions.map(row => row.amountCents), [26000, 10000, 5000]);
  assert.match(app.container.textContent, /Planrest140,00/);
  assert.match(app.container.textContent, /Ist 260,00 € · Rest 40,00 €/);
  assert.match(app.container.textContent, /Ist 100,00 € · kein Kategorielimit/);
  inputAfter(app.container, 'Gesamtlimit in Euro (leer = kein Limit; 0 = echtes Nulllimit)').value = '0';
  inputAfter(app.container, 'Lebensmittel · Limit in Euro (leer = kein Kategorielimit)').value = '';
  await byText(app.container, 'button', 'Monatsplan speichern').fire('click');
  assert.equal(app.data.budget.months[0].limitCents, 0);
  assert.match(app.container.textContent, /Überschreitung360,00/);
  await byText(app.container, 'button', 'Gesamtlimit entfernen').fire('click');
  assert.equal(app.data.budget.months[0].limitCents, null);
  assert.match(app.container.textContent, /Ohne Gesamtlimit nicht berechenbar/);
  cleanup(); assert.equal(app.container.children.length, 0); assert.equal(app.listeners.size, 0);
});

test('copy is explicit; template CRUD and validation leave ledger untouched', async () => {
  const app = make(); mount(app.container, app.ctx);
  inputAfter(app.container, 'Gesamtlimit in Euro (leer = kein Limit; 0 = echtes Nulllimit)').value = '500,00';
  await byText(app.container, 'button', 'Monatsplan speichern').fire('click');
  inputAfter(app.container, 'Vorlagenname').value = 'Standard';
  inputAfter(app.container, 'Gesamtlimit der Vorlage in Euro (leer = kein Limit)').value = '600,00';
  await byText(app.container, 'button', 'Vorlage anlegen').fire('click');
  assert.equal(app.data.budget.templates.length, 1);
  await byText(app.container, 'button', 'Folgemonat →').fire('click');
  assert.equal(app.data.budget.months.length, 1);
  assert.match(app.container.textContent, /noch kein Plan gespeichert/);
  await byText(app.container, 'button', 'Vormonat März 2026 ausdrücklich kopieren').fire('click');
  assert.equal(app.data.budget.months.find(row => row.month === '2026-04').limitCents, 50000);
  await byText(app.container, 'button', 'Vorlage auf diesen Monat anwenden').fire('click');
  assert.equal(app.data.budget.months.find(row => row.month === '2026-04').limitCents, 60000);
  inputAfter(app.container, 'Gesamtlimit der Vorlage in Euro (leer = kein Limit)').value = '700,00';
  await byText(app.container, 'button', 'Vorlage ändern').fire('click');
  assert.equal(app.data.budget.templates[0].limitCents, 70000);
  await byText(app.container, 'button', 'Vorlage löschen').fire('click');
  assert.equal(app.data.budget.templates.length, 0);
  assert.equal(app.data.budget.months.find(row => row.month === '2026-04').templateId, undefined);
  assert.match(app.container.textContent, /Historie der gespeicherten Monatspläne/);
  assert.equal(app.data.ledger.transactions.length, 3);
});

test('signed carryover and backdating recompute from current records on subscription', async () => {
  const app = make(); mount(app.container, app.ctx);
  inputAfter(app.container, 'Gesamtlimit in Euro (leer = kein Limit; 0 = echtes Nulllimit)').value = '300,00';
  await byText(app.container, 'button', 'Monatsplan speichern').fire('click');
  await byText(app.container, 'button', 'Folgemonat →').fire('click');
  inputAfter(app.container, 'Gesamtlimit in Euro (leer = kein Limit; 0 = echtes Nulllimit)').value = '200,00';
  await byText(app.container, 'button', 'Monatsplan speichern').fire('click');
  const choice = walk(app.container).find(node => node.tagName === 'select' && node['aria-label'] === 'Übertragsregel');
  choice.value = 'signed';
  await byText(app.container, 'button', 'Übertragsregel speichern').fire('click');
  assert.match(app.container.textContent, /Übertrag in diesen Monat-60,00/);
  assert.match(app.container.textContent, /Planrest140,00/);
  const next = structuredClone(app.data);
  next.ledger.transactions[1].date = '2026-04-11';
  app.setData(next);
  assert.match(app.container.textContent, /Übertrag in diesen Monat40,00/);
  assert.match(app.container.textContent, /Ausgaben Ist \(brutto, alle Kategorien und Konten\)100,00/);
  assert.match(app.container.textContent, /Planrest140,00/);
});

test('invalid category sum reports an error without saving; positive carry ignores a deficit', async () => {
  const app = make(); mount(app.container, app.ctx);
  inputAfter(app.container, 'Gesamtlimit in Euro (leer = kein Limit; 0 = echtes Nulllimit)').value = '100,00';
  inputAfter(app.container, 'Lebensmittel · Limit in Euro (leer = kein Kategorielimit)').value = '101,00';
  await byText(app.container, 'button', 'Monatsplan speichern').fire('click');
  assert.equal(app.data.budget.months.length, 0);
  assert.match(app.container.textContent, /Kategorielimits überschreiten das Gesamtlimit/);
  assert.equal(app.notices.at(-1).kind, 'error');
  inputAfter(app.container, 'Gesamtlimit in Euro (leer = kein Limit; 0 = echtes Nulllimit)').value = '300,00';
  await byText(app.container, 'button', 'Monatsplan speichern').fire('click');
  await byText(app.container, 'button', 'Folgemonat →').fire('click');
  inputAfter(app.container, 'Gesamtlimit in Euro (leer = kein Limit; 0 = echtes Nulllimit)').value = '200,00';
  await byText(app.container, 'button', 'Monatsplan speichern').fire('click');
  const choice = walk(app.container).find(node => node.tagName === 'select' && node['aria-label'] === 'Übertragsregel');
  choice.value = 'positive';
  await byText(app.container, 'button', 'Übertragsregel speichern').fire('click');
  assert.match(app.container.textContent, /Übertrag in diesen Monat0,00 € · Nur positiver Rest/);
  assert.match(app.container.textContent, /Planrest200,00/);
});

test('both leaf remains selectable for month and template, including archived history', async () => {
  const app = make();
  const next = structuredClone(app.data);
  next.ledger.categories.push({ id: 'mixed', name: 'Gemischt', type: 'both', archived: true });
  app.setData(next);
  const ledger = structuredClone(app.data.ledger);
  mount(app.container, app.ctx);
  inputAfter(app.container, 'Gesamtlimit in Euro (leer = kein Limit; 0 = echtes Nulllimit)').value = '100,00';
  inputAfter(app.container, 'Gemischt · Limit in Euro (leer = kein Kategorielimit)').value = '25,00';
  await byText(app.container, 'button', 'Monatsplan speichern').fire('click');
  assert.deepEqual(app.data.budget.months[0].categoryLimits, [{ categoryId: 'mixed', limitCents: 2500 }]);
  inputAfter(app.container, 'Vorlagenname').value = 'Gemischte Vorlage';
  inputAfter(app.container, 'Gesamtlimit der Vorlage in Euro (leer = kein Limit)').value = '100,00';
  inputAfter(app.container, 'Gemischt · Vorlagenlimit in Euro (leer = kein Limit)').value = '20,00';
  await byText(app.container, 'button', 'Vorlage anlegen').fire('click');
  assert.deepEqual(app.data.budget.templates[0].categoryLimits, [{ categoryId: 'mixed', limitCents: 2000 }]);
  assert.deepEqual(app.data.ledger, ledger);
});

test('planning aid fills budget fields with historical averages without saving automatically', async () => {
  const app = make();
  mount(app.container, app.ctx);
  assert.equal(app.data.budget.months.length, 0);
  await byText(app.container, 'button', 'Richtwerte in Monatsplan-Felder übernehmen').fire('click');
  assert.equal(app.data.budget.months.length, 0, 'must not save without explicit user click');
  assert.equal(inputAfter(app.container, 'Gesamtlimit in Euro (leer = kein Limit; 0 = echtes Nulllimit)').value, '360,00');
  assert.equal(inputAfter(app.container, 'Lebensmittel · Limit in Euro (leer = kein Kategorielimit)').value, '260,00');
  assert.equal(inputAfter(app.container, 'Sonstiges · Limit in Euro (leer = kein Kategorielimit)').value, '100,00');
  await byText(app.container, 'button', 'Monatsplan speichern').fire('click');
  assert.equal(app.data.budget.months[0].limitCents, 36000);
});
