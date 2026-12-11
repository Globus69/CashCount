import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeDescription, importFingerprint, importFileFingerprint, findDuplicates,
} from '../core/import-rules.mjs';

const row = (over = {}) => ({
  date: '2026-01-08',
  startedAt: '2026-01-07',
  startedAtTime: '2026-01-07 12:30:00',
  completedAt: '2026-01-08',
  typeRaw: 'Kartenbezahlung',
  type: 'kartenbezahlung',
  product: 'Giro',
  amountCents: -490,
  currency: 'EUR',
  description: 'Beispielkaffee',
  balanceCents: 49510,
  route: 'expense',
  ...over,
});

const manualTransaction = (over = {}) => ({
  id: 'tx-1', date: '2026-01-08', type: 'expense', amountCents: 490,
  accountId: 'konto-1', categoryId: 'cat-1',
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
  assert.match(await importFingerprint(row()), /^[0-9a-f]{64}$/);
});

test('Der Fingerprint bleibt stabil, wenn sich der Kontostand verschiebt', async () => {
  const first = await importFingerprint(row({ balanceCents: 49510 }));
  const later = await importFingerprint(row({ balanceCents: 12345 }));
  assert.equal(first, later, 'ein spaeterer Export verschiebt jeden Kontostand');
});

test('Der Fingerprint aendert sich mit Zeit, Typ, Produkt, Waehrung, Betrag und Beschreibung', async () => {
  const base = await importFingerprint(row());
  assert.notEqual(base, await importFingerprint(row({ startedAtTime: '2026-01-07 12:30:01' })));
  assert.notEqual(base, await importFingerprint(row({ typeRaw: 'Transfer' })));
  assert.notEqual(base, await importFingerprint(row({ product: 'Giro2' })));
  assert.notEqual(base, await importFingerprint(row({ currency: 'USD' })));
  assert.notEqual(base, await importFingerprint(row({ amountCents: -491 })));
  assert.notEqual(base, await importFingerprint(row({ description: 'Anderer Laden' })));
});

test('Der Dateifingerprint beruecksichtigt zusaetzlich den Kontostand', async () => {
  const first = await importFileFingerprint(row({ balanceCents: 49510 }));
  const later = await importFileFingerprint(row({ balanceCents: 12345 }));
  assert.notEqual(first, later);
});

test('Fehlt die Uhrzeit, faellt der Fingerprint auf das Datum zurueck', async () => {
  const withTime = await importFingerprint(row());
  const withoutTime = await importFingerprint(row({ startedAtTime: null }));
  assert.notEqual(withTime, withoutTime);
  const results = await findDuplicates([row({ startedAtTime: null })], {
    transactions: [], accountId: 'konto-1',
  });
  assert.equal(results[0].uncertain, true, 'die Duplikatpruefung ist unsicher');
  assert.equal(results[0].status, 'new');
});

// --- Duplikaterkennung --------------------------------------------------

test('Eine neue Zeile ohne Treffer bleibt neu', async () => {
  const results = await findDuplicates([row()], { transactions: [], accountId: 'konto-1' });
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'new');
  assert.equal(results[0].match, null);
  assert.equal(results[0].uncertain, false);
});

test('Derselbe Vorgang in zwei Exporten mit unterschiedlichem Zeitraum ist ein Duplikat', async () => {
  // Erster Export: Kontostand 495,10. Spaeterer Export mit anderem
  // Zeitfenster: derselbe Vorgang, aber der Kontostand ist verschoben.
  const fingerprint = await importFingerprint(row({ balanceCents: 49510 }));
  const results = await findDuplicates([row({ balanceCents: 12345 })], {
    accountId: 'konto-1',
    transactions: [{
      id: 'tx-1', date: '2026-01-08', type: 'expense', amountCents: 490,
      accountId: 'konto-1', categoryId: 'cat-1',
      import: { source: 'revolut', batchId: 'b-1', fingerprint, balanceCents: 49510 },
    }],
  });
  assert.equal(results[0].status, 'duplicate');
  assert.equal(results[0].match.transactionId, 'tx-1');
  assert.ok(results[0].hint, 'der abweichende Kontostand wird als Hinweis genannt');
});

