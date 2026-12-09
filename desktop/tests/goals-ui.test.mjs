import test from 'node:test';
import assert from 'node:assert/strict';
import { mount, parseGoalEuro } from '../ui/goals-ui.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';

class Node {
  constructor(tagName) { this.tagName = tagName; this.children = []; this.listeners = new Map(); this.value = ''; this._text = ''; }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(node => node.textContent).join(''); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; this._text = ''; }
  setAttribute(name, value) { this[name] = value; }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  fire(name) { return this.listeners.get(name)?.(); }
}
const walk = root => [root, ...root.children.flatMap(walk)];
const find = (root, tag, text) => {
  const found = walk(root).find(node => node.tagName === tag && node.textContent === text);
  assert.ok(found, `Missing ${tag}: ${text}`); return found;
};
const control = (root, label) => find(root, 'label', label).children.find(node => node.tagName === 'input');

function fixture() {
  const initial = createEmptyDesktopData();
  initial.ledger.accounts.push({ id: 'bank', name: 'Testbank', startBalanceCents: 100000 });
  initial.ledger.categories.push({ id: 'insurance', name: 'Versicherung', type: 'expense' });
  let data = normalizeDesktopData(initial);
  const listeners = new Set(), notices = [];
  const ctx = {
    getData: () => structuredClone(data),
    updateData: async next => { data = normalizeDesktopData(next); for (const listener of listeners) listener(); return data; },
    today: () => '2027-01-15', notify: (message, kind) => notices.push({ message, kind }),
    nativeRequest: async () => { throw new Error('unexpected native request'); },
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
  };
  return { container: new Node('root'), ctx, notices, listeners, get data() { return data; } };
}

test('Euro parser keeps exact cents and rejects unsafe values', () => {
  assert.equal(parseGoalEuro('600,01'), 60001);
  for (const value of ['1.20', '-1', '1,234', '90071992547410']) assert.throws(() => parseGoalEuro(value));
});

test('one euro annual plan shows the cent remainder and today excludes future funding', () => {
  const originalDocument = globalThis.document;
  globalThis.document = { createElement: tag => new Node(tag) };
  try {
    const app = fixture();
    const next = structuredClone(app.data);
    next.ledger.accounts[0].startBalanceCents = 0;
    next.ledger.categories.push({ id: 'income', name: 'Einnahme', type: 'income' });
    next.ledger.transactions.push({ id: 'future', date: '2026-12-20', type: 'income',
      amountCents: 10_000, accountId: 'bank', categoryId: 'income' });
    next.goals.push({ id: 'goal', name: 'Jahresziel', targetCents: 100,
      monthlyContributionCents: 8, assignments: [] });
    next.envelopes.settings = { fundingAccountIds: ['bank'], overdraft: 'reject' };
    next.envelopes.buckets.push({ id: 'bucket', name: 'Rücklage', categoryIds: ['insurance'], goalId: 'goal' });
    next.envelopes.allocations.push({ id: 'allocation', month: '2026-12', bucketId: 'bucket', amountCents: 100 });
    const ctx = { ...app.ctx, today: () => '2026-12-09', getData: () => structuredClone(next) };
    mount(app.container, ctx);
    assert.match(app.container.textContent, /Centrest in der 12\. Planrate0,04 € zusätzlich; 12\. Rate 0,12 €/);
    assert.match(app.container.textContent, /zum 2026-12-09/);
    assert.match(app.container.textContent, /Durch Umschlag für dieses Ziel nachgewiesen0,00 €/);
  } finally { globalThis.document = originalDocument; }
});

test('goal CRUD, virtual correction, archive and cleanup preserve ledger', async () => {
  const originalDocument = globalThis.document;
  globalThis.document = { createElement: tag => new Node(tag) };
  try {
    const app = fixture(); const originalLedger = structuredClone(app.data.ledger);
    const cleanup = mount(app.container, app.ctx);
    control(app.container, 'Name').value = '<Versicherung>';
    control(app.container, 'Jahreskosten / Zielbetrag in Euro').value = '600,01';
    control(app.container, 'Fälligkeitsdatum').value = '2027-06-30';
    await find(app.container, 'button', 'Ziel anlegen').fire('click');
    assert.equal(app.data.goals.length, 1);
    assert.equal(app.data.goals[0].purposeId, app.data.goals[0].id);
    assert.equal(app.data.goals[0].targetCents, 60001);
    assert.match(app.container.textContent, /Jahreskostenrate \(1\/12, nur Plan\)50,00/);
    assert.match(app.container.textContent, /Nötige Monatsrate bis Fälligkeit100,00/);
    assert.equal(walk(app.container).filter(node => node.tagName === 'script').length, 0);
    control(app.container, 'Zuweisung in Euro (0 entfernt sie)').value = '100,00';
    await find(app.container, 'button', 'Monatszuweisung speichern').fire('click');
    assert.equal(app.data.goals[0].assignments[0].assignedCents, 10000);
    assert.match(app.container.textContent, /Geplant, aber ungedeckt100,00/);
    control(app.container, 'Virtuelle Entnahme / Korrektur in Euro').value = '20,00';
    await find(app.container, 'button', 'Virtuelle Entnahme korrigieren').fire('click');
    assert.equal(app.data.goals[0].assignments[0].assignedCents, 8000);
    control(app.container, 'Zuweisung in Euro (0 entfernt sie)').value = '0';
    await find(app.container, 'button', 'Monatszuweisung speichern').fire('click');
    assert.equal(app.data.goals[0].assignments.length, 0);
    await find(app.container, 'button', 'Ziel bearbeiten').fire('click');
    control(app.container, 'Jahreskosten / Zielbetrag in Euro').value = '700,00';
    await find(app.container, 'button', 'Änderungen speichern').fire('click');
    assert.equal(app.data.goals[0].targetCents, 70000);
    await find(app.container, 'button', 'Ziel archivieren').fire('click');
    assert.equal(app.data.goals[0].archived, true);
    assert.deepEqual(app.data.ledger, originalLedger);
    cleanup(); assert.equal(app.container.children.length, 0); assert.equal(app.listeners.size, 0);
  } finally { globalThis.document = originalDocument; }
});

