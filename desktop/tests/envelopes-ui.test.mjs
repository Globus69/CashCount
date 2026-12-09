import test from 'node:test';
import assert from 'node:assert/strict';
import { mount } from '../ui/envelopes-ui.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';

class Node {
  constructor(tagName) { this.tagName = tagName; this.children = []; this.parent = null; this.textContent = ''; this.listeners = {}; this._value = ''; this.checked = false; this.disabled = false; this.style = {}; }
  appendChild(child) { child.parent = this; child.parentNode = this; this.children.push(child); return child; }
  replaceChildren(...children) { this.children = []; children.forEach((child) => this.appendChild(child)); }
  setAttribute(name, value) { this[name] = value; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  focus() { globalThis.document.activeElement = this; }
  get value() { return this.tagName === 'select' && !this._value ? this.children[0]?.value ?? '' : this._value; }
  set value(value) { this._value = value; }
  async click() { await this.listeners.click?.(); }
}
globalThis.document = { createElement: (tag) => new Node(tag), activeElement: null };

const walk = (node) => [node, ...node.children.flatMap(walk)];
const text = (node) => `${node.textContent} ${node.children.map(text).join(' ')}`;
const button = (root, label) => {
  const found = walk(root).find((node) => node.tagName === 'button' && node.textContent === label);
  assert.ok(found, `button ${label} missing`); return found;
};
const field = (root, label) => {
  const found = walk(root).find((node) => node.tagName === 'label' && node.children[0]?.textContent === label);
  assert.ok(found, `field ${label} missing`); return found.children[1];
};
const fixture = () => {
  const data = createEmptyDesktopData();
  data.ledger.settings.defaultAccountId = 'cash';
  data.ledger.accounts.push({ id: 'cash', name: 'Bar', startBalanceCents: 10000 });
  data.ledger.categories.push({ id: 'food', name: 'Essen', type: 'expense' }, { id: 'rent', name: 'Miete', type: 'expense' });
  data.envelopes.settings = { fundingAccountIds: ['cash'], overdraft: 'reject' };
  data.envelopes.buckets.push({ id: 'food-bucket', name: 'Lebensmittel', categoryIds: ['food'] }, { id: 'rent-bucket', name: 'Wohnen', categoryIds: ['rent'] });
  return normalizeDesktopData(data);
};
function screen(initial = fixture(), { failSave = false } = {}) {
  let data = initial; const listeners = new Set(); const notices = [];
  const container = new Node('main');
  const ctx = {
    getData: () => data,
    updateData: async (next) => { if (failSave) throw new Error('Speichern fehlgeschlagen'); data = normalizeDesktopData(next); listeners.forEach((listener) => listener()); return data; },
    today: () => '2026-03-09',
    notify: (...args) => notices.push(args),
    nativeRequest: async () => ({}),
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
  };
  const cleanup = mount(container, ctx);
  return { container, get data() { return data; }, notices, cleanup };
}

test('Überzuweisung bleibt sichtbar und echte Konten bleiben gleich', async () => {
  const ui = screen(); const ledger = structuredClone(ui.data.ledger);
  field(ui.container, 'Eurobetrag').value = '101,00';
  await button(ui.container, 'Jetzt zuweisen').click();
  assert.match(text(ui.container), /Zuweisung übersteigt gedecktes Geld/);
  assert.equal(ui.data.envelopes.allocations.length, 0);
  assert.deepEqual(ui.data.ledger, ledger);
  field(ui.container, 'Eurobetrag').value = '60,00';
  await button(ui.container, 'Jetzt zuweisen').click();
  assert.equal(ui.data.envelopes.allocations[0].amountCents, 6000);
  assert.match(text(ui.container), /Noch unzugewiesen\s+40,00/);
  assert.deepEqual(ui.data.ledger, ledger);
  ui.cleanup();
});

test('virtuelle Verschiebung, Änderung und Defizit ohne Ledger-Mutation', async () => {
  const data = fixture();
  data.envelopes.allocations.push({ id: 'a', month: '2026-03', bucketId: 'food-bucket', amountCents: 6000 });
  const ui = screen(data); const ledger = structuredClone(ui.data.ledger);
  field(ui.container, 'Eurobetrag verschieben').value = '20,00';
  await button(ui.container, 'Virtuell verschieben').click();
  assert.deepEqual(ui.data.envelopes.allocations.map((a) => a.amountCents), [4000, 2000]);
  assert.deepEqual(ui.data.ledger, ledger);
  ui.data.ledger.transactions.push({ id: 'expense', date: '2026-03-08', type: 'expense', amountCents: 5000, accountId: 'cash', categoryId: 'food' });
  ui.container.replaceChildren();
  const rerender = mount(ui.container, { getData: () => ui.data, updateData: async () => ui.data, today: () => '2026-03-09', subscribe: () => () => {} });
  assert.match(text(ui.container), /Defizit 10,00/);
  assert.match(text(ui.container), /Echter Istbestand der gewählten Konten\s+50,00/);
  rerender(); ui.cleanup();
});

test('Geplante Zielrate reserviert kein Geld und geplante Einnahmen finanzieren nicht', async () => {
  const data = fixture();
  data.goals.push({ id: 'holiday', name: 'Reise', targetCents: 50000, monthlyContributionCents: 3000 });
  data.plans.events.push({ id: 'pay', date: '2026-03-10', type: 'income', amountCents: 100000, accountId: 'cash', categoryId: 'income' });
  data.ledger.categories.push({ id: 'income', name: 'Einnahmen', type: 'income' });
  const ui = screen(normalizeDesktopData(data));
  assert.match(text(ui.container), /Noch unzugewiesen\s+100,00/);
  field(ui.container, 'Eurobetrag').value = '101,00';
  await button(ui.container, 'Jetzt zuweisen').click();
  assert.match(text(ui.container), /Zuweisung übersteigt gedecktes Geld/);
  assert.equal(ui.data.envelopes.allocations.length, 0);
  ui.cleanup();
});

test('Modus, Kontoauswahl, Umschlagpflege und Archivierung', async () => {
  const data = fixture();
  data.ledger.accounts.push({ id: 'bank', name: 'Bank', startBalanceCents: 5000 });
  data.envelopes.settings = null;
  const ui = screen(normalizeDesktopData(data));
  assert.match(text(ui.container), /Umschläge sind deaktiviert/);
  field(ui.container, 'Bar').checked = true;
  field(ui.container, 'Bank').checked = true;
  await button(ui.container, 'Umschläge aktivieren').click();
  assert.deepEqual(ui.data.envelopes.settings.fundingAccountIds, ['cash', 'bank']);
  assert.match(text(ui.container), /150,00/);
  field(ui.container, 'Neuer Umschlag').value = 'Freizeit';
  await button(ui.container, 'Umschlag anlegen').click();
  assert.equal(ui.data.envelopes.buckets.at(-1).name, 'Freizeit');
  const articles = walk(ui.container).filter((node) => node.tagName === 'article');
  await button(articles.at(-1), 'Archivieren').click();
  assert.equal(ui.data.envelopes.buckets.at(-1).archived, true);
  await button(ui.container, 'Zuweisungen löschen und deaktivieren').click();
  assert.equal(ui.data.envelopes.settings, null);
  assert.equal(ui.data.envelopes.buckets.at(-1).name, 'Freizeit');
  ui.cleanup();
});

test('doppelte Kategoriezuordnung wird in der Oberfläche verhindert', async () => {
  const ui = screen();
  const articles = walk(ui.container).filter((node) => node.tagName === 'article');
  const rent = articles[1];
  const blocked = walk(rent).find((node) => node.tagName === 'label' && /Essen \(bereits zugeordnet\)/.test(text(node)));
  assert.ok(blocked);
  assert.equal(blocked.children[1].disabled, true);
  ui.cleanup();
});

test('both-Blatt lässt sich auch archiviert einem Umschlag zuordnen', async () => {
  const data = fixture();
  data.ledger.categories.push({ id: 'both-leaf', name: 'Gemischt', type: 'both', archived: true });
  const ui = screen(normalizeDesktopData(data));
  const ledger = structuredClone(ui.data.ledger);
  field(ui.container, 'Neuer Umschlag').value = 'Gemischt-Umschlag';
  field(ui.container, 'Gemischt').checked = true;
  await button(ui.container, 'Umschlag anlegen').click();
  assert.deepEqual(ui.data.envelopes.buckets.at(-1).categoryIds, ['both-leaf']);
  assert.deepEqual(ui.data.ledger, ledger);
  ui.cleanup();
});

test('expliziter Zielbezug reserviert nur zugewiesene Umschlagmittel einmal', async () => {
  const data = fixture();
  data.goals.push({ id: 'trip', name: 'Reise', targetCents: 10000, monthlyContributionCents: 10000 });
  const ui = screen(normalizeDesktopData(data));
  assert.match(text(ui.container), /Noch unzugewiesen\s+100,00/);
  const first = walk(ui.container).find((node) => node.tagName === 'article');
  field(first, 'Zielbezug (optional)').value = 'trip';
  await button(first, 'Änderungen speichern').click();
  assert.equal(ui.data.envelopes.buckets[0].goalId, 'trip');
  field(ui.container, 'Eurobetrag').value = '60,00';
  await button(ui.container, 'Jetzt zuweisen').click();
  assert.match(text(ui.container), /Virtuell reserviert in Umschlägen\s+60,00/);
  assert.match(text(ui.container), /Noch unzugewiesen\s+40,00/);
  ui.cleanup();
});

test('fehlgeschlagene Zuweisung behält den Betrag zur Korrektur', async () => {
  const ui = screen();
  field(ui.container, 'Eurobetrag').value = '101,00';
  await button(ui.container, 'Jetzt zuweisen').click();
  assert.equal(field(ui.container, 'Eurobetrag').value, '101,00');
  ui.cleanup();
});

function assertFieldError(ui, control, expectedValue, before, message) {
  assert.equal(globalThis.document.activeElement, control, 'Fehlerfeld erhält Fokus');
  assert.equal(control['aria-invalid'], 'true');
  const detail = walk(ui.container).find((node) => node.id === control['aria-describedby']);
  assert.ok(detail, 'Feldfehlermeldung ist im DOM vorhanden');
  assert.match(detail.textContent, message);
  if (expectedValue !== undefined) assert.equal(control.type === 'checkbox' ? control.checked : control.value, expectedValue);
  assert.deepEqual(ui.data, before, 'fehlgeschlagene Aktion ändert den Zustand nicht');
  assert.equal(ui.notices.some((notice) => notice[1] === 'success'), false, 'kein falscher Erfolg');
}

test('Feldfehler und Fokus für Anlegen, Bearbeiten, Zuweisen, Ändern, Verschieben und Kontoauswahl', async () => {
  const cases = [
    {
      label: 'Anlegen', setup: (ui) => { field(ui.container, 'Neuer Umschlag').value = 'Lebensmittel'; },
      action: 'Umschlag anlegen', get: (ui) => field(ui.container, 'Neuer Umschlag'), value: 'Lebensmittel', message: /existiert bereits/,
    },
    {
      label: 'Bearbeiten', setup: (ui) => { field(walk(ui.container).find((node) => node.tagName === 'article'), 'Name').value = 'Wohnen'; },
      action: 'Änderungen speichern', get: (ui) => field(walk(ui.container).find((node) => node.tagName === 'article'), 'Name'), value: 'Wohnen', message: /existiert bereits/,
    },
    {
      label: 'Zuweisen', setup: (ui) => { field(ui.container, 'Eurobetrag').value = '101,00'; },
      action: 'Jetzt zuweisen', get: (ui) => field(ui.container, 'Eurobetrag'), value: '101,00', message: /Zuweisung übersteigt/,
    },
    {
      label: 'Ändern', allocation: true, setup: (ui) => { field(ui.container, 'Eurobetrag ändern').value = '101,00'; },
      action: 'Zuweisung ändern', get: (ui) => field(ui.container, 'Eurobetrag ändern'), value: '101,00', message: /Zuweisung übersteigt/,
    },
    {
      label: 'Verschieben', allocation: true, setup: (ui) => { field(ui.container, 'Eurobetrag verschieben').value = '70,00'; },
      action: 'Virtuell verschieben', get: (ui) => field(ui.container, 'Eurobetrag verschieben'), value: '70,00', message: /insufficient source allocation/,
    },
    {
      label: 'Kontoauswahl', setup: (ui) => { field(ui.container, 'Bar').checked = false; },
      action: 'Konten und Regel speichern', get: (ui) => field(ui.container, 'Bar'), value: false, message: /Mindestens ein Finanzierungskonto/,
    },
  ];
  for (const item of cases) {
    const data = fixture();
    if (item.allocation) data.envelopes.allocations.push({ id: 'a', month: '2026-03', bucketId: 'food-bucket', amountCents: 6000 });
    const ui = screen(data);
    item.setup(ui);
    const before = structuredClone(ui.data);
    await button(ui.container, item.action).click();
    assertFieldError(ui, item.get(ui), item.value, before, item.message);
    ui.cleanup();
  }
});

test('DOM-Speicherfehler behält Eingabe, Fokus und Zustand ohne Erfolgsmeldung', async () => {
  const ui = screen(fixture(), { failSave: true });
  field(ui.container, 'Neuer Umschlag').value = 'Freizeit';
  const before = structuredClone(ui.data);
  await button(ui.container, 'Umschlag anlegen').click();
  assertFieldError(ui, field(ui.container, 'Neuer Umschlag'), 'Freizeit', before, /Speichern fehlgeschlagen/);
  ui.cleanup();
});
