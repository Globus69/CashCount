import test from 'node:test';
import assert from 'node:assert/strict';

import {
  analyzeAmounts, buildContractDraft, detectInterval, detectRecurringPatterns,
  patternsWithoutContract, suggestKind, suggestProvider, suggestSubtype,
} from '../core/recurring-detection.mjs';
import { normalizeDesktopData } from '../core/model.mjs';

// Ausschliesslich erfundene Buchungen. Keine App-Daten, keine echten Zahlungen.
const expense = (id, date, amountCents, note, extra = {}) => ({
  id, date, type: 'expense', amountCents, accountId: 'konto-1', categoryId: 'kategorie-1', note, ...extra,
});

test('Das Intervall einer monatlichen Reihe wird erkannt', () => {
  const result = detectInterval(['2026-01-12', '2026-02-12', '2026-03-12']);
  assert.equal(result.interval, 'monthly');
  assert.equal(result.consistency, 1);
  assert.equal(result.toleranceDays, 3);
});

test('Monatliche Termine duerfen drei Tage abweichen', () => {
  const result = detectInterval(['2026-01-05', '2026-02-07', '2026-03-06']);
  assert.equal(result.interval, 'monthly');
});

test('Das Intervall einer woechentlichen Reihe wird erkannt', () => {
  const result = detectInterval(['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26']);
  assert.equal(result.interval, 'weekly');
});

test('Das Intervall einer quartalsweisen Reihe wird erkannt', () => {
  const result = detectInterval(['2026-01-10', '2026-04-10', '2026-07-10']);
  assert.equal(result.interval, 'quarterly');
});

test('Das Intervall einer jaehrlichen Reihe wird erkannt', () => {
  const result = detectInterval(['2025-06-01', '2026-06-01']);
  assert.equal(result.interval, 'yearly');
});

test('Ohne belastbare Reihe gibt es kein Intervall', () => {
  assert.equal(detectInterval([]), null);
  assert.equal(detectInterval(['2026-01-01']), null);
  assert.equal(detectInterval(['2026-01-01', '2026-01-20', '2026-03-05']), null);
});