test('invalid form leaves snapshot unchanged and shows an error', async () => {
  const originalDocument = globalThis.document;
  globalThis.document = { createElement: tag => new Node(tag) };
  try {
    const app = fixture(); mount(app.container, app.ctx);
    control(app.container, 'Name').value = 'Fehler';
    control(app.container, 'Jahreskosten / Zielbetrag in Euro').value = '1,234';
    control(app.container, 'Fälligkeitsdatum').value = '2027-02-30';
    await find(app.container, 'button', 'Ziel anlegen').fire('click');
    assert.equal(app.data.goals.length, 0);
    assert.equal(app.notices.at(-1).kind, 'error');
  } finally { globalThis.document = originalDocument; }
});

test('both leaf can be selected for an expense goal without changing ledger', async () => {
  const originalDocument = globalThis.document;
  globalThis.document = { createElement: tag => new Node(tag) };
  try {
    const app = fixture();
    const next = structuredClone(app.data);
    next.ledger.categories.push({ id: 'both-leaf', name: 'Gemischt', type: 'both', archived: true });
    const originalLedger = structuredClone(next.ledger);
    const ctx = { ...app.ctx, getData: () => structuredClone(next), updateData: async updated => {
      next.goals = normalizeDesktopData(updated).goals;
      return updated;
    } };
    mount(app.container, ctx);
    const picker = walk(app.container).find(node => node.tagName === 'select' && node['aria-label'] === 'Ausgabenkategorie für Ziel');
    assert.ok(picker.children.some(option => option.value === 'both-leaf'));
    picker.value = 'both-leaf';
    control(app.container, 'Name').value = 'Gemischtes Ziel';
    control(app.container, 'Jahreskosten / Zielbetrag in Euro').value = '12,00';
    control(app.container, 'Fälligkeitsdatum').value = '2027-06-30';
    await find(app.container, 'button', 'Ziel anlegen').fire('click');
    assert.equal(next.goals[0].categoryId, 'both-leaf');
    assert.deepEqual(next.ledger, originalLedger);
  } finally { globalThis.document = originalDocument; }
});

test('Fehler bewahrt Zielentwurf und leere Fälligkeit ist erlaubt', async () => {
  const originalDocument = globalThis.document;
  globalThis.document = { createElement: tag => new Node(tag) };
  try {
    const app = fixture(); mount(app.container, app.ctx);
    control(app.container, 'Name').value = 'Reise';
    control(app.container, 'Jahreskosten / Zielbetrag in Euro').value = '1,234';
    await find(app.container, 'button', 'Ziel anlegen').fire('click');
    assert.equal(control(app.container, 'Name').value, 'Reise');
    assert.equal(control(app.container, 'Jahreskosten / Zielbetrag in Euro').value, '1,234');
    control(app.container, 'Jahreskosten / Zielbetrag in Euro').value = '100,00';
    await find(app.container, 'button', 'Ziel anlegen').fire('click');
    assert.equal(app.data.goals[0].dueDate, null);
  } finally { globalThis.document = originalDocument; }
});

test('fehlgeschlagenes Bearbeiten behält Bearbeitungsmodus und Werte', async () => {
  const originalDocument = globalThis.document;
  globalThis.document = { createElement: tag => new Node(tag) };
  try {
    const app = fixture();
    const next = structuredClone(app.data);
    next.goals.push({ id: 'g', purposeId: 'g', name: 'Altes Ziel', targetCents: 10000, monthlyContributionCents: 833, assignments: [] });
    const ctx = { ...app.ctx, getData: () => structuredClone(next), updateData: async () => { throw new Error('Speichern fehlgeschlagen'); } };
    mount(app.container, ctx);
    await find(app.container, 'button', 'Ziel bearbeiten').fire('click');
    control(app.container, 'Name').value = 'Neuer Name';
    await find(app.container, 'button', 'Änderungen speichern').fire('click');
    assert.equal(control(app.container, 'Name').value, 'Neuer Name');
    find(app.container, 'button', 'Änderungen speichern');
  } finally { globalThis.document = originalDocument; }
});
