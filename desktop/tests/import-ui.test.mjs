import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { mount } from '../ui/import-ui.mjs';
import { desktopSnapshot, IDS } from './integration/fixtures.mjs';

class Node {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.listeners = {}; this.value = ''; this.disabled = false; this.checked = false; this.textContent = ''; this.className = ''; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  setAttribute(name, value) { this[name] = value; }
  fire(name) { return this.listeners[name]?.({ preventDefault() {} }); }
}
const all = (root, tag) => [root, ...root.children.flatMap(child => all(child, tag))].filter(node => node.tagName === tag);
const text = root => [root.textContent, ...root.children.map(text)].join(' ');
const tick = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
const waitFor = async (predicate, tries = 200) => {
  for (let i = 0; i < tries; i += 1) {
    if (predicate()) return true;
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  return false;
};

const csv = readFileSync(new URL('./fixtures/revolut-klassifikation.csv', import.meta.url), 'utf8');

function setup() {
  globalThis.document = { createElement: tag => new Node(tag) };
  globalThis.crypto ??= { randomUUID: () => 'synthetic-import-id' };
  let data = desktopSnapshot();
  let saves = 0;
  let options = null;
  const root = new Node();
  const ctx = {
    getData: () => data,
    updateData: async (next, opts) => { data = next; saves++; options = opts; return data; },
    today: () => '2026-03-20',
    notify() {},
    subscribe: () => () => {},
  };
  const cleanup = mount(root, ctx);
  return { root, ctx, cleanup, saves: () => saves, options: () => options, data: () => data };
}

test('Die Vorschau zeigt die Einordnung der Datei', async () => {
  const app = setup();
  const file = all(app.root, 'input').find(node => node.type === 'file');
  assert.ok(file, 'die Oberflaeche bietet eine Dateiauswahl');
  assert.match(file.accept, /csv/);
  file.files = [{ name: 'kontoauszug.csv', size: csv.length, text: async () => csv }];
  file.fire('change');
  await tick();
  const screen = text(app.root);
  assert.match(screen, /Statistik der Einordnung/);
  assert.match(screen, /10 Zeilen gelesen/);
  assert.match(screen, /Währungstausch/);
  assert.match(screen, /Eigenes Konto \(Umbuchung\)/);
  assert.match(screen, /Nicht zuordenbar/);
  app.cleanup();
});

test('Ein Muster wird zugeordnet und der Import bucht die Zeilen', async () => {
  const app = setup();
  const file = all(app.root, 'input').find(node => node.type === 'file');
  file.files = [{ name: 'kontoauszug.csv', size: csv.length, text: async () => csv }];
  file.fire('change');
  await tick();

  const accountSelect = all(app.root, 'select')[0];
  accountSelect.value = IDS.bank;
  accountSelect.fire('change');

  const patternTable = all(app.root, 'table')[1];
  const firstPattern = all(patternTable, 'tr')[1];
  const targetSelect = all(firstPattern, 'select')[0];
  targetSelect.value = 'transfer';
  targetSelect.fire('change');
  await tick();

  const counterRow = all(all(app.root, 'table')[1], 'tr').find(row => text(row).includes('Auf Anlagekonto'));
  const counter = all(counterRow, 'select')[1];
  assert.ok(counter, 'die Umbuchung fragt das Gegenkonto ab');
  counter.value = IDS.cash;
  counter.fire('change');
  await tick();

  const checkbox = all(app.root, 'input').find(node => node.type === 'checkbox');
  checkbox.checked = true;
  checkbox.fire('change');
  const submit = all(app.root, 'button').find(node => node.textContent.includes('Import buchen'));
  assert.ok(submit, 'der Import braucht eine Bestaetigung');
  assert.equal(submit.disabled, false);
  submit.fire('click');
  await waitFor(() => app.saves() > 0);

  assert.equal(app.saves(), 1, 'der Import wird genau einmal gespeichert');
  assert.equal(app.options().reason, 'import');
  assert.equal(app.options().createBackup, true);
  const data = app.data();
  assert.equal(data.ledger.transfers.length, 2, 'die Umbuchung kam zum Bestand dazu');
  assert.equal(data.ledger.transfers[1].toAccountId, IDS.cash);
  assert.equal(data.ledger.transfers[1].fromAccountId, IDS.bank);
  assert.ok(data.ledger.transactions.length >= 1);
  assert.ok(data.importRules.length >= 1, 'die Zuordnung wurde als Regel gespeichert');
  assert.equal(data.importRules[0].target, 'transfer');
  app.cleanup();
});

test('Ohne Bestaetigung wird nichts gebucht', async () => {
  const app = setup();
  const file = all(app.root, 'input').find(node => node.type === 'file');
  file.files = [{ name: 'kontoauszug.csv', size: csv.length, text: async () => csv }];
  file.fire('change');
  await tick();
  const accountSelect = all(app.root, 'select')[0];
  accountSelect.value = IDS.bank;
  accountSelect.fire('change');
  const submit = all(app.root, 'button').find(node => node.textContent.includes('Import buchen'));
  assert.equal(submit.disabled, true, 'ohne Bestaetigung bleibt der Import gesperrt');
  submit.fire('click');
  await tick();
  assert.equal(app.saves(), 0);
  app.cleanup();
});
