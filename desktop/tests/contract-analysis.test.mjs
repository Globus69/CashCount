import test from 'node:test';
import assert from 'node:assert/strict';

import {
  bookingsOf, contractMonthlyCents, contractOverview, contractYearlyCents, fixedCosts,
  insuranceOverview, missingPayments, nextOccurrence, occurrencesBetween, priceChanges,
  unassignedRegularExpenses,
} from '../core/contract-analysis.mjs';

// Ausschliesslich erfundene Daten.
const contract = (over = {}) => ({
  id: 'vertrag-1', type: 'expense', amountCents: 1299, accountId: 'konto-1', categoryId: 'kategorie-1',
  interval: 'monthly', startDate: '2026-01-12', anchorDay: 12, active: true, status: 'active',
  kind: 'subscription', provider: 'Netflix', match: { patterns: ['netflix'] },
  ...over,
});

const booking = (id, date, note = 'NETFLIX', over = {}) => ({
  id, date, type: 'expense', amountCents: 1299, accountId: 'konto-1', categoryId: 'kategorie-1', note, ...over,
});

test('Die Raten je Monat und Jahr folgen dem Intervall', () => {
  assert.equal(contractMonthlyCents(contract()), 1299);
  assert.equal(contractYearlyCents(contract()), 15588);
  assert.equal(contractMonthlyCents(contract({ interval: 'yearly', amountCents: 12000 })), 1000);
  assert.equal(contractYearlyCents(contract({ interval: 'yearly', amountCents: 12000 })), 12000);
  assert.equal(contractMonthlyCents(contract({ interval: 'quarterly', amountCents: 3000 })), 1000);
  assert.equal(contractMonthlyCents(contract({ interval: 'weekly', amountCents: 1000 })), 4333);
  assert.equal(contractMonthlyCents(contract({ interval: 'daily', amountCents: 100 })), 3042);
});

test('Die erwarteten Termine folgen dem Intervall', () => {
  assert.deepEqual(
    occurrencesBetween(contract(), '2026-01-01', '2026-04-30'),
    ['2026-01-12', '2026-02-12', '2026-03-12', '2026-04-12'],
  );
  assert.deepEqual(
    occurrencesBetween(contract({ interval: 'quarterly', startDate: '2026-01-10', anchorDay: 10 }), '2026-01-01', '2026-12-31'),
    ['2026-01-10', '2026-04-10', '2026-07-10', '2026-10-10'],
  );
  assert.deepEqual(
    occurrencesBetween(contract({ interval: 'yearly', startDate: '2025-06-01', anchorDay: 1 }), '2025-01-01', '2027-12-31'),
    ['2025-06-01', '2026-06-01', '2027-06-01'],
  );
});

test('Der naechste Termin liegt nach dem Stichtag', () => {
  assert.equal(nextOccurrence(contract(), '2026-03-13'), '2026-04-12');
  assert.equal(nextOccurrence(contract(), '2026-04-12'), '2026-05-12');
  assert.equal(nextOccurrence(contract({ endDate: '2026-03-01' }), '2026-03-02'), null);
});

test('Die Buchungen eines Vertrags werden ueber Muster und Verweis gefunden', () => {
  const transactions = [
    booking('b1', '2026-01-12'),
    booking('b2', '2026-02-12'),
    booking('b3', '2026-03-12', 'SONSTIGES'),
  ];
  const found = bookingsOf(contract(), transactions);
  assert.equal(found.length, 2);
  assert.deepEqual(found.map(row => row.id), ['b1', 'b2']);
  const linked = bookingsOf(contract({ match: undefined }), [booking('b4', '2026-03-12', 'SONSTIGES', { recurringId: 'vertrag-1' })]);
  assert.equal(linked.length, 1);
});

