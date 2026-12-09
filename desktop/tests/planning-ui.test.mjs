import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDesktopData } from '../core/model.mjs';
import { createPlanningController, mount, parseEuroCents } from '../ui/planning-ui.mjs';

function fixture() {
  const data = createEmptyDesktopData();
  data.ledger.accounts = [
    { id: 'cash', name: 'Bar', startBalanceCents: 10_000 },
    { id: 'bank', name: 'Bank', startBalanceCents: 20_000 },
  ];
  data.ledger.categories = [
    { id: 'food', name: 'Essen', type: 'expense' },
    { id: 'wage', name: 'Lohn', type: 'income' },
  ];
  data.goals = [{ id: 'goal', name: 'Jahreskosten', targetCents: 5000, monthlyContributionCents: 100 }];
  data.ledger.transactions = [{ id: 'paid', type: 'expense', date: '2026-12-09', amountCents: 400,
    accountId: 'cash', categoryId: 'food' }];
  data.ledger.transfers = [{ id: 'moved', date: '2026-12-09', amountCents: 300,
    fromAccountId: 'cash', toAccountId: 'bank' }];
  let state = data;
  const listeners = new Set();
  let saves = 0;
  const notifications = [];
  const ctx = {
    getData: () => state,
    updateData: async next => { state = structuredClone(next); saves++; for (const listener of listeners) listener(state); return state; },
    today: () => '2026-12-09', notify: message => notifications.push(message), nativeRequest: async () => ({}),
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
  };
  return { ctx, get state() { return state; }, get saves() { return saves; }, notifications, listeners };
}

const expense = { type: 'expense', date: '2026-12-10', amount: '12,50', accountId: 'cash', categoryId: 'food',
  note: 'Versicherung', goalId: 'goal' };

test('Euro parser accepts exact cents and rejects rounding, zero and overflow', () => {
  assert.equal(parseEuroCents('1.234,56'), 123456);
  assert.equal(parseEuroCents('1234.56'), 123456);
  for (const raw of ['1,234', '0', '-1', '1e4', '999999999999999999']) assert.throws(() => parseEuroCents(raw));
});

test('CRUD, explicit actual link and removal keep ledger intact', async () => {
  const f = fixture();
  const ledger = structuredClone(f.state.ledger);
  const c = createPlanningController(f.ctx);
  const id = await c.saveEvent(expense);
  assert.equal(f.state.plans.events[0].amountCents, 1250);
  assert.equal(f.state.plans.events[0].goalId, 'goal');
  assert.equal(c.base().ending.totalCents, 28350);
  await c.linkActual(id, 'paid');
  assert.equal(c.base().ending.totalCents, 28750);
  assert.equal(c.base().openEvents[0].openCents, 850);
  await assert.rejects(() => c.linkActual(id, 'paid'), /bereits abgeglichen/);
  await assert.rejects(() => c.saveEvent({ ...expense, accountId: 'bank' }, id), /Ist-Abgleich passt/);
  assert.equal(f.state.plans.events[0].accountId, 'cash');
  await c.unlinkActual(id);
  assert.equal(f.state.plans.links.length, 0);
  await c.saveEvent({ ...expense, amount: '20,00', date: '2026-12-11' }, id);
  assert.equal(f.state.plans.events[0].date, '2026-12-11');
  assert.equal(c.base().ending.totalCents, 27600);
  await c.deleteEvent(id);
  assert.deepEqual(f.state.plans.events, []);
  assert.deepEqual(f.state.ledger, ledger);
});

test('income, transfer, 30/90 days and input validation', async () => {
  const f = fixture(); const c = createPlanningController(f.ctx);
  await c.saveEvent({ type: 'income', date: '2027-01-20', amount: '100,00', accountId: 'bank', categoryId: 'wage' });
  const id = await c.saveEvent({ type: 'transfer', date: '2026-12-10', amount: '5,00', fromAccountId: 'bank', toAccountId: 'cash' });
  assert.equal(c.base().ending.totalCents, 29600);
  assert.equal(c.base().ending.accounts.cash, 9800);
  c.setDays(90);
  assert.equal(c.base().ending.totalCents, 39600);
  assert.equal(c.base().ending.accounts.bank, 29800);
  await c.linkActual(id, 'moved').then(() => assert.fail('wrong route accepted'), error => assert.match(error.message, /passt nicht/));
  await assert.rejects(() => c.saveEvent({ ...expense, date: '2026-02-30' }), /Kalendertag/);
  await assert.rejects(() => c.saveEvent({ ...expense, categoryId: 'wage' }), /Kategorie/);
  assert.equal(f.state.plans.events.length, 2);
});

