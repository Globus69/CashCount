// Schuetzt den Zweck-Startwert der PWA (src/js/db.js): matchConfigCoicop setzt coicop
// nur bei aktiven Kategorien ohne gueltigen Zweck.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const Coicop = require(path.join(repo, 'src/js/coicop.js'));
const DB = vm.runInNewContext(`${fs.readFileSync(path.join(repo, 'src/js/db.js'), 'utf8')}\n;DB`, { Coicop });

const config = { categoryTree: [{ column: 'Einkauf', items: [
  { name: 'Lebensmittel', coicop: '01', children: [{ name: 'Bäcker' }] },
  { name: 'Haushalt', coicop: '05' },
] }] };
const cats = () => [
  { id: 'l', name: 'Lebensmittel', type: 'expense', group: 'Einkauf', parentId: null },
  { id: 'b', name: 'Bäcker', type: 'expense', group: 'Einkauf', parentId: 'l' },
  { id: 'h', name: 'Haushalt', type: 'expense', group: 'Einkauf', parentId: null },
];

test('Baecker unter Lebensmittel bekommt 01', () => {
  const result = JSON.parse(JSON.stringify(DB.matchConfigCoicop(cats(), config)));
  assert.deepEqual(result.find(r => r.id === 'b'), { id: 'b', coicop: '01' });
  assert.deepEqual(result.find(r => r.id === 'h'), { id: 'h', coicop: '05' });
});

test('Vorhandenes coicop bleibt unveraendert', () => {
  const list = cats(); list[1].coicop = '11';
  assert.equal(DB.matchConfigCoicop(list, config).some(r => r.id === 'b'), false);
});

test('Archivierte Kategorien bleiben unveraendert', () => {
  const list = cats(); list[1].archived = true;
  assert.equal(DB.matchConfigCoicop(list, config).some(r => r.id === 'b'), false);
});

test('Exportiert fillMissingCoicop', () => {
  assert.equal(typeof DB.fillMissingCoicop, 'function');
});
