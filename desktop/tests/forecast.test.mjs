import test from 'node:test';
import assert from 'node:assert/strict';
import { expandPlanEvents, forecast, forecastDesktop, estimateFreeToUse } from '../core/forecast.mjs';

const accounts = [{ id: 'cash', balanceCents: 5000 }, { id: 'bank', balanceCents: 10000 }];

test('local Gregorian days, inclusive start, month-end clamp, leap day, weekly and yearly', () => {
  const rules = [
    { id: 'monthly', active: true, interval: 'monthly', anchorDay: 31, startDate: '2024-01-31', type: 'expense', accountId: 'cash', amountCents: 100 },
    { id: 'yearly', active: true, interval: 'yearly', startDate: '2020-02-29', type: 'expense', accountId: 'cash', amountCents: 100 },
  ];
  const events = expandPlanEvents({ asOf: '2024-02-29', days: 32, recurringRules: rules });
  assert.deepEqual(events.map((e) => e.id), ['monthly@2024-02-29', 'yearly@2024-02-29', 'monthly@2024-03-31']);
  assert.equal(expandPlanEvents({ asOf: '2023-02-28', days: 1, recurringRules: rules })[0].date, '2023-02-28');
  assert.throws(() => expandPlanEvents({ asOf: '2023-02-29' }), /invalid local ISO date/);
  const weekly = expandPlanEvents({ asOf: '2024-02-26', days: 7, recurringRules: [
    { id: 'w', interval: 'weekly', anchorDay: 1, startDate: '2024-01-01', type: 'income', accountId: 'bank', amountCents: 1 },
  ] });
  assert.deepEqual(weekly.map((e) => e.date), ['2024-02-26']);
});

test('booked recurring and explicit partials count only the open remainder; moved posting matches original occurrence', () => {
  const rules = [{ id: 'rent', active: true, interval: 'monthly', anchorDay: 31, startDate: '2024-01-01', type: 'expense', accountId: 'bank', amountCents: 3000 }];
  const result = forecast({ asOf: '2024-02-28', days: 3, accounts, recurringRules: rules,
    planEntries: [{ id: 'manual', date: '2024-03-01', occurrenceDate: '2024-02-29', recurringId: 'rent', type: 'expense', accountId: 'bank', amountCents: 3500 }],
    booked: [{ id: 'actual', date: '2024-02-28', occurrenceDate: '2024-02-29', recurringId: 'rent', matchedPlanId: 'manual', type: 'expense', accountId: 'bank', amountCents: 1500 }] });
  assert.deepEqual(result.openEvents.map((e) => [e.id, e.openCents]), [['manual', 2000]]);
  assert.equal(result.rows[0].totalCents, 15000);
  assert.equal(result.ending.totalCents, 13000);
  assert.equal(result.lowestTotal.balanceCents, 13000);
  assert.equal(result.lowestTotal.date, '2024-03-01');
  const ruleOnly = forecast({ asOf: '2024-02-28', days: 2, accounts, recurringRules: rules,
    booked: [{ id: 'moved-actual', date: '2024-02-28', occurrenceDate: '2024-02-29', recurringId: 'rent', type: 'expense', accountId: 'bank', amountCents: 3000 }] });
  assert.equal(ruleOnly.openEvents[0].openCents, 0);
  assert.equal(ruleOnly.ending.totalCents, 15000);
});

test('transfers move both accounts once and keep total zero; negative minimum is visible', () => {
  const result = forecast({ asOf: '2024-01-01', days: 2, accounts: [{ id: 'a', balanceCents: 100 }, { id: 'b', balanceCents: 0 }],
    planEntries: [
      { id: 'transfer', type: 'transfer', date: '2024-01-01', amountCents: 150, fromAccountId: 'a', toAccountId: 'b' },
      { id: 'cost', type: 'expense', date: '2024-01-02', amountCents: 200, accountId: 'b' },
    ] });
  assert.deepEqual(result.rows.map((r) => [r.accounts.a, r.accounts.b, r.totalCents]), [[-50, 150, 100], [-50, -50, -100]]);
  assert.deepEqual(result.lowestByAccount.a, { date: '2024-01-01', balanceCents: -50 });
  assert.deepEqual(result.lowestTotal, { date: '2024-01-02', balanceCents: -100 });
});