test('scenario changes only preview and survives no save', async () => {
  const f = fixture(); const c = createPlanningController(f.ctx);
  const id = await c.saveEvent(expense);
  const stored = structuredClone(f.state);
  const saves = f.saves;
  c.setScenario(id, '40,00', '2026-12-12');
  assert.equal(c.preview().ending.totalCents, 25600);
  assert.equal(c.base().ending.totalCents, 28350);
  assert.deepEqual(f.state, stored);
  assert.equal(f.saves, saves);
  assert.throws(() => c.setScenario(id, '99999999999999,00', '2026-12-12'));
  assert.equal(c.preview().ending.totalCents, 25600);
  c.clearScenario();
  assert.equal(c.preview().ending.totalCents, 28350);
});

test('moved recurring occurrence replaces rule date and can be linked explicitly', async () => {
  const f = fixture();
  f.state.ledger.recurring.push({ id: 'rent', type: 'expense', amountCents: 1500, accountId: 'cash',
    categoryId: 'food', interval: 'monthly', startDate: '2026-11-10', anchorDay: 10 });
  const c = createPlanningController(f.ctx);
  const id = await c.saveEvent({ ...expense, date: '2026-12-11', recurringId: 'rent', occurrenceDate: '2026-12-10' });
  assert.equal(f.state.plans.events[0].occurrenceDate, '2026-12-10');
  assert.deepEqual(c.base().openEvents.map(e => e.id), [id]);
  await assert.rejects(() => c.saveEvent({ ...expense, date: '2026-12-12', recurringId: 'rent', occurrenceDate: '2026-12-10' }), /bereits/);
  await c.linkActual(id, 'paid');
  assert.equal(c.base().openEvents[0].openCents, 850);
  await assert.rejects(() => c.saveEvent({ ...expense, recurringId: 'rent' }), /Ursprünglichen Regeltermin/);
});

test('shared income and expense category is selectable for either flow', async () => {
  const f = fixture(); f.state.ledger.categories.push({ id: 'mixed', name: 'Gemischt', type: 'both' });
  const c = createPlanningController(f.ctx);
  await c.saveEvent({ ...expense, categoryId: 'mixed' });
  await c.saveEvent({ type: 'income', date: '2026-12-12', amount: '2,00', accountId: 'bank', categoryId: 'mixed' });
  assert.equal(f.state.plans.events.length, 2);
});

class FakeNode {
  constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.listeners = new Map(); this.value = ''; this.hidden = false; this.attributes = {}; this.parentNode = null; this._text = ''; }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  append(...children) { for (const child of children) { this.children.push(child); child.parentNode = this; } }
  replaceChildren(...children) { this.children = []; this._text = ''; this.append(...children); }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, fn) { this.listeners.set(name, fn); }
  dispatch(name) { const event = { preventDefault() {} }; return this.listeners.get(name)?.(event); }
}
function descendants(node) { return [node, ...node.children.flatMap(descendants)]; }
function byText(root, tag, text) { return descendants(root).find(n => n.tagName === tag.toUpperCase() && n.textContent === text); }