test('Die Fixkosten stehen je Art und insgesamt', () => {
  const costs = fixedCosts([
    contract({ id: 'a', kind: 'subscription', amountCents: 1000 }),
    contract({ id: 'b', kind: 'subscription', amountCents: 3000, interval: 'quarterly' }),
    contract({ id: 'c', kind: 'insurance', amountCents: 12000, interval: 'yearly' }),
    contract({ id: 'd', kind: 'insurance', amountCents: 50000, status: 'ended' }),
    contract({ id: 'e', type: 'income', kind: 'other', amountCents: 200000 }),
  ]);
  assert.equal(costs.contracts, 4, 'beendete Vertraege zaehlen nicht mit');
  assert.equal(costs.monthlyCents, 1000 + 1000 + 1000);
  assert.equal(costs.yearlyCents, 12000 + 12000 + 12000);
  assert.equal(costs.incomeMonthlyCents, 200000);
  const kinds = Object.fromEntries(costs.byKind.map(entry => [entry.kind, entry]));
  assert.equal(kinds.subscription.contracts, 2);
  assert.equal(kinds.subscription.monthlyCents, 2000);
  assert.equal(kinds.insurance.contracts, 1);
});

test('Die Versicherungsuebersicht nennt Faelligkeit und Kuendigungsfrist', () => {
  const overview = insuranceOverview([
    contract({
      id: 'v', kind: 'insurance', provider: 'Allianz', subtype: 'Bootshaftpflicht',
      interval: 'yearly', startDate: '2026-06-01', anchorDay: 1, amountCents: 12000,
      attributes: { noticePeriod: 30 },
    }),
  ], { asOf: '2026-01-15' });
  assert.equal(overview.length, 1);
  assert.equal(overview[0].provider, 'Allianz');
  assert.equal(overview[0].subtype, 'Bootshaftpflicht');
  assert.equal(overview[0].yearlyCents, 12000);
  assert.equal(overview[0].nextDue, '2026-06-01');
  assert.equal(overview[0].noticeDeadline, '2026-05-02');
});

test('Preisaenderungen kommen aus dem Betragsverlauf', () => {
  const changes = priceChanges([
    contract({ amountHistory: [{ date: '2026-01-12', fromCents: 12000, toCents: 12600 }] }),
    contract({ id: 'v2', amountHistory: [{ date: '2026-02-12', fromCents: 1000, toCents: 1000 }] }),
  ]);
  assert.equal(changes.length, 2);
  assert.equal(changes[0].deltaCents, 600);
  assert.equal(changes[0].percent, 5);
});

test('Ausgebliebene Zahlungen werden erkannt', () => {
  const transactions = [
    booking('b1', '2026-01-12'),
    booking('b2', '2026-02-12'),
    booking('b3', '2026-03-12'),
  ];
  const result = missingPayments([contract()], transactions, { asOf: '2026-04-20' });
  assert.equal(result.overdue.length, 1);
  assert.equal(result.overdue[0].date, '2026-04-12');
  assert.equal(result.overdue[0].daysLate, 8);
  assert.equal(result.upcoming.length, 1);
  assert.equal(result.upcoming[0].date, '2026-05-12');
});

test('Ohne Buchung ist der gesamte Rueckblick faellig', () => {
  const result = missingPayments([contract()], [], { asOf: '2026-03-20' });
  assert.equal(result.overdue.length, 3);
  assert.deepEqual(result.overdue.map(entry => entry.date), ['2026-01-12', '2026-02-12', '2026-03-12']);
});

test('Regelmaessige Ausgaben ohne Vertrag werden aufgelistet', () => {
  const transactions = [
    booking('b1', '2026-01-12'),
    booking('b2', '2026-02-12'),
    booking('b3', '2026-03-12'),
  ];
  const open = unassignedRegularExpenses(transactions, { contracts: [] });
  assert.equal(open.length, 1);
  assert.equal(open[0].key, 'netflix');
  const covered = unassignedRegularExpenses(transactions, { contracts: [{ id: 'v', match: { patterns: ['netflix'] } }] });
  assert.equal(covered.length, 0);
});

test('Die Uebersicht baut alle Auswertungen zusammen', () => {
  const data = {
    ledger: {
      recurring: [contract()],
      transactions: [booking('b1', '2026-01-12'), booking('b2', '2026-02-12'), booking('b3', '2026-03-12')],
    },
    annotations: [],
  };
  const overview = contractOverview(data, { asOf: '2026-03-20' });
  assert.equal(overview.contracts.length, 1);
  assert.equal(overview.costs.monthlyCents, 1299);
  assert.equal(overview.suggestions.length, 0, 'das Muster ist durch den Vertrag gedeckt');
  assert.equal(overview.unassigned.length, 0);
  assert.equal(overview.payments.overdue.length, 0);
  assert.equal(overview.insurance.length, 0);
});
