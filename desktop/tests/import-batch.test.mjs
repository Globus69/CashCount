import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parseCsv } from '../core/statements/csv.mjs';
import { revolutAdapter } from '../core/statements/revolut.mjs';
import { buildImportPlan, applyImportPlan } from '../core/import-plan.mjs';
import { importBatches, importRecordHash, undoImport } from '../core/import-batch.mjs';
import { createRule } from '../core/import-rules.mjs';
import { createEmptyDesktopData } from '../core/model.mjs';

const fixture = readFileSync(new URL('./fixtures/revolut-klassifikation.csv', import.meta.url), 'utf8');
const rows = revolutAdapter.parse(fixture, { rows: parseCsv(fixture, {}) }).rows;

const ACCOUNTS = [
  { id: 'konto-revolut', name: 'Revolut', startBalanceCents: 0 },
  { id: 'konto-spar', name: 'Spar', startBalanceCents: 0 },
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
  createRule({ id: 'r-neu', pattern: 'musterfirma gmbh', target: 'expense', categoryId: 'cat-essen', batchId: 'batch-1' }),
];

const leer = () => {
  const data = createEmptyDesktopData();
  data.ledger.accounts = ACCOUNTS;
  data.ledger.categories = CATEGORIES;
  data.ledger.settings = { defaultAccountId: 'konto-revolut' };
  return data;
};

async function importieren(bestand, options = {}) {
  let counter = 0;
  const plan = await buildImportPlan({
    rows, rules: options.rules ?? RULES,
    transactions: bestand.ledger.transactions, annotations: bestand.annotations,
    accounts: ACCOUNTS, categories: bestand.ledger.categories,
    accountId: 'konto-revolut', batchId: options.batchId ?? 'batch-1',
    importedAt: '2026-01-20T10:00:00Z', feeCategoryId: 'cat-bankgebuehren',
    idFactory: () => `id-${++counter}`,
    ...options,
  });
  return { plan, data: applyImportPlan(bestand, plan) };
}

test('Ein Import laesst sich als Ganzes zuruecknehmen', async () => {
  const { plan, data } = await importieren(leer());
  assert.ok(data.ledger.transactions.length > 0, 'der Import hat gebucht');
  assert.ok(data.ledger.transfers.length > 0, 'der Import hat umgebucht');
  assert.equal(data.importRules.length, 6, 'die Regel des Imports kommt zu den bestehenden hinzu');
  assert.ok(data.ledger.categories.some(category => category.id === 'cat-bankgebuehren'));

  const result = await undoImport(data, 'batch-1');
  assert.equal(result.removed.transactions, plan.bookings.filter(b => b.kind === 'transaction').length);
  assert.equal(result.removed.transfers, plan.bookings.filter(b => b.kind === 'transfer').length);
  assert.equal(result.removed.rules, 1);
  assert.equal(result.removed.categories, 1);
  assert.deepEqual(result.data.ledger.transactions, []);
  assert.deepEqual(result.data.ledger.transfers, []);
  assert.equal(result.data.importRules.length, 5, 'nur die Regel des Imports verschwindet');
  assert.equal(result.data.ledger.categories.length, 2, 'nur die importierte Kategorie ist weg');
});

test('Der Rueckgang laesst den Rest des Bestands unberuehrt', async () => {
  const bestand = leer();
  bestand.ledger.transactions.push({ id: 'tx-alt', date: '2025-12-01', type: 'expense', amountCents: 500, accountId: 'konto-revolut', categoryId: 'cat-essen' });
  const { data } = await importieren(bestand);
  const result = await undoImport(data, 'batch-1');
  assert.equal(result.data.ledger.transactions.length, 1);
  assert.equal(result.data.ledger.transactions[0].id, 'tx-alt');
});

test('Eine nachtraeglich geaenderte Buchung blockiert den Rueckgang', async () => {
  const { data } = await importieren(leer());
  const geaendert = structuredClone(data);
  geaendert.ledger.transactions[0].amountCents += 100;
  await assert.rejects(() => undoImport(geaendert, 'batch-1'), error => {
    assert.equal(error.code, 'IMPORT_EDITED');
    assert.equal(error.edited.length, 1);
    assert.equal(error.edited[0].id, data.ledger.transactions[0].id);
    return true;
  });
});

test('Eine geaenderte Notiz blockiert den Rueckgang ebenfalls', async () => {
  const { data } = await importieren(leer());
  const geaendert = structuredClone(data);
  geaendert.ledger.transactions[0].note = 'Von Hand geaendert';
  await assert.rejects(() => undoImport(geaendert, 'batch-1'), error => error.code === 'IMPORT_EDITED');
});

test('Eine unveraenderte Buchung gibt den Rueckgang frei', async () => {
  const { data } = await importieren(leer());
  const roundtrip = structuredClone(data);
  const result = await undoImport(roundtrip, 'batch-1');
  assert.equal(result.removed.transactions > 0, true);
});

