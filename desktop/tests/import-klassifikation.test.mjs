import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parseCsv } from '../core/statements/csv.mjs';
import { revolutAdapter } from '../core/statements/revolut.mjs';
import {
  classifyRow, classifyRows, summarizeClasses, patternWorklist, isOwnAccount,
  createRule, applyRules, separateFeeBooking, ensureFeeCategory, FEE_CATEGORY_NAME,
} from '../core/import-rules.mjs';

const fixture = readFileSync(new URL('./fixtures/revolut-klassifikation.csv', import.meta.url), 'utf8');
const parsed = revolutAdapter.parse(fixture, { rows: parseCsv(fixture, {}) });
const rows = parsed.rows;
const byDescription = description => rows.find(row => row.description === description);

test('Die Fixture liest sich ohne Warnung', () => {
  assert.equal(rows.length, 10);
  assert.deepEqual(parsed.warnings, []);
});

test('Die Einordnung trennt eigenes Konto, ausgehend, eingehend und unklar', () => {
  const marks = classifyRows(rows);
  assert.equal(marks[0].class, 'outgoing', 'Kartenbezahlung');
  assert.equal(marks[1].class, 'own', 'Auf Anlagekonto');
  assert.equal(marks[2].class, 'outgoing', 'To Musterfirma GmbH');
  assert.equal(marks[3].class, 'incoming', 'Ueberweisung von Musterperson');
  assert.equal(marks[4].class, 'unclear', 'Nicht verfuegbar');
  assert.equal(marks[5].class, 'unclear', 'Release');
  assert.equal(marks[6].class, 'exchange', 'Umgetauscht in EUR');
  assert.equal(marks[7].class, 'own', 'Einzahlung von *5024');
  assert.equal(marks[8].class, 'incoming', 'Zahlung von Musterfirma GmbH');
});

test('Eine eigene Aufladung und eine eigene Pocket gehoeren zum eigenen Konto', () => {
  assert.equal(isOwnAccount(byDescription('Einzahlung von *5024')), true);
  assert.equal(isOwnAccount(byDescription('Auf Anlagekonto')), true);
  assert.equal(isOwnAccount(byDescription('To Musterfirma GmbH')), false);
});

test('Eine Regel mit Ziel transfer braucht ein vorhandenes Gegenkonto', () => {
  const rule = createRule({ id: 'r1', pattern: 'auf anlagekonto', target: 'transfer', counterAccountId: 'konto-spar' });
  const mark = classifyRow(byDescription('Auf Anlagekonto'), { rules: [rule], counterAccounts: ['konto-spar'] });
  assert.equal(mark.class, 'own');
  assert.equal(mark.counterAccountId, 'konto-spar');

  const ohne = classifyRow(byDescription('Auf Anlagekonto'), { rules: [rule], counterAccounts: [] });
  assert.equal(ohne.class, 'unclear', 'ohne Gegenkonto bleibt die Zeile in der Vorschau');
});

test('Ein Regelziel entscheidet die Klasse', () => {
  const regel = createRule({ id: 'r1', pattern: 'to musterfirma gmbh', target: 'expense', categoryId: 'cat-1' });
  assert.equal(classifyRow(byDescription('To Musterfirma GmbH'), { rules: [regel] }).class, 'outgoing');
  const income = createRule({ id: 'r2', pattern: 'zahlung von musterfirma gmbh', target: 'income', categoryId: 'cat-2' });
  assert.equal(classifyRow(byDescription('Zahlung von Musterfirma GmbH'), { rules: [income] }).class, 'incoming');
  const ignore = createRule({ id: 'r3', pattern: 'release', target: 'ignore' });
  const mark = classifyRow(byDescription('Release'), { rules: [ignore] });
  assert.equal(mark.class, 'ignore');
  assert.equal(mark.target, 'ignore');
});

test('Ein unbekanntes Regelziel wird abgewiesen', () => {
  assert.throws(() => createRule({ id: 'r1', pattern: 'kaffee', target: 'verbuchung' }), /Regelziel/);
});

test('Die Vorschau zeigt je Klasse Anzahl und Summe', () => {
  const marks = classifyRows(rows);
  const summary = summarizeClasses(rows, marks);
  const own = summary.find(entry => entry.class === 'own');
  const outgoing = summary.find(entry => entry.class === 'outgoing');
  const incoming = summary.find(entry => entry.class === 'incoming');
  const unclear = summary.find(entry => entry.class === 'unclear');
  const exchange = summary.find(entry => entry.class === 'exchange');
  assert.equal(own.count, 2);
  assert.equal(own.amounts.EUR, -4000);
  assert.equal(outgoing.count, 3);
  assert.equal(outgoing.amounts.EUR, -25490);
  assert.equal(incoming.count, 2);
  assert.equal(incoming.amounts.EUR, 80000);
  assert.equal(unclear.count, 2);
  assert.equal(exchange.count, 1);
  assert.equal(exchange.feeCents.EUR, 150);
});

test('Die Arbeitsliste gruppiert nach Muster', () => {
  const list = patternWorklist(rows, classifyRows(rows));
  assert.equal(list.length, 10);
  assert.equal(list[0].pattern, 'auf anlagekonto');
  assert.equal(list[0].count, 1);
  assert.deepEqual(list[0].classes, ['own']);
});

test('Eine Gebuehr auf der Umtauschzeile wird trotzdem gebucht', () => {
  const exchange = byDescription('Umgetauscht in EUR');
  const booking = separateFeeBooking(exchange, { categoryId: 'cat-bankgebuehren' });
  assert.equal(booking.amountCents, 150);
  assert.equal(booking.categoryId, 'cat-bankgebuehren');
  assert.equal(booking.type, 'expense');
  assert.equal(separateFeeBooking(byDescription('Beispielkaffee'), {}), null);
});

test('Die Gebuehrenkategorie wird beim ersten Import automatisch angelegt', () => {
  const first = ensureFeeCategory([], { id: 'cat-bankgebuehren' });
  assert.equal(first.created, true);
  assert.equal(first.category.name, FEE_CATEGORY_NAME);
  assert.equal(first.category.type, 'expense');
  assert.equal(first.category.parentId, null);
  const again = ensureFeeCategory(first.categories, { id: 'cat-anderes' });
  assert.equal(again.created, false);
  assert.equal(again.category.id, 'cat-bankgebuehren');
  assert.throws(() => ensureFeeCategory([], {}), /Id/);
});

test('Die Zuordnung uebernimmt das Regelziel', () => {
  const rule = createRule({ id: 'r1', pattern: 'auf anlagekonto', target: 'transfer', counterAccountId: 'konto-spar' });
  const results = applyRules([byDescription('Auf Anlagekonto')], {
    rules: [rule], accountId: 'konto-revolut', counterAccounts: ['konto-spar'],
  });
  assert.equal(results[0].class, 'own');
  assert.equal(results[0].target, 'transfer');
  assert.equal(results[0].accountId, 'konto-revolut');
  assert.equal(results[0].counterAccountId, 'konto-spar');
});