test('scenario changes are isolated from the base forecast and input', () => {
  const planEntries = [{ id: 'bill', type: 'expense', date: '2024-01-02', amountCents: 200, accountId: 'cash' }];
  const input = { asOf: '2024-01-01', days: 3, accounts, planEntries };
  const base = forecast(input);
  const variant = forecast({ ...input, scenario: { changes: [{ eventId: 'bill', date: '2024-01-03', amountCents: 900 }] } });
  assert.equal(base.rows[1].totalCents, 14800);
  assert.equal(variant.rows[1].totalCents, 15000);
  assert.equal(variant.ending.totalCents, 14100);
  assert.deepEqual(planEntries, [{ id: 'bill', type: 'expense', date: '2024-01-02', amountCents: 200, accountId: 'cash' }]);
  assert.equal(forecast(input).ending.totalCents, 14800);
});

test('desktop contract links and actual balances; 30/90 day horizons', () => {
  const data = {
    ledger: {
      accounts: [{ id: 'a', startBalanceCents: 1000 }, { id: 'b', startBalanceCents: 2000 }],
      transactions: [{ id: 'paid', date: '2024-01-01', type: 'expense', amountCents: 300, accountId: 'a' }],
      transfers: [{ id: 'moved', date: '2024-01-01', amountCents: 200, fromAccountId: 'a', toAccountId: 'b' }], recurring: [],
    },
    plans: { events: [{ id: 'planned', date: '2024-01-02', type: 'expense', amountCents: 500, accountId: 'a' }], links: [{ id: 'link', eventId: 'planned', transactionId: 'paid' }] },
  };
  const day30 = forecastDesktop(data, { asOf: '2024-01-01', days: 30 });
  const day90 = forecastDesktop(data, { asOf: '2024-01-01', days: 90 });
  assert.equal(day30.rows[0].totalCents, 2700);
  assert.equal(day30.ending.totalCents, 2500);
  assert.equal(day90.rows.length, 90);
  assert.equal(day90.ending.totalCents, 2500);
  assert.equal(day30.openEvents[0].openCents, 200);
  assert.equal(day30.ending.accounts.a + day30.ending.accounts.b, day30.ending.totalCents);
});

test('explicit linked cents leave the booked original in cash and only reduce the plan remainder', () => {
  const data = {
    ledger: { accounts: [{ id: 'a', startBalanceCents: 10000 }],
      transactions: [{ id: 'paid', date: '2024-02-29', type: 'expense', amountCents: 1000, accountId: 'a' }],
      transfers: [], recurring: [] },
    plans: { events: [{ id: 'planned', date: '2024-03-01', type: 'expense', amountCents: 3000, accountId: 'a' }],
      links: [{ id: 'link', eventId: 'planned', transactionId: 'paid', amountCents: 500 }] },
  };
  const before = structuredClone(data);
  const result = forecastDesktop(data, { asOf: '2024-02-29', days: 2 });
  assert.equal(result.rows[0].accounts.a, 9000);
  assert.equal(result.openEvents[0].bookedCents, 500);
  assert.equal(result.openEvents[0].openCents, 2500);
  assert.equal(result.ending.accounts.a, 6500);
  assert.deepEqual(data, before);
  assert.equal(forecastDesktop(data, { asOf: '2024-02-28', days: 3 }).ending.accounts.a, 7000);
});

test('partial transfer moves both accounts once; duplicate target links fail rather than relieve two plans', () => {
  const data = {
    ledger: { accounts: [{ id: 'a', startBalanceCents: 10000 }, { id: 'b', startBalanceCents: 1000 }],
      transactions: [], transfers: [{ id: 'moved', date: '2024-01-01', amountCents: 1000,
        fromAccountId: 'a', toAccountId: 'b' }], recurring: [] },
    plans: { events: [{ id: 'plan-a', date: '2024-01-02', type: 'transfer', amountCents: 3000,
      fromAccountId: 'a', toAccountId: 'b' }],
      links: [{ id: 'link-a', eventId: 'plan-a', transferId: 'moved', amountCents: 500 }] },
  };
  const result = forecastDesktop(data, { asOf: '2024-01-01', days: 2 });
  assert.equal(result.openEvents[0].openCents, 2500);
  assert.equal(result.ending.accounts.a, 6500);
  assert.equal(result.ending.accounts.b, 4500);
  assert.equal(result.ending.totalCents, 11000);
  data.plans.events.push({ id: 'plan-b', date: '2024-01-02', type: 'transfer', amountCents: 2000,
    fromAccountId: 'a', toAccountId: 'b' });
  data.plans.links.push({ id: 'link-b', eventId: 'plan-b', transferId: 'moved', amountCents: 500 });
  assert.throws(() => forecastDesktop(data, { asOf: '2024-01-01', days: 2 }), /actual linked twice/);
});