test('Der Rueckgang loest die Planverknuepfung der Buchung', async () => {
  const { data } = await importieren(leer());
  const mitLink = structuredClone(data);
  mitLink.plans.events.push({ id: 'event-1', date: '2026-01-08', type: 'expense', amountCents: 490, accountId: 'konto-revolut', categoryId: 'cat-essen' });
  mitLink.plans.links.push({ id: 'link-1', eventId: 'event-1', transactionId: mitLink.ledger.transactions[0].id });
  const result = await undoImport(mitLink, 'batch-1');
  assert.equal(result.removed.links, 1);
  assert.deepEqual(result.data.plans.links, []);
});

test('Eine Erstattung auf einer Importbuchung blockiert den Rueckgang', async () => {
  const { data } = await importieren(leer());
  const mitErstattung = structuredClone(data);
  const ausgabe = mitErstattung.ledger.transactions.find(record => record.type === 'expense');
  const einnahme = mitErstattung.ledger.transactions.find(record => record.type === 'income');
  mitErstattung.ledger.transactions.push({ id: 'tx-erstattung', date: '2026-01-09', type: 'income', amountCents: 490, accountId: 'konto-revolut', categoryId: 'cat-gehalt' });
  mitErstattung.refunds.push({ id: 'refund-1', expenseTransactionId: ausgabe.id, refundTransactionId: 'tx-erstattung', amountCents: 490 });
  await assert.rejects(() => undoImport(mitErstattung, 'batch-1'), error => {
    assert.equal(error.code, 'IMPORT_REFUNDED');
    return true;
  });
});

test('Ein unbekannter Import kann nicht zurueckgenommen werden', async () => {
  await assert.rejects(() => undoImport(leer(), 'batch-gibtsnicht'), /nichts mehr zurueckzunehmen/);
  await assert.rejects(() => undoImport(leer(), ''), /Batch-Id/);
});

test('Die Batches des Bestands werden angezeigt', async () => {
  const { data } = await importieren(leer());
  const batches = importBatches(data);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].batchId, 'batch-1');
  assert.equal(batches[0].source, 'revolut');
  assert.ok(batches[0].transactions > 0);
  assert.equal(batches[0].transfers, 1);
  assert.equal(batches[0].rules, 1);
  assert.equal(batches[0].categories, 1);
});

test('Der Fingerabdruck einer Buchung aendert sich mit ihrem Inhalt', async () => {
  const record = { id: 'tx-1', date: '2026-01-08', type: 'expense', amountCents: 490, accountId: 'konto-1', categoryId: 'cat-1', recurringId: null, note: 'Kaffee' };
  const hash = await importRecordHash(record);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hash, await importRecordHash({ ...record }), 'gleicher Inhalt, gleicher Abdruck');
  assert.notEqual(hash, await importRecordHash({ ...record, amountCents: 491 }));
  assert.notEqual(hash, await importRecordHash({ ...record, note: 'Tee' }));
  assert.equal(hash, await importRecordHash({ ...record, place: { id: 'p-1', name: 'Ort' } }), 'fremde Felder zaehlen nicht');
});


test('C5: Der Rueckgang loest auch occurrenceDate von Planereignissen', async () => {
  const { data } = await importieren(leer());
  const bestand = structuredClone(data);
  bestand.ledger.recurring.push({
    id: 'rec-1', name: 'Abo', amountCents: 490, type: 'expense', accountId: 'konto-revolut',
    categoryId: 'cat-essen', interval: 'monthly', startDate: '2026-01-08', createdFrom: 'batch-1',
  });
  bestand.plans.events.push({
    id: 'event-1', date: '2026-01-08', type: 'expense', amountCents: 490, accountId: 'konto-revolut',
    categoryId: 'cat-essen', recurringId: 'rec-1', occurrenceDate: '2026-01-08',
  });
  // Ohne Link auf eine Importbuchung (mit Link sperrt der Rueckgang: IMPORT_IN_USE).
  const result = await undoImport(bestand, 'batch-1');
  const event = result.data.plans.events.find(e => e.id === 'event-1');
  assert.equal(event.recurringId ?? null, null);
  assert.equal(event.occurrenceDate ?? null, null);
});

test('C5: Eine Kategorie mit Unterkategorie bleibt beim Rueckgang erhalten', async () => {
  const { data } = await importieren(leer());
  const bestand = structuredClone(data);
  bestand.ledger.categories.push({ id: 'cat-kind', name: 'Kind', type: 'expense', parentId: 'cat-bankgebuehren' });
  const result = await undoImport(bestand, 'batch-1');
  assert.ok(result.data.ledger.categories.some(c => c.id === 'cat-bankgebuehren'));
});
