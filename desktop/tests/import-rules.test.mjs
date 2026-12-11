import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeDescription, importFingerprint, importFileFingerprint, findDuplicates,
} from '../core/import-rules.mjs';

const row = (over = {}) => ({
  date: '2026-01-08',
  amountCents: -490,
  currency: 'EUR',
  description: 'Beispielkaffee',
  balanceCents: 49510,
  route: 'expense',
  ...over,
});

// --- Normalisierung -----------------------------------------------------

test('Normalisierung entfernt Kartenmasken, Orte und Ziffern', () => {
  assert.equal(normalizeDescription('Einzahlung von *5024'), 'einzahlung von');
  assert.equal(normalizeDescription('Booking.com*AMSTERDAM'), 'booking.com');
  assert.equal(normalizeDescription('Caffè Nero'), 'caffe nero');
  assert.equal(normalizeDescription('Überweisung von Musterperson'), 'uberweisung von musterperson');
  assert.equal(normalizeDescription('Kartenlieferungsgebühr'), 'kartenlieferungsgebuhr');
  assert.equal(normalizeDescription('  '), '');
});

test('Die normalisierte Beschreibung ist unabhaengig von der Kartennummer', () => {
  assert.equal(
    normalizeDescription('Einzahlung von *5024'),
    normalizeDescription('Einzahlung von *7788'),
  );
});

test('Die Normalisierung behaelt die Richtung einer Ueberweisung auseinander', () => {
  assert.notEqual(
    normalizeDescription('Überweisung von Musterperson'),
    normalizeDescription('Überweisung an Musterperson'),
  );
});

// --- Fingerprint --------------------------------------------------------

test('Der Fingerprint ist ein SHA-256 in Hexschreibweise', async () => {
  const value = await importFingerprint(row());
  assert.match(value, /^[0-9a-f]{64}$/);
});

test('Der Fingerprint bleibt stabil, wenn sich der Kontostand verschiebt', async () => {
  const first = await importFingerprint(row({ balanceCents: 49510 }));
  const later = await importFingerprint(row({ balanceCents: 12345 }));
  assert.equal(first, later, 'ein spaeterer Export verschiebt jeden Kontostand');
});

test('Der Fingerprint aendert sich mit Datum, Betrag, Waehrung und Beschreibung', async () => {
  const base = await importFingerprint(row());
  assert.notEqual(base, await importFingerprint(row({ date: '2026-01-09' })));
  assert.notEqual(base, await importFingerprint(row({ amountCents: -491 })));
  assert.notEqual(base, await importFingerprint(row({ currency: 'USD' })));
  assert.notEqual(base, await importFingerprint(row({ description: 'Anderer Laden' })));
});

test('Der Dateifingerprint beruecksichtigt zusaetzlich den Kontostand', async () => {
  const first = await importFileFingerprint(row({ balanceCents: 49510 }));
  const later = await importFileFingerprint(row({ balanceCents: 12345 }));
  assert.notEqual(first, later);
});

// --- Duplikaterkennung --------------------------------------------------

test('Eine neue Zeile ohne Treffer bleibt neu', async () => {
  const results = await findDuplicates([row()], { transactions: [], accountId: 'konto-1' });
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'new');
  assert.equal(results[0].match, null);
});

test('Ein bereits importierter Vorgang mit gleichem Fingerprint ist ein Duplikat', async () => {
  const fingerprint = await importFingerprint(row());
  const results = await findDuplicates([row()], {
    accountId: 'konto-1',
    transactions: [{
      id: 'tx-1', date: '2026-01-08', type: 'expense', amountCents: 490,
      accountId: 'konto-1', categoryId: 'cat-1',
      import: { source: 'revolut', batchId: 'b-1', fingerprint },
    }],
  });
  assert.equal(results[0].status, 'duplicate');
  assert.equal(results[0].match.source, 'ledger');
  assert.equal(results[0].match.transactionId, 'tx-1');
});

test('Ein manuell erfasstes Gegenstueck wird als moegliches Duplikat markiert', async () => {
  const results = await findDuplicates([row({ date: '2026-01-10' })], {
    accountId: 'konto-1',
    transactions: [{
      id: 'tx-2', date: '2026-01-08', type: 'expense', amountCents: 490,
      accountId: 'konto-1', categoryId: 'cat-1',
    }],
  });
  assert.equal(results[0].status, 'possible');
  assert.equal(results[0].match.transactionId, 'tx-2');
});

test('Ein Gegenstueck ausserhalb der Toleranz wird nicht markiert', async () => {
  const results = await findDuplicates([row({ date: '2026-01-11' })], {
    accountId: 'konto-1',
    transactions: [{
      id: 'tx-3', date: '2026-01-08', type: 'expense', amountCents: 490,
      accountId: 'konto-1', categoryId: 'cat-1',
    }],
  });
  assert.equal(results[0].status, 'new');
});

test('Ein Gegenstueck in einem anderen Konto wird nicht markiert', async () => {
  const results = await findDuplicates([row()], {
    accountId: 'konto-2',
    transactions: [{
      id: 'tx-4', date: '2026-01-08', type: 'expense', amountCents: 490,
      accountId: 'konto-1', categoryId: 'cat-1',
    }],
  });
  assert.equal(results[0].status, 'new');
});

test('Ein Gegenstueck mit umgekehrter Richtung wird nicht markiert', async () => {
  const results = await findDuplicates([row()], {
    accountId: 'konto-1',
    transactions: [{
      id: 'tx-5', date: '2026-01-08', type: 'income', amountCents: 490,
      accountId: 'konto-1', categoryId: 'cat-1',
    }],
  });
  assert.equal(results[0].status, 'new');
});

test('Ohne gewaehltes Konto wird das Gegenstueck nicht markiert', async () => {
  const results = await findDuplicates([row()], {
    accountId: null,
    transactions: [{
      id: 'tx-6', date: '2026-01-08', type: 'expense', amountCents: 490,
      accountId: 'konto-1', categoryId: 'cat-1',
    }],
  });
  assert.equal(results[0].status, 'new');
  assert.equal(results[0].scoped, false);
});

test('Derselbe Vorgang zweimal in der Datei wird als Duplikat erkannt', async () => {
  const results = await findDuplicates(
    [row({ date: '2026-01-08' }), row({ date: '2026-01-08' })],
    { transactions: [], accountId: 'konto-1' },
  );
  assert.equal(results[0].status, 'new');
  assert.equal(results[1].status, 'duplicate');
  assert.equal(results[1].match.source, 'file');
  assert.equal(results[1].match.rowIndex, 0);
});

test('Zwei gleiche Einkaeufe mit unterschiedlichem Kontostand sind zwei Vorgaenge', async () => {
  const results = await findDuplicates(
    [
      row({ date: '2026-01-08', balanceCents: 49510 }),
      row({ date: '2026-01-08', balanceCents: 49020 }),
    ],
    { transactions: [], accountId: 'konto-1' },
  );
  assert.equal(results[0].status, 'new');
  assert.equal(results[1].status, 'new');
});

test('Fehlt der Kontostand, bleibt der moegliche Dublikat offen', async () => {
  const results = await findDuplicates(
    [
      row({ date: '2026-01-08', balanceCents: 49510 }),
      row({ date: '2026-01-08', balanceCents: null }),
    ],
    { transactions: [], accountId: 'konto-1' },
  );
  assert.equal(results[1].status, 'possible');
});
