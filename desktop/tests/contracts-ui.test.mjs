import test from 'node:test';
import assert from 'node:assert/strict';

import { mount } from '../ui/contracts-ui.mjs';
import { desktopSnapshot, IDS } from './integration/fixtures.mjs';

class Node {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.listeners = {}; this.value = ''; this.disabled = false; this.checked = false; this.textContent = ''; this.className = ''; this.type = ''; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  setAttribute(name, value) { this[name] = value; }
  fire(name) { return this.listeners[name]?.({ preventDefault() {} }); }
}
const all = (root, tag) => [root, ...root.children.flatMap(child => all(child, tag))].filter(node => node.tagName === tag);
const text = root => [root.textContent, ...root.children.map(text)].join(' ');
const waitFor = async (predicate, tries = 200) => {
  for (let i = 0; i < tries; i += 1) {
    if (predicate()) return true;
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  return false;
};

function setup(mutate) {
  globalThis.document = { createElement: tag => new Node(tag) };
  globalThis.crypto ??= { randomUUID: () => 'synthetic-contract-id' };
  const data = desktopSnapshot();
  data.ledger.transactions.push(
    { id: 'net-1', date: '2026-01-12', type: 'expense', amountCents: 1299, accountId: IDS.bank, categoryId: IDS.food, note: 'NETFLIX' },
    { id: 'net-2', date: '2026-02-12', type: 'expense', amountCents: 1299, accountId: IDS.bank, categoryId: IDS.food, note: 'NETFLIX' },
    { id: 'net-3', date: '2026-03-12', type: 'expense', amountCents: 1299, accountId: IDS.bank, categoryId: IDS.food, note: 'NETFLIX' },
  );
  if (typeof mutate === 'function') mutate(data);
  let saves = 0;
  let options = null;
  const root = new Node();
  const ctx = {
    getData: () => data,
    updateData: async (next, opts) => { saves += 1; options = opts; Object.assign(data, next); return data; },
    today: () => '2026-03-20',
    notify() {},
    subscribe: () => () => {},
  };
  const cleanup = mount(root, ctx);
  return { root, ctx, cleanup, saves: () => saves, options: () => options, data: () => data };
}

test('Der Bereich zeigt Fixkosten, Vertraege und Vorschlaege', () => {
  const app = setup();
  const screen = text(app.root);
  assert.match(screen, /Vertraege und wiederkehrende Zahlungen/);
  assert.match(screen, /Fixkosten/);
  assert.match(screen, /Vorschlaege aus dem Bestand/);
  assert.match(screen, /NETFLIX/);
  assert.match(screen, /Konfidenz/);
  assert.match(screen, /Ausgebliebene Zahlungen/);
  app.cleanup();
});

test('Ein Vorschlag wird erst mit Kategorie zum Vertrag', async () => {
  const app = setup();
  const create = all(app.root, 'button').find(node => node.textContent === 'Vertrag anlegen');
  assert.ok(create, 'der Vorschlag bietet das Anlegen an');
  create.fire('click');
  await waitFor(() => app.saves() > 0 || /Kategorie wählen/.test(text(app.root)));
  assert.equal(app.saves(), 0, 'ohne Kategorie wird nichts gespeichert');
  assert.match(text(app.root), /Bitte eine Kategorie wählen/);

  const categorySelect = all(app.root, 'select').find(node => all(node, 'option').some(option => option.textContent === 'Test Lebensmittel'));
  assert.ok(categorySelect, 'die Kategorie wird abgefragt');
  categorySelect.value = IDS.food;
  categorySelect.fire('change');
  const again = all(app.root, 'button').find(node => node.textContent === 'Vertrag anlegen');
  again.fire('click');
  await waitFor(() => app.saves() > 0);

  assert.equal(app.saves(), 1);
  assert.equal(app.options().reason, 'import');
  const contracts = app.data().ledger.recurring;
  assert.equal(contracts.length, 1);
  assert.equal(contracts[0].kind, 'subscription');
  assert.equal(contracts[0].provider, 'Netflix');
  assert.equal(contracts[0].interval, 'monthly');
  assert.equal(contracts[0].amountCents, 1299);
  assert.equal(contracts[0].categoryId, IDS.food);
  assert.equal(contracts[0].autoBook, false, 'der iPhone darf den Vertrag nicht materialisieren');
  app.cleanup();
});

test('Ein vorhandener Vertrag erscheint mit seinen Buchungen', () => {
  const app = setup(data => {
    data.ledger.recurring.push({
      id: 'vertrag-1', type: 'expense', amountCents: 1299, accountId: IDS.bank, categoryId: IDS.food,
      interval: 'monthly', startDate: '2026-01-12', anchorDay: 12, active: true, status: 'active',
      kind: 'subscription', provider: 'Netflix', match: { patterns: ['netflix'] },
    });
  });
  const screen = text(app.root);
  assert.match(screen, /Netflix/);
  assert.match(screen, /12,99/);
  assert.match(screen, /Zugeordnete Buchungen/);
  assert.match(screen, /Abonnement/);
  app.cleanup();
});