test('DOM mounts inside its container, exposes calendar/link/scenario controls and cleans up', async () => {
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  try {
    const f = fixture(); const container = new FakeNode();
    const cleanup = mount(container, f.ctx);
    assert.ok(container.textContent.includes('Planung und Prognose'));
    const form = descendants(container).find(n => n.tagName === 'FORM');
    const labels = descendants(form).filter(n => n.tagName === 'LABEL');
    const control = label => labels.find(n => n.children[0]?.textContent === label)?.children[1];
    control('Betrag in Euro').value = '12,50';
    control('Konto').value = 'cash'; control('Kategorie').value = 'food';
    control('Zweck / Notiz').value = '<script>Text</script>';
    form.dispatch('submit');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.state.plans.events.length, 1);
    assert.ok(container.textContent.includes('<script>Text</script>'));
    assert.equal(descendants(container).filter(n => n.tagName === 'SCRIPT').length, 0);
    assert.ok(byText(container, 'h2', 'Planposten und Ist-Abgleich'));
    assert.ok(byText(container, 'h2', 'Fälligkeitskalender · 30 Tage'));
    const actualChoice = descendants(container).find(n => n.tagName === 'SELECT' && n.attributes['aria-label']?.startsWith('Ist-Buchung'));
    actualChoice.value = 'paid';
    descendants(container).find(n => n.tagName === 'INPUT' && n.attributes['aria-label']?.startsWith('Teilbetrag in Euro')).value = '4,00';
    byText(container, 'button', 'Mit Ist abgleichen').dispatch('click');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.state.plans.links.length, 1);
    assert.ok(container.textContent.includes('offen 8,50 €'));
    const beforeScenario = structuredClone(f.state);
    const saveCount = f.saves;
    const scenarioSection = descendants(container).find(n => n.tagName === 'SECTION' && n.children.some(c => c.tagName === 'H2' && c.textContent === 'Was wäre wenn?'));
    const scenarioLabels = descendants(scenarioSection).filter(n => n.tagName === 'LABEL');
    const scenarioControl = label => scenarioLabels.find(n => n.children[0]?.textContent === label)?.children[1];
    scenarioControl('Plan- oder Regeltermin').value = f.state.plans.events[0].id;
    scenarioControl('Probebetrag in Euro').value = '50,00';
    scenarioControl('Probetermin').value = '2026-12-12';
    byText(container, 'button', 'Szenario berechnen').dispatch('click');
    assert.ok(container.textContent.includes('Nur Vorschau:'));
    assert.deepEqual(f.state, beforeScenario);
    assert.equal(f.saves, saveCount);
    byText(container, 'button', 'Probe zurücksetzen').dispatch('click');
    assert.ok(!container.textContent.includes('Nur Vorschau:'));
    byText(container, 'button', 'Abgleich entfernen').dispatch('click');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.state.plans.links.length, 0);
    byText(container, 'button', '90 Tage').dispatch('click');
    assert.ok(byText(container, 'h2', 'Fälligkeitskalender · 90 Tage'));
    assert.equal(f.listeners.size, 1);
    cleanup();
    assert.equal(container.children.length, 0);
    assert.equal(f.listeners.size, 0);
  } finally { globalThis.document = oldDocument; }
});

test('explicit partial link leaves the remaining plan visible and preserves references and ledger', async () => {
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  try {
    const f = fixture();
    f.state.ledger.transactions[0].amountCents = 1000;
    const c = createPlanningController(f.ctx);
    const eventId = await c.saveEvent({ ...expense, amount: '30,00' });
    const originalLedger = structuredClone(f.state.ledger);
    const originalEvent = structuredClone(f.state.plans.events[0]);
    const container = new FakeNode(); const cleanup = mount(container, f.ctx);
    const choice = () => descendants(container).find(n => n.tagName === 'SELECT' && n.attributes['aria-label']?.startsWith('Ist-Buchung'));
    const partial = () => descendants(container).find(n => n.tagName === 'INPUT' && n.attributes['aria-label']?.startsWith('Teilbetrag in Euro'));
    choice().value = 'paid'; choice().dispatch('change');
    partial().value = '5,00'; partial().dispatch('input');
    byText(container, 'button', 'Mit Ist abgleichen').dispatch('click');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.state.plans.links[0].amountCents, 500);
    assert.equal(f.state.plans.links[0].eventId, eventId);
    assert.equal(f.state.plans.links[0].transactionId, 'paid');
    assert.ok(container.textContent.includes('offen 25,00 €'));
    assert.equal(c.base().openEvents.find(e => e.id === eventId).openCents, 2500);
    assert.deepEqual(f.state.plans.events[0], originalEvent);
    assert.deepEqual(f.state.ledger, originalLedger);
    cleanup();
  } finally { globalThis.document = oldDocument; }
});

