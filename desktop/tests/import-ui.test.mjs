import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { mount } from '../ui/import-ui.mjs';
import { NEW_CATEGORY } from '../ui/category-picker.mjs';
import { parseCsv } from '../core/statements/csv.mjs';
import { revolutAdapter } from '../core/statements/revolut.mjs';
import { desktopSnapshot, IDS } from './integration/fixtures.mjs';
import { applyImportPlan, buildImportPlan } from '../core/import-plan.mjs';
import { createRule } from '../core/import-rules.mjs';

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
const rowsOf = text => {
  const parsed = parseCsv(text, {});
  return revolutAdapter.parse(text, { rows: parsed }).rows;
};

function setup() {
  globalThis.document = { createElement: tag => new Node(tag) };
  globalThis.crypto ??= { randomUUID: () => 'synthetic-import-id' };
  let data = desktopSnapshot();
  let saves = 0;
  let options = null;
  let listener = null;
  const root = new Node();
  const ctx = {
    getData: () => data,
    updateData: async (next, opts) => { data = next; saves++; options = opts; return data; },
    today: () => '2026-03-20',
    notify() {},
    subscribe: fn => { listener = fn; return () => {}; },
  };
  const cleanup = mount(root, ctx);
  return {
    root, ctx, cleanup, saves: () => saves, options: () => options, data: () => data,
    setData: next => { data = next; },
    rerender: () => listener?.(),
};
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

test('Ein importierter Batch laesst sich zuruecknehmen', async () => {
  const app = setup();
  const data = app.data();
  let counter = 0;
  const plan = await buildImportPlan({
    rows: parseCsv(csv, {}) && rowsOf(csv),
    rules: [createRule({ id: 'r-1', pattern: 'beispielkaffee', target: 'expense', categoryId: IDS.food })],
    transactions: data.ledger.transactions,
    annotations: data.annotations,
    accounts: data.ledger.accounts,
    categories: data.ledger.categories,
    accountId: IDS.bank,
    batchId: 'batch-1',
    importedAt: '2026-01-20T10:00:00Z',
    feeCategoryId: 'cat-bankgebuehren',
    idFactory: () => `id-${++counter}`,
  });
  app.setData(applyImportPlan(data, plan));
  app.rerender();
  assert.match(text(app.root), /Bisherige Importe/);
  assert.match(text(app.root), /2 Buchungen/);
  const checkbox = all(app.root, 'input').find(node => node.type === 'checkbox');
  checkbox.checked = true;
  checkbox.fire('change');
  const undo = all(app.root, 'button').find(node => node.textContent === 'Zurücknehmen');
  assert.ok(undo);
  assert.equal(undo.disabled, false);
  undo.fire('click');
  await waitFor(() => app.saves() > 0);
  assert.equal(app.saves(), 1);
  assert.equal(app.options().reason, 'import');
  assert.equal(app.data().ledger.transactions.length, data.ledger.transactions.length, 'die Importbuchungen sind weg');
  assert.ok(app.data().ledger.transactions.every(record => !record.import));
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

test('Die Vorschau nennt den Waehrungstausch und den Fortschritt der Musterliste', async () => {
  const app = setup();
  const exchangeCsv = readFileSync(new URL('./fixtures/revolut-umtausch.csv', import.meta.url), 'utf8');
  const file = all(app.root, 'input').find(node => node.type === 'file');
  file.files = [{ name: 'umtausch.csv', size: exchangeCsv.length, text: async () => exchangeCsv }];
  file.fire('change');
  await tick();
  const screen = text(app.root);
  assert.match(screen, /Währungstausche/);
  assert.match(screen, /2\.445,00 USD/);
  assert.match(screen, /2\.087,06 EUR/);
  assert.match(screen, /nicht gebucht/);
  assert.match(screen, /von \d+ Mustern zugeordnet/);
  app.cleanup();
});

test('Nach dem Buchen bleibt die Datei geladen und ein zweiter Durchlauf bucht nur die neue Zeile', async () => {
  const app = setup();
  const file = all(app.root, 'input').find(node => node.type === 'file');
  file.files = [{ name: 'kontoauszug.csv', size: csv.length, text: async () => csv }];
  file.fire('change');
  await tick();
  const accountSelect = all(app.root, 'select')[0];
  accountSelect.value = IDS.bank;
  accountSelect.fire('change');
  await tick();
  const rowOf = description => all(app.root, 'tr').find(row => text(row).includes(description));
  const assign = async (description, categoryId) => {
    const target = all(rowOf(description), 'select')[0];
    target.value = 'expense';
    target.fire('change');
    await tick();
    const categorySelect = all(rowOf(description), 'select').find(control => all(control, 'option')
      .some(option => option.textContent.includes('Bitte Kategorie wählen')));
    assert.ok(categorySelect, `${description}: die Kategorie wird abgefragt`);
    categorySelect.value = categoryId;
    categorySelect.fire('change');
    await tick();
  };
  const book = async target => {
    // Die Bestaetigung des Imports - nicht die Rueckgangs-Checkbox der Vorliste.
    const label = all(app.root, 'label').find(node => text(node).includes('Import bestätigen'));
    const checkbox = all(label, 'input').find(node => node.type === 'checkbox');
    assert.ok(checkbox, 'die Importbestaetigung wird abgefragt');
    checkbox.checked = true;
    checkbox.fire('change');
    const submit = all(app.root, 'button').find(node => node.textContent.includes('Import buchen'));
    submit.fire('click');
    await waitFor(() => app.saves() >= target);
  };
  await assign('Beispielkaffee', IDS.food);
  await book(1);
  const afterFirst = app.data().ledger.transactions.length;
  assert.ok(afterFirst >= 1, 'die zugeordnete Zeile wurde gebucht');
  assert.match(text(app.root), /Import gebucht: \d+ Buchungen/);
  assert.match(text(app.root), /Muster zuordnen/);
  assert.match(text(app.root), /Datei: kontoauszug\.csv/);
  await assign('To Musterfirma GmbH', IDS.food);
  await book(2);
  assert.equal(app.saves(), 2, `zweiter Durchlauf: ${text(app.root)}`);
  assert.equal(app.data().ledger.transactions.length, afterFirst + 1, 'nur die neue Zeile kam dazu');
  app.cleanup();
});

test('In der Musterliste laesst sich eine Kategorie on the fly anlegen', async () => {
  const app = setup();
  const file = all(app.root, 'input').find(node => node.type === 'file');
  file.files = [{ name: 'kontoauszug.csv', size: csv.length, text: async () => csv }];
  file.fire('change');
  await tick();
  const accountSelect = all(app.root, 'select')[0];
  accountSelect.value = IDS.bank;
  accountSelect.fire('change');
  await tick();
  const targetSelect = all(all(app.root, 'table')[1], 'tr')[1];
  const target = all(targetSelect, 'select')[0];
  target.value = 'expense';
  target.fire('change');
  await tick();
  const rowOf = () => all(app.root, 'tr').find(node => all(node, 'select')
    .some(control => all(control, 'option').some(option => option.textContent.includes('Neue Kategorie anlegen'))));
  const row = rowOf();
  assert.ok(row, 'die Musterliste bietet das Anlegen einer Kategorie an');
  const categorySelect = all(row, 'select').find(control => all(control, 'option')
    .some(option => option.textContent.includes('Neue Kategorie anlegen')));
  categorySelect.value = NEW_CATEGORY;
  categorySelect.fire('change');
  await tick();
  const nameInput = all(app.root, 'input').find(node => node.type === 'text');
  assert.ok(nameInput, 'das Anlegen fragt den Namen ab');
  nameInput.value = 'Test Neu';
  nameInput.fire('input');
  const create = all(app.root, 'button').find(node => node.textContent.includes('Kategorie anlegen'));
  assert.ok(create, 'das Anlegen wird ausgefuehrt');
  create.fire('click');
  await waitFor(() => app.saves() > 0);
  const created = app.data().ledger.categories.find(entry => entry.name === 'Test Neu');
  assert.ok(created, 'die Kategorie wurde angelegt');
  const after = rowOf();
  const selected = all(after, 'select').find(control => all(control, 'option')
    .some(option => option.textContent.includes('Neue Kategorie anlegen')));
  assert.equal(selected.value, created.id, 'die neue Kategorie ist ausgewaehlt');
  app.cleanup();
});
