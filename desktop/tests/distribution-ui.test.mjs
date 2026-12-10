// Bedien- und Zustandstests des Verteilungsbildschirms.
// Der Screen darf nie selbst speichern: geprüft wird, dass jede Aenderung ueber die Helfer aus
// core/distribution-edit.mjs laeuft und anschliessend eine neue Wurzel an ctx.updateData geht.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mount } from '../ui/distribution-ui.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';

// ---------------------------------------------------------------- Minimales DOM

class TestNode {
  constructor(tagName) {
    this.tagName = String(tagName).toLowerCase();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.attributes = {};
    this.className = '';
    this._value = '';
    this.checked = false;
    this.selected = false;
    this.disabled = false;
    this.style = {};
    this.dataset = {};
    this._text = '';
  }
  get value() {
    if (this.tagName === 'select') {
      const options = this.children.filter((child) => child.tagName === 'option');
      const chosen = options.find((option) => option.selected);
      if (chosen) return chosen.value;
      return options.length ? options[0].value : '';
    }
    return this._value;
  }
  set value(next) {
    this._value = String(next);
    this.attributes.value = this._value;
    if (this.tagName === 'select') {
      for (const option of this.children) {
        if (option.tagName !== 'option') continue;
        option.selected = option.value === this._value;
      }
    }
  }
  get textContent() { return this._text + this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this._text = String(value); }
  append(...nodes) { for (const item of nodes) this.appendChild(item); }
  appendChild(item) {
    const node = typeof item === 'string' ? new TestText(item) : item;
    if (node.parentNode) {
      const index = node.parentNode.children.indexOf(node);
      if (index >= 0) node.parentNode.children.splice(index, 1);
    }
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  prepend(...nodes) {
    for (const item of nodes.reverse()) {
      const node = typeof item === 'string' ? new TestText(item) : item;
      if (node.parentNode) {
        const index = node.parentNode.children.indexOf(node);
        if (index >= 0) node.parentNode.children.splice(index, 1);
      }
      node.parentNode = this;
      this.children.unshift(node);
    }
  }
  replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = String(value); this[name] = String(value); }
  getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
  removeAttribute(name) { delete this.attributes[name]; delete this[name]; }
  addEventListener(name, callback) {
    const list = this.listeners.get(name) || [];
    list.push(callback);
    this.listeners.set(name, list);
  }
  async fire(name, extra = {}) {
    const event = { target: this, preventDefault() {}, stopPropagation() {}, key: '', ...extra };
    for (const callback of this.listeners.get(name) || []) await callback(event);
    if (name === 'click' && this.getAttribute('type') === 'submit') {
      const form = this.closest('form');
      if (form) await form.fire('submit', { target: form });
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  closest(tag) {
    let current = this;
    while (current) {
      if (current.tagName === tag) return current;
      current = current.parentNode;
    }
    return null;
  }
  focus() { if (globalThis.document) globalThis.document.activeElement = this; }
}

class TestText extends TestNode {
  constructor(value) { super('#text'); this._text = String(value); }
}

globalThis.document = {
  createElement: (tag) => new TestNode(tag),
  createTextNode: (text) => new TestText(text),
  activeElement: null,
};

const walk = (node) => [node, ...node.children.flatMap(walk)];
const all = (root, tag) => walk(root).filter((node) => node.tagName === tag);
const byClass = (root, name) => walk(root).filter((node) => String(node.className || '').split(' ').includes(name));
const button = (root, label) => {
  const buttons = all(root, 'button');
  const exact = buttons.find((node) => node.textContent.trim() === label);
  return exact || buttons.find((node) => node.textContent.includes(label));
};
const tab = (root, label) => all(root, 'button').find((node) => node.getAttribute('role') === 'tab' && node.textContent.trim() === label);
const control = (root, label) => {
  const caption = all(root, 'label').find((node) => node.textContent.trim().startsWith(label));
  if (!caption) return null;
  const id = caption.getAttribute('for');
  if (!id) return null;
  return walk(root).find((node) => node.id === id) || null;
};
const type = async (input, value) => {
  input.value = value;
  await input.fire('input');
};
const choose = async (input, value) => {
  input.value = value;
  await input.fire('change');
};

// ---------------------------------------------------------------- Daten

const MONTH = '2026-03';

function makeData(options = {}) {
  const root = createEmptyDesktopData();
  root.ledger.accounts.push({ id: 'acc', name: 'Giro', startBalanceCents: 0 });
  root.ledger.categories.push({ id: 'food', name: 'Lebensmittel', type: 'expense' });
  root.ledger.categories.push({ id: 'fun', name: 'Freizeit', type: 'expense' });
  root.ledger.transactions.push({ id: 't1', date: '2026-03-05', type: 'expense', amountCents: 2500, accountId: 'acc', categoryId: 'food' });
  if (options.recurring) {
    root.ledger.recurring.push({ id: 'rec-1', type: 'expense', amountCents: 5000, accountId: 'acc', categoryId: 'fun', interval: 'monthly', startDate: '2026-01-05', name: 'Kino' });
  }
  if (options.bucket) root.envelopes.buckets.push({ id: 'b1', name: 'Kleidung', categoryIds: [] });
  const months = options.months || [{ month: MONTH, limitCents: 100000, categoryLimits: [] }];
  root.budget.months = months;
  root.budget.areas = options.areas || [{ id: 'a1', name: 'Rücklagen', kind: 'reserve' }];
  root.budget.allocations = options.allocations || [];
  return normalizeDesktopData(root);
}

function makeApp(options = {}) {
  let data = makeData(options);
  const listeners = new Set();
  const notices = [];
  const saves = [];
  const ctx = {
    getData: () => structuredClone(data),
    updateData: async (next) => {
      saves.push(next);
      data = normalizeDesktopData(next);
      for (const listener of listeners) listener();
      return data;
    },
    today: () => '2026-03-15',
    notify: (message, kind) => notices.push({ message, kind }),
    nativeRequest: async () => { throw new Error('Kein Native-Aufruf erwartet.'); },
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
  };
  const container = new TestNode('div');
  return {
    container, ctx, notices, saves,
    get data() { return data; },
    setData(next) { data = normalizeDesktopData(next); },
  };
}

const mountApp = (options) => {
  const app = makeApp(options);
  const cleanup = mount(app.container, app.ctx);
  return Object.assign(app, { cleanup });
};

const buttonExact = (root, label) => all(root, 'button').find((node) => node.textContent.trim() === label);
const selectFor = (root, label) => {
  for (const caption of all(root, 'label').filter((node) => node.textContent.trim() === label)) {
    const id = caption.getAttribute('for');
    const target = id ? walk(root).find((node) => node.id === id) : null;
    if (target && target.tagName === 'select') return target;
  }
  return null;
};
const radioFor = (root, label) => {
  for (const caption of all(root, 'label').filter((node) => node.textContent.trim() === label)) {
    const id = caption.getAttribute('for');
    const target = id ? walk(root).find((node) => node.id === id) : null;
    if (target && target.tagName === 'input') return target;
  }
  return null;
};

test('Kennzahlen zeigen keine Element-Fragmente im sichtbaren Text', () => {
  const app = mountApp({
    areas: [{ id: 'a1', name: 'Rücklagen', kind: 'reserve' }],
    allocations: [{ id: 'p1', month: MONTH, areaId: 'a1', label: 'Miete', amountCents: 40000, priority: 'must', costType: 'fixed' }],
  });
  const text = app.container.textContent;
  assert.doesNotMatch(text, /\[object /, 'Kein Element-Fragment im Text (Hinweiszeichen und Text getrennt anlegen)');
  assert.match(text, /Noch nicht verplant/);
  assert.match(text, /Muss-Posten gedeckt/);
  // Die Beschriftung der Kennzahl muss reiner Text bleiben: sonst berechnet WebKit
  // fuer den <dt> keinen Namen mehr und Screenreader lesen die Kennzahl nicht vor.
  for (const label of ['Noch nicht verplant', 'Muss-Posten gedeckt']) {
    const term = all(app.container, 'dt').find((node) => node.textContent.trim() === label);
    assert.ok(term, `Kennzahl beschriftet: ${label}`);
    assert.ok(term.children.every((child) => child.tagName === '#text'), `Beschriftung ${label} enthaelt kein Element`);
  }
});

test('Leerzustand ohne Bereiche bietet Standardbereiche und eigenen Bereich an', () => {
  const app = mountApp({ areas: [] });
  assert.match(app.container.textContent, /Noch keine Bereiche/);
  assert.ok(button(app.container, 'Standardbereiche anlegen'));
  assert.ok(button(app.container, 'Eigenen Bereich anlegen'));
  assert.equal(all(app.container, 'h1').length, 0, 'der Screen setzt keine eigene h1');
  const headings = all(app.container, 'h2');
  assert.ok(headings.length >= 1);
  assert.equal(headings[0].textContent, 'Wofür ist das Geld eingeplant?');
});

test('Monatsnavigation wechselt den Monat und meldet ihn', async () => {
  const app = mountApp();
  assert.match(app.container.textContent, /März 2026/);
  await button(app.container, 'Vormonat').fire('click');
  assert.match(app.container.textContent, /Februar 2026/);
  await button(app.container, 'Folgemonat').fire('click');
  assert.match(app.container.textContent, /März 2026/);
});

test('Reiter melden aria-selected als true oder false und sind per Pfeiltaste bedienbar', async () => {
  const app = mountApp();
  const tabs = all(app.container, 'button').filter((node) => node.getAttribute('role') === 'tab');
  assert.equal(tabs.length, 4);
  for (const node of tabs) assert.ok(['true', 'false'].includes(node.getAttribute('aria-selected')));
  const list = all(app.container, 'div').find((node) => node.getAttribute('role') === 'tablist');
  await list.fire('keydown', { key: 'ArrowRight' });
  const selected = all(app.container, 'button').filter((node) => node.getAttribute('role') === 'tab' && node.getAttribute('aria-selected') === 'true');
  assert.equal(selected.length, 1);
  assert.equal(selected[0].textContent.trim(), 'Monats-Matrix');
});

test('Versteckte Reiter-Panels sind als hidden markiert und belegen keinen Platz', async () => {
  const { readFileSync } = await import('node:fs');
  const app = mountApp();
  const panels = all(app.container, 'div').filter((node) => node.getAttribute('role') === 'tabpanel');
  assert.equal(panels.length, 4);
  const shown = panels.filter((node) => node.getAttribute('hidden') === null);
  assert.equal(shown.length, 1, 'genau ein Reiter-Panel ist sichtbar');
  for (const node of panels) {
    if (node === shown[0]) continue;
    assert.equal(node.getAttribute('hidden'), 'true');
  }
  await tab(app.container, 'Jahr').fire('click');
  const after = all(app.container, 'div').filter((node) => node.getAttribute('role') === 'tabpanel');
  const stillShown = after.filter((node) => node.getAttribute('hidden') === null);
  assert.equal(stillShown.length, 1);
  assert.equal(stillShown[0].getAttribute('aria-labelledby'), tab(app.container, 'Jahr').getAttribute('id'));
  // Ohne eigene Regel hebt .vm-panel{display:grid} die Browser-Vorgabe
  // [hidden]{display:none} auf: die inaktiven Panels belegen dann Platz und
  // bleiben im Screenreader-Baum sichtbar.
  const css = readFileSync(new URL('../ui/distribution.css', import.meta.url), 'utf8');
  assert.match(css, /\.vm-panel\[hidden\]\{display:none\}/);
});

test('Leerzustaende der Reiter starten auf gleicher Hoehe', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../ui/distribution.css', import.meta.url), 'utf8');
  assert.match(css, /\.state-card\{[^}]*margin:8px auto/);
});

test('Betrag zur Verfügung festlegen speichert den Monatsbetrag', async () => {
  const app = mountApp({ months: [{ month: MONTH, limitCents: null, categoryLimits: [] }] });
  await button(app.container, 'Betrag festlegen').fire('click');
  const input = control(app.container, 'Betrag zur Verfügung in Euro');
  assert.ok(input);
  await type(input, '3000');
  await button(app.container, 'Betrag speichern').fire('click');
  assert.equal(app.data.budget.months[0].limitCents, 300000);
  assert.equal(app.saves.length, 1);
});

test('Standardbereiche anlegen legt die fünf Standardbereiche an', async () => {
  const app = mountApp({ areas: [] });
  await button(app.container, 'Standardbereiche anlegen').fire('click');
  assert.equal(app.data.budget.areas.length, 5);
  assert.deepEqual(app.data.budget.areas.map((row) => row.name).sort(),
    ['Dauerausgaben', 'Einmalig', 'Rücklagen', 'Variable/Umschläge', 'Wiederkehrende']);
});

test('Bereich hinzufügen legt einen eigenen Bereich an', async () => {
  const app = mountApp();
  await button(app.container, 'Bereich hinzufügen').fire('click');
  await type(control(app.container, 'Name des Bereichs'), 'Urlaub');
  await choose(control(app.container, 'Art des Bereichs'), 'oneoff');
  await button(app.container, 'Bereich anlegen').fire('click');
  const area = app.data.budget.areas.find((row) => row.name === 'Urlaub');
  assert.ok(area);
  assert.equal(area.kind, 'oneoff');
  assert.equal(app.saves.length, 1);
});

test('Bereich bearbeiten benennt einen Bereich um', async () => {
  const app = mountApp();
  await button(app.container, 'Bereich bearbeiten').fire('click');
  await type(control(app.container, 'Name des Bereichs'), 'Sonderposten');
  await button(app.container, 'Änderungen speichern').fire('click');
  assert.equal(app.data.budget.areas[0].name, 'Sonderposten');
});

test('Bereich löschen wird verhindert, solange Posten daran hängen', async () => {
  const app = mountApp({ allocations: [{ id: 'x1', month: MONTH, areaId: 'a1', label: 'Miete', amountCents: 10000 }] });
  await button(app.container, 'Bereich löschen').fire('click');
  assert.match(app.container.textContent, /Der Bereich kann nicht gelöscht werden/);
  assert.equal(app.data.budget.areas.length, 1);
  assert.equal(app.saves.length, 0, 'es wurde nichts gespeichert');
});

test('Bereich löschen ohne Posten entfernt den Bereich', async () => {
  const app = mountApp();
  await button(app.container, 'Bereich löschen').fire('click');
  assert.equal(app.data.budget.areas.length, 0);
  assert.equal(app.saves.length, 1);
});

test('Posten anlegen speichert Bezeichnung und Betrag als Plan', async () => {
  const app = mountApp();
  await button(app.container, 'Posten hinzufügen').fire('click');
  await type(control(app.container, 'Bezeichnung'), 'Miete');
  await type(control(app.container, 'Betrag in Euro'), '120,50');
  await button(app.container, 'Posten anlegen').fire('click');
  const allocation = app.data.budget.allocations[0];
  assert.equal(allocation.label, 'Miete');
  assert.equal(allocation.amountCents, 12050);
  assert.equal(allocation.areaId, 'a1');
  assert.equal(app.saves.length, 1);
});

test('Posten bearbeiten ändert den Betrag', async () => {
  const app = mountApp({ allocations: [{ id: 'x1', month: MONTH, areaId: 'a1', label: 'Miete', amountCents: 10000 }] });
  await button(app.container, 'Bearbeiten').fire('click');
  await type(control(app.container, 'Betrag in Euro'), '200');
  await button(app.container, 'Änderungen speichern').fire('click');
  assert.equal(app.data.budget.allocations[0].amountCents, 20000);
  assert.equal(app.data.budget.allocations[0].label, 'Miete');
});

test('Posten löschen fragt nach und entfernt den Posten', async () => {
  const app = mountApp({ allocations: [{ id: 'x1', month: MONTH, areaId: 'a1', label: 'Miete', amountCents: 10000 }] });
  await button(app.container, 'Bearbeiten').fire('click');
  await button(app.container, 'Posten löschen').fire('click');
  assert.match(app.container.textContent, /Posten „Miete“ löschen\?/);
  await button(app.container, 'Posten löschen').fire('click');
  assert.equal(app.data.budget.allocations.length, 0);
});

test('Ein Wechsel der Verknüpfung entfernt den alten Bezug ausdrücklich', async () => {
  const app = mountApp({
    bucket: true,
    allocations: [{ id: 'x1', month: MONTH, areaId: 'a1', label: 'Miete', amountCents: 10000, categoryId: 'food' }],
  });
  await button(app.container, 'Bearbeiten').fire('click');
  await radioFor(app.container, 'Umschlag').fire('change');
  await choose(selectFor(app.container, 'Umschlag'), 'b1');
  await button(app.container, 'Änderungen speichern').fire('click');
  const allocation = app.data.budget.allocations[0];
  assert.equal(allocation.bucketId, 'b1');
  assert.equal(allocation.categoryId, undefined, 'der alte Bezug muss mit null entfernt werden');
});

test('Priorität und Kostenart werden nie vorbelegt', async () => {
  const app = mountApp();
  await button(app.container, 'Posten hinzufügen').fire('click');
  const priority = control(app.container, 'Priorität');
  assert.equal(priority.value, '');
  assert.equal(priority.children[0].textContent, 'Nicht gesetzt');
  const cost = control(app.container, 'Kostenart');
  assert.equal(cost.value, '');
  assert.match(cost.children[0].textContent, /^Wie Bereich/);
  await type(control(app.container, 'Bezeichnung'), 'Posten');
  await type(control(app.container, 'Betrag in Euro'), '10');
  await button(app.container, 'Posten anlegen').fire('click');
  const allocation = app.data.budget.allocations[0];
  assert.equal(allocation.priority, undefined);
  assert.equal(allocation.costType, undefined);
});

test('Priorität wird nur gesetzt, wenn sie ausdrücklich gewählt wurde', async () => {
  const app = mountApp();
  await button(app.container, 'Posten hinzufügen').fire('click');
  await choose(control(app.container, 'Priorität'), 'must');
  await type(control(app.container, 'Bezeichnung'), 'Pflicht');
  await type(control(app.container, 'Betrag in Euro'), '25');
  await button(app.container, 'Posten anlegen').fire('click');
  assert.equal(app.data.budget.allocations[0].priority, 'must');
});

test('Vorschläge prüfen und übernehmen legt einen Posten aus einer wiederkehrenden Buchung an', async () => {
  const app = mountApp({
    recurring: true,
    areas: [{ id: 'a1', name: 'Rücklagen', kind: 'reserve' }, { id: 'a2', name: 'Wiederkehrende', kind: 'recurring' }],
  });
  await button(app.container, 'Vorschläge prüfen').fire('click');
  assert.match(app.container.textContent, /Vorschläge für März 2026/);
  const checkboxes = all(app.container, 'input').filter((node) => node.getAttribute('type') === 'checkbox' && !node.id.includes('-sg-area-'));
  assert.equal(checkboxes.length, 1);
  assert.equal(checkboxes[0].checked, false, 'Vorschläge starten ohne Auswahl');
  checkboxes[0].checked = true;
  await checkboxes[0].fire('change');
  await button(app.container, 'Ausgewählte übernehmen').fire('click');
  assert.equal(app.data.budget.allocations.length, 1);
  assert.equal(app.data.budget.allocations[0].recurringId, 'rec-1');
  assert.equal(app.data.budget.allocations[0].areaId, 'a2');
});

test('Vom Vormonat übernehmen kopiert die Posten in den gewählten Monat', async () => {
  const app = mountApp({
    months: [{ month: '2026-02', limitCents: 100000, categoryLimits: [] }, { month: MONTH, limitCents: 100000, categoryLimits: [] }],
    allocations: [{ id: 'x1', month: '2026-02', areaId: 'a1', label: 'Miete', amountCents: 10000 }],
  });
  await button(app.container, 'Vom Vormonat übernehmen').fire('click');
  assert.equal(app.data.budget.allocations.length, 2);
  const copy = app.data.budget.allocations.find((row) => row.month === MONTH);
  assert.equal(copy.label, 'Miete');
  assert.equal(copy.amountCents, 10000);
});

test('Ein Betrag zur Verfügung unter der geplanten Summe wird abgelehnt', async () => {
  const app = mountApp({ allocations: [{ id: 'x1', month: MONTH, areaId: 'a1', label: 'Miete', amountCents: 10000 }] });
  await button(app.container, 'Betrag ändern').fire('click');
  await type(control(app.container, 'Betrag zur Verfügung in Euro'), '50');
  await button(app.container, 'Betrag speichern').fire('click');
  assert.match(app.container.textContent, /Der Betrag ist kleiner als die geplanten Posten/);
  assert.equal(app.data.budget.months[0].limitCents, 100000);
  assert.equal(app.saves.length, 0);
});

test('Ein Posten über der verfügbaren Summe wird abgelehnt und markiert das Feld', async () => {
  const app = mountApp();
  await button(app.container, 'Posten hinzufügen').fire('click');
  await type(control(app.container, 'Bezeichnung'), 'Zu viel');
  await type(control(app.container, 'Betrag in Euro'), '2000');
  await button(app.container, 'Posten anlegen').fire('click');
  assert.match(app.container.textContent, /mehr verplant, als zur Verfügung stehen/);
  assert.equal(control(app.container, 'Betrag in Euro').getAttribute('aria-invalid'), 'true');
  assert.equal(app.data.budget.allocations.length, 0);
  assert.equal(app.saves.length, 0);
});

test('Reiter Monats-Matrix nutzt das vorhandene Ansichtsmodul', async () => {
  const app = mountApp();
  await tab(app.container, 'Monats-Matrix').fire('click');
  assert.match(app.container.textContent, /Bereiche × Monate/);
  assert.ok(byClass(app.container, 'vm-matrix').length >= 1);
});

test('Prioritäts-Matrix zeigt Kostenart mal Priorität und erlaubt die Auswahl einer Zelle', async () => {
  const app = mountApp({ allocations: [{ id: 'x1', month: MONTH, areaId: 'a1', label: 'Miete', amountCents: 10000, priority: 'must' }] });
  await tab(app.container, 'Prioritäts-Matrix').fire('click');
  const cells = byClass(app.container, 'vm-cell');
  assert.equal(cells.length, 12);
  const mustCell = cells.find((node) => node.id.includes('-pc-fixed-must'));
  assert.ok(mustCell);
  assert.equal(mustCell.getAttribute('aria-pressed'), 'false');
  await mustCell.fire('click');
  const selected = byClass(app.container, 'vm-cell').filter((node) => node.getAttribute('aria-pressed') === 'true');
  assert.equal(selected.length, 1);
  assert.match(app.container.textContent, /Posten: Fix × Muss \(1\)/);
});

test('Reiter Jahr zeigt den Jahresplan und plant das Jahr aus dem Monat', async () => {
  const months = Array.from({ length: 12 }, (_, index) => ({ month: '2026-' + String(index + 1).padStart(2, '0'), limitCents: 100000, categoryLimits: [] }));
  const app = mountApp({
    months,
    allocations: [{ id: 'x1', month: MONTH, areaId: 'a1', label: 'Miete', amountCents: 10000 }],
  });
  await tab(app.container, 'Jahr').fire('click');
  assert.match(app.container.textContent, /Jahresplan 2026/);
  assert.ok(byClass(app.container, 'vm-matrix').length >= 1);
  await buttonExact(app.container, 'Jahr aus Monat planen').fire('click');
  assert.equal(app.data.budget.allocations.length, 12);
  assert.equal(app.data.budget.allocations.filter((row) => row.month === '2026-04').length, 1);
});

test('Rendern speichert nichts und der Screen räumt auf', () => {
  const app = mountApp();
  assert.equal(app.saves.length, 0);
  assert.equal(typeof app.cleanup, 'function');
  app.cleanup();
});

test('Der Screen erzeugt kein Markup, keine Inline-Handler und keine Stil-Elemente', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../ui/distribution-ui.mjs', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML/.test(source), false);
  assert.equal(/\son[a-z]+\s*=/.test(source), false);
  assert.equal(/createElement\(\s*['"]style['"]/.test(source), false);
  assert.equal(/setAttribute\(\s*['"]style['"]/.test(source), false);
  assert.equal(/<style/i.test(source), false);
});