test('booked amount caps an explicit link and legacy links still show their full match', async () => {
  const f = fixture(); const c = createPlanningController(f.ctx);
  const eventId = await c.saveEvent({ ...expense, amount: '30,00' });
  const before = f.saves;
  await assert.rejects(() => c.linkActual(eventId, 'paid', '4,01'), /verfügbare Buchung/);
  assert.equal(f.saves, before);
  await c.linkActual(eventId, 'paid');
  assert.equal(Object.hasOwn(f.state.plans.links[0], 'amountCents'), false);
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  try {
    const container = new FakeNode(); const cleanup = mount(container, f.ctx);
    assert.ok(container.textContent.includes('zugeordnet 4,00 € · offen 26,00 €'));
    cleanup();
  } finally { globalThis.document = oldDocument; }
});

test('invalid partial amount, cancellation and save failure retain an honest UI state', async () => {
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  try {
    const f = fixture(); const c = createPlanningController(f.ctx);
    await c.saveEvent({ ...expense, amount: '3,00' });
    const container = new FakeNode(); const cleanup = mount(container, f.ctx);
    const choice = () => descendants(container).find(n => n.tagName === 'SELECT' && n.attributes['aria-label']?.startsWith('Ist-Buchung'));
    const partial = () => descendants(container).find(n => n.tagName === 'INPUT' && n.attributes['aria-label']?.startsWith('Teilbetrag in Euro'));
    const attempt = async raw => {
      choice().value = 'paid'; choice().dispatch('change');
      partial().value = raw; partial().dispatch('input');
      byText(container, 'button', 'Mit Ist abgleichen').dispatch('click');
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(partial().value, raw);
      assert.equal(choice().value, 'paid');
      assert.equal(f.state.plans.links.length, 0);
      assert.ok(!container.textContent.includes('Ist-Abgleich: paid'));
    };
    for (const raw of ['', '0', 'abc', '3,01', '4,00']) await attempt(raw);
    assert.equal(f.saves, 1);
    assert.deepEqual(f.notifications, []);
    byText(container, 'button', 'Abgleich abbrechen').dispatch('click');
    assert.equal(partial().value, '');
    assert.equal(choice().value, '');
    const originalLedger = structuredClone(f.state.ledger);
    f.ctx.updateData = async () => { throw new Error('Speichern fehlgeschlagen'); };
    await attempt('2,00');
    assert.match(container.textContent, /Speichern fehlgeschlagen/);
    assert.deepEqual(f.notifications, []);
    assert.deepEqual(f.state.ledger, originalLedger);
    cleanup();
  } finally { globalThis.document = oldDocument; }
});

test('DOM keeps live plan draft through view changes and errors, then clears it after save', async () => {
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  try {
    const f = fixture(); const originalLedger = structuredClone(f.state.ledger);
    const container = new FakeNode(); const cleanup = mount(container, f.ctx);
    const control = label => {
      const form = descendants(container).find(n => n.tagName === 'FORM');
      return descendants(form).find(n => n.tagName === 'LABEL' && n.children[0]?.textContent === label)?.children[1];
    };
    const set = (label, value) => { const node = control(label); node.value = value; node.dispatch('input'); };
    set('Betrag in Euro', '18,75'); set('Konto', 'cash'); set('Kategorie', 'food'); set('Zweck / Notiz', 'Noch nicht gespeichert');
    byText(container, 'button', '90 Tage').dispatch('click');
    assert.equal(control('Betrag in Euro').value, '18,75');
    assert.equal(control('Zweck / Notiz').value, 'Noch nicht gespeichert');
    for (const listener of f.listeners) listener(f.state);
    assert.equal(control('Betrag in Euro').value, '18,75');
    set('Betrag in Euro', '0');
    descendants(container).find(n => n.tagName === 'FORM').dispatch('submit');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(control('Betrag in Euro').value, '0');
    assert.equal(control('Konto').value, 'cash');
    assert.equal(f.saves, 0);
    assert.deepEqual(f.state.ledger, originalLedger);
    set('Betrag in Euro', '18,75');
    descendants(container).find(n => n.tagName === 'FORM').dispatch('submit');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.saves, 1);
    assert.equal(control('Betrag in Euro').value, '');
    assert.deepEqual(f.state.ledger, originalLedger);
    cleanup();
  } finally { globalThis.document = oldDocument; }
});