test('Ein Treffer mit gleichem Kontostand erzeugt keinen Hinweis', async () => {
  const fingerprint = await importFingerprint(row());
  const results = await findDuplicates([row()], {
    accountId: 'konto-1',
    transactions: [{
      id: 'tx-1', date: '2026-01-08', type: 'expense', amountCents: 490,
      accountId: 'konto-1', categoryId: 'cat-1',
      import: { source: 'revolut', batchId: 'b-1', fingerprint, balanceCents: 49510 },
    }],
  });
  assert.equal(results[0].status, 'duplicate');
  assert.equal(results[0].hint, null);
});

test('Zwei gleiche Kaeufe am selben Tag zu verschiedenen Uhrzeiten werden beide importiert', async () => {
  const results = await findDuplicates(
    [
      row({ startedAtTime: '2026-01-07 09:00:00' }),
      row({ startedAtTime: '2026-01-07 15:30:00' }),
    ],
    { transactions: [], accountId: 'konto-1' },
  );
  assert.equal(results[0].status, 'new');
  assert.equal(results[1].status, 'new');
  assert.notEqual(results[0].fingerprint, results[1].fingerprint);
});

test('Zwei identische Zeilen in derselben Sekunde werden beide importiert', async () => {
  const results = await findDuplicates(
    [
      row({ startedAtTime: '2026-01-07 09:00:00' }),
      row({ startedAtTime: '2026-01-07 09:00:00' }),
    ],
    { transactions: [], accountId: 'konto-1' },
  );
  assert.equal(results[0].status, 'new');
  assert.equal(results[1].status, 'new');
  assert.notEqual(results[0].fingerprint, results[1].fingerprint);
  assert.ok(results[0].fingerprint.endsWith('#1'));
  assert.ok(results[1].fingerprint.endsWith('#2'));
});

test('Die laufende Nummer ist bei einem erneuten Import derselben Datei stabil', async () => {
  const rows = [
    row({ startedAtTime: '2026-01-07 09:00:00' }),
    row({ startedAtTime: '2026-01-07 09:00:00' }),
  ];
  const first = await findDuplicates(rows, { transactions: [], accountId: 'konto-1' });
  const second = await findDuplicates(rows, { transactions: [], accountId: 'konto-1' });
  assert.deepEqual(first.map(r => r.fingerprint), second.map(r => r.fingerprint));
});

test('Ein manuell erfasstes Gegenstueck wird als moegliches Duplikat markiert', async () => {
  const results = await findDuplicates([row({ date: '2026-01-10' })], {
    accountId: 'konto-1',
    transactions: [manualTransaction({ date: '2026-01-08' })],
  });
  assert.equal(results[0].status, 'possible');
  assert.equal(results[0].match.transactionId, 'tx-1');
});

test('Ein Gegenstueck ausserhalb der Toleranz wird nicht markiert', async () => {
  const results = await findDuplicates([row({ date: '2026-01-11' })], {
    accountId: 'konto-1',
    transactions: [manualTransaction({ date: '2026-01-08' })],
  });
  assert.equal(results[0].status, 'new');
});

test('Ein Gegenstueck in einem anderen Konto wird nicht markiert', async () => {
  const results = await findDuplicates([row()], {
    accountId: 'konto-2',
    transactions: [manualTransaction({ accountId: 'konto-1' })],
  });
  assert.equal(results[0].status, 'new');
});

test('Ein Gegenstueck mit umgekehrter Richtung wird nicht markiert', async () => {
  const results = await findDuplicates([row()], {
    accountId: 'konto-1',
    transactions: [manualTransaction({ type: 'income' })],
  });
  assert.equal(results[0].status, 'new');
});

test('Ohne gewaehltes Konto wird das Gegenstueck nicht markiert', async () => {
  const results = await findDuplicates([row()], {
    accountId: null,
    transactions: [manualTransaction()],
  });
  assert.equal(results[0].status, 'new');
  assert.equal(results[0].scoped, false);
});