test('Ein Monatsende am 31. bleibt monatlich', () => {
  const result = detectInterval(['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.equal(result.interval, 'monthly');
});

test('Art, Anbieter und Unterart kommen aus den Schluesselwoertern', () => {
  assert.equal(suggestKind('allianz versicherung'), 'insurance');
  assert.equal(suggestKind('netflix'), 'subscription');
  assert.equal(suggestKind('marina'), 'mooring');
  assert.equal(suggestKind('miete hausverwaltung'), 'rent');
  assert.equal(suggestKind('beispiel ohne schluesselwort'), null);
  assert.equal(suggestProvider('netflix'), 'Netflix');
  assert.equal(suggestProvider('allianz versicherung'), 'Allianz');
  assert.equal(suggestProvider('unbekannter empfaenger'), null);
  assert.equal(suggestSubtype('allianz bootshaftpflicht'), 'Bootshaftpflicht');
});

test('Drei gleiche Zahlungen ergeben einen Vorschlag', () => {
  const transactions = [
    expense('t1', '2026-01-12', 1299, 'NETFLIX'),
    expense('t2', '2026-02-12', 1299, 'NETFLIX'),
    expense('t3', '2026-03-12', 1299, 'NETFLIX'),
  ];
  const patterns = detectRecurringPatterns(transactions);
  assert.equal(patterns.length, 1);
  const pattern = patterns[0];
  assert.equal(pattern.key, 'netflix');
  assert.equal(pattern.interval, 'monthly');
  assert.equal(pattern.count, 3);
  assert.equal(pattern.kind, 'subscription');
  assert.equal(pattern.provider, 'Netflix');
  assert.equal(pattern.amountStable, true);
  assert.equal(pattern.expectedAmountCents, 1299);
  assert.ok(pattern.confidence > 0.5);
  assert.match(pattern.reason, /3 Zahlungen monatlich/);
});

test('Zwei Treffer genuegen nur bei einem jaehrlichen Intervall', () => {
  const yearly = [
    expense('y1', '2025-06-01', 50000, 'Allianz Versicherung'),
    expense('y2', '2026-06-01', 50000, 'Allianz Versicherung'),
  ];
  const patterns = detectRecurringPatterns(yearly);
  assert.equal(patterns.length, 1);
  assert.equal(patterns[0].interval, 'yearly');
  assert.equal(patterns[0].kind, 'insurance');
  assert.equal(patterns[0].provider, 'Allianz');

  const monthly = [
    expense('m1', '2026-01-12', 1299, 'NETFLIX'),
    expense('m2', '2026-02-12', 1299, 'NETFLIX'),
  ];
  assert.equal(detectRecurringPatterns(monthly).length, 0);
});

test('Zwei gleiche Buchungen ohne Intervall ergeben keinen Vorschlag', () => {
  const transactions = [
    expense('x1', '2026-01-12', 1299, 'NETFLIX'),
    expense('x2', '2026-02-20', 1299, 'NETFLIX'),
  ];
  assert.equal(detectRecurringPatterns(transactions).length, 0);
});

test('Buchungen mit Vertragsverweis werden nicht erneut vorgeschlagen', () => {
  const transactions = [
    expense('t1', '2026-01-12', 1299, 'NETFLIX'),
    expense('t2', '2026-02-12', 1299, 'NETFLIX', { recurringId: 'vertrag-1' }),
    expense('t3', '2026-03-12', 1299, 'NETFLIX'),
  ];
  assert.equal(detectRecurringPatterns(transactions).length, 0);
  assert.equal(detectRecurringPatterns(transactions, { includeLinked: true }).length, 1);
});

test('Ohne Beschreibung gibt es keine Gruppe', () => {
  const transactions = [
    { id: 'a', date: '2026-01-12', type: 'expense', amountCents: 1299, accountId: 'k', categoryId: 'c' },
    { id: 'b', date: '2026-02-12', type: 'expense', amountCents: 1299, accountId: 'k', categoryId: 'c' },
    { id: 'c', date: '2026-03-12', type: 'expense', amountCents: 1299, accountId: 'k', categoryId: 'c' },
  ];
  assert.equal(detectRecurringPatterns(transactions).length, 0);
});

test('Das Geschaeft aus der Zuordnung dient als Empfangername', () => {
  const transactions = [
    { id: 'a', date: '2026-01-12', type: 'expense', amountCents: 1299, accountId: 'k', categoryId: 'c' },
    { id: 'b', date: '2026-02-12', type: 'expense', amountCents: 1299, accountId: 'k', categoryId: 'c' },
    { id: 'c', date: '2026-03-12', type: 'expense', amountCents: 1299, accountId: 'k', categoryId: 'c' },
  ];
  const annotations = [
    { transactionId: 'a', merchant: 'Netflix' },
    { transactionId: 'b', merchant: 'Netflix' },
    { transactionId: 'c', merchant: 'Netflix' },
  ];
  const patterns = detectRecurringPatterns(transactions, { annotations });
  assert.equal(patterns.length, 1);
  assert.equal(patterns[0].key, 'netflix');
});

test('Der Betragsverlauf erkennt Stufen', () => {
  const amounts = analyzeAmounts([
    { date: '2026-01-12', amountCents: 1000 },
    { date: '2026-02-12', amountCents: 1000 },
    { date: '2026-03-12', amountCents: 1100 },
  ]);
  assert.equal(amounts.stable, false);
  assert.equal(amounts.stepped, true);
  assert.equal(amounts.expectedAmountCents, 1100);
  assert.equal(amounts.amountToleranceCents, 100);
  assert.deepEqual(amounts.amountHistory, [{ date: '2026-03-12', fromCents: 1000, toCents: 1100 }]);
});

test('Der Vertragsentwurf traegt die Pflichtangaben und bleibt ein Vorschlag', () => {
  const transactions = [
    expense('t1', '2026-01-12', 1299, 'NETFLIX'),
    expense('t2', '2026-02-12', 1299, 'NETFLIX'),
    expense('t3', '2026-03-12', 1299, 'NETFLIX'),
  ];
  const pattern = detectRecurringPatterns(transactions)[0];
  const draft = buildContractDraft(pattern, { id: 'vertrag-1', categoryId: 'kategorie-1', accountId: 'konto-1' });
  assert.equal(draft.id, 'vertrag-1');
  assert.equal(draft.interval, 'monthly');
  assert.equal(draft.amountCents, 1299);
  assert.equal(draft.startDate, '2026-01-12');
  assert.deepEqual(draft.match.patterns, ['netflix']);
  assert.equal(draft.kind, 'subscription');
  assert.equal(draft.provider, 'Netflix');
  assert.equal(draft.autoBook, false, 'der iPhone darf den Vertrag nicht materialisieren');
  assert.equal(draft.status, 'active');
  assert.equal(draft.toleranceDays, 3);
});

test('Ein Vertragsentwurf ohne Kategorie oder Konto wird abgewiesen', () => {
  const pattern = { key: 'netflix', direction: 'expense', interval: 'monthly', expectedAmountCents: 1299, firstDate: '2026-01-12', amountHistory: [] };
  assert.throws(() => buildContractDraft(pattern, { id: 'v', accountId: 'k' }), /Kategorie/);
  assert.throws(() => buildContractDraft(pattern, { id: 'v', categoryId: 'c' }), /Konto/);
  assert.throws(() => buildContractDraft(pattern, { categoryId: 'c', accountId: 'k' }), /Id/);
});

test('Ein Vertragsentwurf ist im Modell gueltig', () => {
  const draft = buildContractDraft({
    key: 'allianz versicherung', direction: 'expense', interval: 'yearly', expectedAmountCents: 50000,
    firstDate: '2026-06-01', amountHistory: [{ date: '2026-06-01', fromCents: 48000, toCents: 50000 }],
    kind: 'insurance', provider: 'Allianz', toleranceDays: 10,
  }, { id: 'vertrag-1', categoryId: 'kategorie-1', accountId: 'konto-1' });
  const data = {
    budgetDesktopVersion: 1,
    ledger: {
      settings: {},
      accounts: [{ id: 'konto-1', name: 'Giro', startBalanceCents: 0 }],
      categories: [{ id: 'kategorie-1', name: 'Versicherung', type: 'expense' }],
      transactions: [], transfers: [], recurring: [draft],
    },
    budget: { months: [], templates: [], carryovers: [] },
    plans: { events: [], links: [] }, goals: [],
    envelopes: { settings: null, buckets: [], allocations: [] }, refunds: [],
  };
  const normalized = normalizeDesktopData(data);
  const stored = normalized.ledger.recurring[0];
  assert.equal(stored.kind, 'insurance');
  assert.equal(stored.provider, 'Allianz');
  assert.equal(stored.autoBook, false);
  assert.equal(stored.amountHistory.length, 1);
});

test('Ein ungueltiges Intervall wird abgewiesen', () => {
  const data = {
    budgetDesktopVersion: 1,
    ledger: {
      settings: {},
      accounts: [{ id: 'konto-1', name: 'Giro', startBalanceCents: 0 }],
      categories: [{ id: 'kategorie-1', name: 'Versicherung', type: 'expense' }],
      transactions: [], transfers: [],
      recurring: [{ id: 'v1', type: 'expense', amountCents: 100, accountId: 'konto-1', categoryId: 'kategorie-1', interval: 'woechentlich', startDate: '2026-01-01' }],
    },
    budget: { months: [], templates: [], carryovers: [] },
    plans: { events: [], links: [] }, goals: [],
    envelopes: { settings: null, buckets: [], allocations: [] }, refunds: [],
  };
  assert.throws(() => normalizeDesktopData(data), /interval/);
});

test('Muster mit Vertrag werden nicht erneut vorgeschlagen', () => {
  const transactions = [
    expense('t1', '2026-01-12', 1299, 'NETFLIX'),
    expense('t2', '2026-02-12', 1299, 'NETFLIX'),
    expense('t3', '2026-03-12', 1299, 'NETFLIX'),
  ];
  const patterns = detectRecurringPatterns(transactions);
  const contracts = [{ id: 'v1', match: { patterns: ['netflix'] } }];
  assert.equal(patternsWithoutContract(patterns, contracts).length, 0);
  assert.equal(patternsWithoutContract(patterns, []).length, 1);
});
