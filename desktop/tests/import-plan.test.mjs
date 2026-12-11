import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parseCsv } from '../core/statements/csv.mjs';
import { revolutAdapter } from '../core/statements/revolut.mjs';
import { buildImportPlan, applyImportPlan } from '../core/import-plan.mjs';
import { createRule } from '../core/import-rules.mjs';
import { createEmptyDesktopData } from '../core/model.mjs';

const fixture = readFileSync(new URL('./fixtures/revolut-klassifikation.csv', import.meta.url), 'utf8');
const rows = revolutAdapter.parse(fixture, { rows: parseCsv(fixture, {}) }).rows;

const ACCOUNTS = [
  { id: 'konto-revolut', name: 'Revolut', startBalanceCents: 0 },
  { id: 'konto-spar', name: 'Spar', startBalanceCents: 0 },
  { id: 'konto-bank', name: 'Bank', startBalanceCents: 0 },
];
const CATEGORIES = [
  { id: 'cat-essen', name: 'Essen', type: 'expense' },
  { id: 'cat-gehalt', name: 'Gehalt', type: 'income' },
];

const RULES = [
  createRule({ id: 'r-essen', pattern: 'beispielkaffee', target: 'expense', categoryId: 'cat-essen' }),
  createRule({ id: 'r-firma', pattern: 'to musterfirma gmbh', target: 'expense', categoryId: 'cat-essen' }),
  createRule({ id: 'r-eingang', pattern: 'ueberweisung von musterperson', target: 'income', categoryId: 'cat-gehalt' }),
  createRule({ id: 'r-zahlung', pattern: 'zahlung von musterfirma gmbh', target: 'income', categoryId: 'cat-gehalt' }),
  createRule({ id: 'r-umbuchung', pattern: 'auf anlagekonto', target: 'transfer', counterAccountId: 'konto-spar' }),
];

const plan = (over = {}) => buildImportPlan({
  rows,
  rules: RULES,
  transactions: [],
  annotations: [],
  accounts: ACCOUNTS,
  categories: CATEGORIES,
  accountId: 'konto-revolut',
  batchId: 'batch-1',
  importedAt: '2026-01-20T10:00:00Z',
  feeCategoryId: 'cat-bankgebuehren',
  idFactory: (() => { let counter = 0; return () => `id-${++counter}`; })(),
  ...over,
});

test('Der Plan bucht Ausgaben, Einnahmen und Umbuchungen', async () => {
  const result = await plan();
  const kinds = result.bookings.map(booking => booking.kind + ':' + booking.class);
  assert.deepEqual(kinds, [
    'transaction:outgoing',
    'transfer:own',
    'transaction:outgoing',
    'transaction:incoming',
    'transaction:fee',
    'transaction:incoming',
  ]);
  assert.equal(result.stats.bookings, 6);
});

test('Die Umtauschzeile wird nicht gebucht, ihre Gebuehr schon', async () => {
  const result = await plan();
  const fee = result.bookings.find(booking => booking.class === 'fee');
  assert.ok(fee, 'die Gebuehr der Umtauschzeile wird gebucht');
  assert.equal(fee.record.type, 'expense');
  assert.equal(fee.record.amountCents, 150);
  assert.equal(fee.record.categoryId, 'cat-bankgebuehren');
  assert.equal(fee.record.accountId, 'konto-revolut');
  const exchange = result.skippedRows.find(entry => entry.reason.includes('Waehrungstausch'));
  assert.ok(exchange, 'die Umtauschzeile selbst bleibt ungebucht');
  assert.equal(result.stats.fees, 1);
});

test('Die Gebuehrenkategorie wird beim ersten Import angelegt', async () => {
  const result = await plan();
  const created = result.categories.find(category => category.id === 'cat-bankgebuehren');
  assert.ok(created);
  assert.equal(created.name, 'Bankgebühren');
  assert.equal(created.type, 'expense');
});

test('Ohne Zielkonto bleibt die eigene Zeile in der Vorschau', async () => {
  const result = await plan();
  const offen = result.skippedRows.find(entry => entry.reason === 'kein Gegenkonto');
  assert.ok(offen, 'die Aufladung der eigenen Karte hat kein Gegenkonto');
});

