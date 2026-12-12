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


// --- Regressionen aus der Analyse (C1, C2, C3) -----------------------------

const kaffee = over => ({
  state: 'completed', date: '2026-02-03', startedAtTime: '2026-02-03 08:15:00', typeRaw: 'CARD_PAYMENT',
  product: 'Current', currency: 'EUR', amountCents: -450, description: 'Beispielkaffee', route: 'expense',
  ...over,
});
const synth = (syntheticRows, over = {}) => plan({ rows: syntheticRows, ...over });

test('C1: Ein Re-Import bucht auch Umbuchungen nicht doppelt', async () => {
  const erste = await plan();
  const transaktionen = erste.bookings.filter(b => b.kind === 'transaction').map(b => b.record);
  const umbuchungen = erste.bookings.filter(b => b.kind === 'transfer').map(b => b.record);
  assert.ok(umbuchungen.length > 0);
  const zweite = await plan({ transactions: transaktionen, transfers: umbuchungen });
  assert.equal(zweite.bookings.filter(b => b.kind === 'transfer').length, 0, 'keine zweite Umbuchung');
  assert.equal(zweite.bookings.length, 0, 'der Re-Import bucht nichts');
});

test('C2: Zwei gleiche Zeilen, zweimal importiert, werden nicht verdoppelt', async () => {
  const zeilen = [kaffee(), kaffee()];
  const erste = await synth(zeilen);
  assert.equal(erste.bookings.length, 2);
  const [a, b] = erste.bookings.map(x => x.record.import.fingerprint);
  assert.notEqual(a, b, 'Kollisionen tragen das Suffix #n');
  const zweite = await synth(zeilen, { transactions: erste.bookings.map(x => x.record) });
  assert.equal(zweite.bookings.length, 0);
});

test('C2: Alte Importe mit Basis-Fingerprint werden weiter erkannt', async () => {
  const einzel = await synth([kaffee()]);
  const alt = einzel.bookings[0].record; // gespeichert mit Basis-Fingerprint
  const result = await synth([kaffee(), kaffee()], { transactions: [alt] });
  assert.equal(result.bookings.length, 1, 'nur die zweite Zeile ist neu');
  assert.equal(result.stats.duplicates, 1);
});

test('C3: Eine Zeile mit Betrag 0 ohne Gebuehr wird nicht gebucht', async () => {
  const result = await synth([kaffee({ amountCents: 0 })]);
  assert.equal(result.bookings.length, 0);
  assert.equal(result.skippedRows.length, 1);
});

test('C3: Ein Vorzeichenkonflikt wird als unklar ausgewiesen', async () => {
  const result = await synth([kaffee({ amountCents: 450 })]);
  assert.equal(result.bookings.length, 0);
  assert.match(result.skippedRows[0].reason, /unklar/);
});