test('Sunday zero and February 31 clamp use exact local cutoff and moved occurrence', () => {
  const rules = [
    { id: 'sunday', interval: 'weekly', anchorDay: 0, startDate: '2024-02-01', type: 'income', accountId: 'cash', amountCents: 100 },
    { id: 'month-end', interval: 'monthly', anchorDay: 31, startDate: '2024-01-31', type: 'expense', accountId: 'cash', amountCents: 300 },
  ];
  assert.deepEqual(expandPlanEvents({ asOf: '2024-02-25', days: 5, recurringRules: rules })
    .map((e) => [e.id, e.date]), [
      ['sunday@2024-02-25', '2024-02-25'], ['month-end@2024-02-29', '2024-02-29'],
    ]);
  const result = forecast({ asOf: '2024-02-28', days: 2, accounts: [{ id: 'cash', balanceCents: 5000 }],
    planEntries: [{ id: 'shifted', date: '2024-02-29', occurrenceDate: '2024-02-25', recurringId: 'sunday',
      type: 'income', accountId: 'cash', amountCents: 200 }], recurringRules: rules,
    booked: [{ id: 'early', date: '2024-02-28', occurrenceDate: '2024-02-25', recurringId: 'sunday',
      type: 'income', accountId: 'cash', amountCents: 100, matchedAmountCents: 50 }] });
  assert.deepEqual(result.openEvents.map((e) => [e.id, e.openCents]),
    [['month-end@2024-02-29', 300], ['shifted', 150]]);
  assert.equal(result.ending.totalCents, 4850);
});

test('optional free-to-use counts a common purpose once beyond forecast expense', () => {
  const result = forecast({ asOf: '2024-01-01', days: 2, accounts: [{ id: 'a', balanceCents: 10000 }],
    planEntries: [{ id: 'insurance', date: '2024-01-02', type: 'expense', accountId: 'a', amountCents: 6000, purposeId: 'annual-insurance' }] });
  assert.equal(result.ending.totalCents, 4000);
  assert.deepEqual(estimateFreeToUse(result, [{ purposeId: 'annual-insurance', amountCents: 6000 }]),
    { through: '2024-01-02', estimatedCents: 4000, additionalReserveCents: 0, estimate: true });
  assert.equal(estimateFreeToUse(result, [{ purposeId: 'annual-insurance', amountCents: 7000 }]).estimatedCents, 3000);
  const contractGoal = forecast({ asOf: '2024-01-01', days: 1, accounts: [{ id: 'a', balanceCents: 10000 }],
    planEntries: [{ id: 'insurance', date: '2024-01-01', type: 'expense', accountId: 'a', amountCents: 6000, goalId: 'annual-insurance' }] });
  assert.equal(estimateFreeToUse(contractGoal, [{ purposeId: 'annual-insurance', amountCents: 6000 }]).estimatedCents, 4000);
});

test('invalid cent amount and overflow fail instead of rounding', () => {
  assert.throws(() => forecast({ asOf: '2024-01-01', accounts, planEntries: [{ id: 'x', type: 'income', date: '2024-01-01', amountCents: 1.5, accountId: 'cash' }] }), /safe integer/);
  assert.throws(() => forecast({ asOf: '2024-01-01', accounts: [{ id: 'a', balanceCents: Number.MAX_SAFE_INTEGER }], planEntries: [{ id: 'x', type: 'income', date: '2024-01-01', amountCents: 1, accountId: 'a' }] }), /safe integer/);
});

test('Prognose ignoriert Regeln mit status ended', () => {
  const rule = { id: 'r', type: 'expense', amountCents: 100, accountId: 'a', interval: 'daily', startDate: '2024-01-01', status: 'ended' };
  assert.deepEqual(expandPlanEvents({ asOf: '2024-01-01', days: 5, recurringRules: [rule] }), []);
});