test('Zeilen ohne Kategorie werden nicht gebucht', async () => {
  const ohneRegeln = await plan({ rules: [] });
  const ohneKategorie = ohneRegeln.skippedRows.filter(entry => entry.reason === 'keine Kategorie');
  assert.equal(ohneKategorie.length, 5, 'Ausgaben und Einnahmen ohne Kategorie');
});

test('Eine Zeile mit Betrag 0 bucht die Gebuehr als Buchung', async () => {
  const mitRegel = await plan({
    rules: [...RULES, createRule({ id: 'r-abo', pattern: 'metal-abo gebuehr', target: 'expense', categoryId: 'cat-abo' })],
    categories: [...CATEGORIES, { id: 'cat-abo', name: 'Metal-Abo', type: 'expense' }],
  });
  const abo = mitRegel.bookings.find(booking => booking.rowIndex === 9);
  assert.ok(abo, 'die Abo-Zeile wird gebucht');
  assert.equal(abo.record.amountCents, 1200, 'der Betrag steckt in der Gebuehrenspalte');
  assert.equal(abo.record.categoryId, 'cat-abo');
  assert.equal(mitRegel.bookings.filter(booking => booking.rowIndex === 9).length, 1, 'keine zweite Gebuehrbuchung');
});

test('Jede Buchung traegt ihre Import-Provenienz', async () => {
  const result = await plan();
  for (const booking of result.bookings) {
    assert.equal(booking.record.import.batchId, 'batch-1');
    assert.match(booking.record.import.fingerprint, /^[0-9a-f]{64}$/);
    assert.equal(booking.record.import.source, 'revolut');
  }
});

test('Ein Duplikat wird nicht gebucht', async () => {
  const erste = await plan();
  const transaction = erste.bookings[0].record;
  const zweit = await plan({ transactions: [transaction] });
  const doppelt = zweit.skippedRows.filter(entry => entry.reason === 'bereits importiert');
  assert.equal(doppelt.length, 1);
  assert.equal(zweit.stats.duplicates, 1);
});

test('Der Plan laesst sich in den Bestand schreiben', async () => {
  const data = createEmptyDesktopData();
  data.ledger.accounts = ACCOUNTS;
  data.ledger.categories = CATEGORIES;
  data.ledger.settings = { defaultAccountId: 'konto-revolut' };
  const result = await plan();
  const next = applyImportPlan(data, result);
  assert.equal(next.ledger.transactions.length, 5);
  assert.equal(next.ledger.transfers.length, 1);
  assert.ok(next.ledger.categories.some(category => category.id === 'cat-bankgebuehren'));
  assert.equal(next.importRules.length, RULES.length);
  const transfer = next.ledger.transfers[0];
  assert.equal(transfer.fromAccountId, 'konto-revolut');
  assert.equal(transfer.toAccountId, 'konto-spar');
  assert.equal(transfer.amountCents, 10000);
});

// --- Waehrungstausch in der Vorschau (Revolut-Restarbeit) ------------------

test('Der Waehrungstausch wird nicht gebucht, aber in der Vorschau benannt', async () => {
  const text = readFileSync(new URL('./fixtures/revolut-umtausch.csv', import.meta.url), 'utf8');
  const exchangeRows = revolutAdapter.parse(text, { rows: parseCsv(text, {}) }).rows;
  const result = await buildImportPlan({
    rows: exchangeRows,
    rules: [],
    transactions: [],
    annotations: [],
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    accountId: 'konto-revolut',
    batchId: 'batch-fx',
    importedAt: '2026-04-29T10:00:00Z',
    feeCategoryId: 'cat-bankgebuehren',
    idFactory: (() => { let counter = 0; return () => `id-${++counter}`; })(),
  });
  assert.equal(result.bookings.length, 0, 'ein Waehrungstausch wird nicht gebucht');
  const reasons = result.skippedRows.map(entry => entry.reason);
  const named = reasons.filter(reason => reason.includes('2445.00 USD -> 2087.06 EUR'));
  assert.equal(named.length, 2, 'beide Zeilen des Paares nennen den Umrechnungsbetrag');
  const ambiguous = reasons.filter(reason => reason === 'Waehrungstausch - nicht gebucht');
  assert.equal(ambiguous.length, 3, 'die mehrdeutigen Zeilen bleiben ohne Umrechnungsangabe');
});