test('editing another plan event starts from that event, with a specific list action name', async () => {
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  try {
    const f = fixture(); const c = createPlanningController(f.ctx);
    await c.saveEvent({ ...expense, note: 'Erstes Ziel' });
    await c.saveEvent({ ...expense, note: 'Zweites Ziel', amount: '25,00', date: '2026-12-11' });
    const container = new FakeNode(); const cleanup = mount(container, f.ctx);
    const edits = descendants(container).filter(n => n.tagName === 'BUTTON' && n.textContent === 'Bearbeiten');
    assert.equal(edits.length, 2);
    assert.match(edits[0].attributes['aria-label'], /2026-12-10.*Erstes Ziel/);
    assert.match(edits[1].attributes['aria-label'], /2026-12-11.*Zweites Ziel/);
    edits[0].dispatch('click');
    let form = descendants(container).find(n => n.tagName === 'FORM');
    let amount = descendants(form).find(n => n.tagName === 'LABEL' && n.children[0]?.textContent === 'Betrag in Euro').children[1];
    amount.value = '99,00'; amount.dispatch('input');
    descendants(container).filter(n => n.tagName === 'BUTTON' && n.textContent === 'Bearbeiten')[1].dispatch('click');
    form = descendants(container).find(n => n.tagName === 'FORM');
    amount = descendants(form).find(n => n.tagName === 'LABEL' && n.children[0]?.textContent === 'Betrag in Euro').children[1];
    assert.equal(amount.value, '25,00');
    cleanup();
  } finally { globalThis.document = oldDocument; }
});

test('scenario actions and failed save leave the planning draft editable', async () => {
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  try {
    const f = fixture();
    const c = createPlanningController(f.ctx);
    const eventId = await c.saveEvent(expense);
    const ledger = structuredClone(f.state.ledger);
    const beforeWrites = f.saves;
    f.ctx.updateData = async () => { throw new Error('Speichern fehlgeschlagen'); };
    const container = new FakeNode(); const cleanup = mount(container, f.ctx);
    const fieldValue = label => {
      const form = descendants(container).find(n => n.tagName === 'FORM');
      return descendants(form).find(n => n.tagName === 'LABEL' && n.children[0]?.textContent === label).children[1];
    };
    fieldValue('Betrag in Euro').value = '33,33'; fieldValue('Betrag in Euro').dispatch('input');
    fieldValue('Konto').value = 'cash'; fieldValue('Konto').dispatch('change');
    fieldValue('Kategorie').value = 'food'; fieldValue('Kategorie').dispatch('change');
    const scenario = () => descendants(container).find(n => n.tagName === 'SECTION' &&
      n.children.some(child => child.tagName === 'H2' && child.textContent === 'Was wäre wenn?'));
    const scenarioField = label => descendants(scenario()).find(n => n.tagName === 'LABEL' && n.children[0]?.textContent === label).children[1];
    scenarioField('Plan- oder Regeltermin').value = eventId;
    scenarioField('Probebetrag in Euro').value = '40,00';
    scenarioField('Probetermin').value = '2026-12-12';
    byText(container, 'button', 'Szenario berechnen').dispatch('click');
    assert.equal(fieldValue('Betrag in Euro').value, '33,33');
    byText(container, 'button', 'Probe zurücksetzen').dispatch('click');
    assert.equal(fieldValue('Betrag in Euro').value, '33,33');
    descendants(container).find(n => n.tagName === 'FORM').dispatch('submit');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(fieldValue('Betrag in Euro').value, '33,33');
    assert.match(container.textContent, /Speichern fehlgeschlagen/);
    assert.equal(f.saves, beforeWrites);
    assert.deepEqual(f.state.ledger, ledger);
    cleanup();
  } finally { globalThis.document = oldDocument; }
});
