import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateBudgetMonth } from '../../core/budgets.mjs';
import { refundAdjustments, linkedNetExpenses, unlinkedIncomeCents } from '../../core/refunds.mjs';
import { fundingBalance, summarizeEnvelopes, allocateToEnvelope } from '../../core/envelopes.mjs';
import { forecast, estimateFreeToUse } from '../../core/forecast.mjs';
import { annualCostSchedule, summarizeGoal } from '../../core/goals.mjs';
import { IDS, copyBaseline, desktopSnapshot, expected } from './fixtures.mjs';

const marchPlan = () => ({ month: '2026-03', limitCents: expected.marchLimitCents,
  categoryLimits: [{ categoryId: IDS.food, limitCents: 30000 },
    { categoryId: IDS.mobility, limitCents: 20000 }] });

test('Soll/Ist über alle Konten: Transfer und Einnahme zählen nicht als Ausgabe', () => {
  const ledger = copyBaseline();
  const before = structuredClone(ledger);
  const result = calculateBudgetMonth({ month: '2026-03', plan: marchPlan(), transactions: ledger.transactions });
  assert.equal(result.grossActualCents, expected.marchExpensesCents);
  assert.equal(result.restCents, expected.marchRestCents);
  assert.equal(result.categories[IDS.food].restCents, expected.foodRestCents);
  assert.equal(result.categories[IDS.mobility].restCents, expected.mobilityRestCents);
  assert.equal(result.categories[IDS.other].limitCents, null);
  assert.equal(result.categories[IDS.other].actualCents, 10000);
  assert.deepEqual(ledger, before);

  const withTransferLikeInput = calculateBudgetMonth({ month: '2026-03', plan: marchPlan(),
    transactions: ledger.transactions, transfers: ledger.transfers });
  assert.equal(withTransferLikeInput.grossActualCents, result.grossActualCents);
  assert.equal(fundingBalance({ ...ledger, selectedAccountIds: ledger.accounts.map(a => a.id), asOfDate: '2026-03-31' }),
    expected.marchTotalBalanceCents);
});

test('Nur explizite Erstattung mindert getrennt beschriftetes Netto im Erstattungsmonat', () => {
  const ledger = copyBaseline();
  const refundTx = { id: '00000000-0000-4000-8000-000000000306', date: '2026-04-04',
    type: 'income', amountCents: 7000, accountId: IDS.cash, categoryId: IDS.salary };
  ledger.transactions.push(refundTx);
  const links = [{ id: IDS.refund, expenseTransactionId: IDS.foodExpense,
    refundTransactionId: refundTx.id, amountCents: 4000 }];
  const before = structuredClone(ledger);
  const april = refundAdjustments({ transactions: ledger.transactions, refundLinks: links, month: '2026-04' });
  assert.equal(april.totalCents, 4000);
  assert.equal(april.byCategoryCents[IDS.food], 4000);
  assert.equal(unlinkedIncomeCents({ transactions: ledger.transactions, refundLinks: links,
    incomeTransactionId: refundTx.id }), 3000);
  assert.equal(linkedNetExpenses({ transactions: ledger.transactions, refundLinks: links,
    month: '2026-04' }).netCents, 60000);
  assert.equal(linkedNetExpenses({ transactions: ledger.transactions, refundLinks: links,
    month: '2026-04', includeLinkedRefunds: true }).netCents, 56000);
  assert.equal(calculateBudgetMonth({ month: '2026-03', plan: marchPlan(),
    transactions: ledger.transactions }).grossActualCents, 59000);
  assert.equal(calculateBudgetMonth({ month: '2026-04', transactions: ledger.transactions,
    refundLinks: links, includeLinkedRefunds: true }).actualCents, 56000);
  assert.throws(() => refundAdjustments({ transactions: ledger.transactions, month: '2026-04',
    refundLinks: [{ ...links[0], amountCents: 7001 }] }));
  assert.deepEqual(ledger, before);
});

test('Zweck hat eine Monatsrate, einen Termin und genau eine tatsächliche Zahlung', () => {
  const ledger = copyBaseline();
  const installments = annualCostSchedule(60000, '2026-01');
  assert.equal(installments.length, 12);
  assert.equal(installments.reduce((sum, item) => sum + item.plannedCents, 0), 60000);
  const goal = { id: IDS.goal, purposeId: IDS.goal, targetCents: 60000, targetDate: '2026-04-15' };
  const planEvent = { id: IDS.plan, date: '2026-04-15', type: 'expense', amountCents: 60000,
    accountId: IDS.bank, purposeId: IDS.goal };
  const paid = { ...ledger.transactions.find(tx => tx.id === IDS.insurancePayment), purposeId: IDS.goal };
  const before = structuredClone(ledger);
  const summary = summarizeGoal({ goal, asOfMonth: '2026-04', plannedEvents: [planEvent],
    transactions: [paid], assignments: [{ id: 'monthly-share', goalId: IDS.goal,
      month: '2026-03', assignedCents: 5000 }] });
  assert.equal(summary.paidCents, 60000);
  assert.equal(summary.openCents, 0);
  assert.equal(summary.toPlanCents, 0);
  assert.equal(summary.linkedPlannedEventCount, 1);
  assert.equal(summary.freeUseDeductionCents, 0);
  assert.deepEqual(ledger, before);
});

test('30/90 Tage starten beim Ist; Abgleich, Transfer und Szenario zählen jeweils einmal', () => {
  const ledger = copyBaseline();
  const accounts = ledger.accounts.map(a => ({ id: a.id, balanceCents: expected.marchBalancesCents[a.id] }));
  const insurance = { id: IDS.plan, date: '2026-04-15', type: 'expense', amountCents: 60000,
    accountId: IDS.bank, purposeId: IDS.goal };
  const transfer = { id: 'plan-transfer', date: '2026-04-20', type: 'transfer', amountCents: 10000,
    fromAccountId: IDS.bank, toAccountId: IDS.cash };
  const input = { asOf: '2026-03-31', days: 90, accounts, planEntries: [insurance, transfer] };
  const before = structuredClone(input);
  const base = forecast(input);
  assert.equal(base.rows[0].totalCents, expected.marchTotalBalanceCents);
  assert.equal(base.ending.totalCents, 266000);
  assert.equal(base.rows.find(row => row.date === '2026-04-20').totalCents, 266000);
  assert.equal(estimateFreeToUse(base, [{ purposeId: IDS.goal, amountCents: 60000 }]).additionalReserveCents, 0);

  const changed = forecast({ ...input, scenario: { changes: [{ eventId: IDS.plan, amountCents: 50000 }] } });
  assert.equal(changed.ending.totalCents, 276000);
  assert.deepEqual(input, before);

  const booked = [{ ...ledger.transactions.find(tx => tx.id === IDS.insurancePayment), matchedPlanId: IDS.plan }];
  const afterPayment = forecast({ ...input, asOf: '2026-04-15', days: 30,
    accounts: accounts.map(a => ({ ...a, balanceCents: a.id === IDS.bank ? a.balanceCents - 60000 : a.balanceCents })),
    booked });
  assert.equal(afterPayment.ending.totalCents, 266000);
  assert.equal(afterPayment.openEvents.find(event => event.id === IDS.plan).openCents, 0);
});

test('Gedeckte Umschläge verwenden Istbestand; eine Zuweisung über Deckung scheitert', () => {
  const input = desktopSnapshot();
  input.envelopes.settings = { fundingAccountIds: input.ledger.accounts.map(a => a.id), overdraft: 'reject' };
  input.envelopes.buckets.push({ id: IDS.envelope, name: 'Test Lebensmittel', categoryIds: [IDS.food] });
  const original = structuredClone(input);
  const assigned = allocateToEnvelope(input, { id: 'allocation-1', month: '2026-03',
    bucketId: IDS.envelope, amountCents: 30000 }, { asOfDate: '2026-03-31' });
  const result = summarizeEnvelopes(assigned, { asOfDate: '2026-03-31' });
  assert.equal(result.balanceCents, expected.marchTotalBalanceCents);
  assert.equal(result.envelopes[0].spentCents, 26000);
  assert.equal(result.envelopes[0].remainingCents, 4000);
  assert.equal(result.controlCents, result.balanceCents);
  assert.throws(() => allocateToEnvelope(input, { id: 'too-much', month: '2026-03',
    bucketId: IDS.envelope, amountCents: expected.marchTotalBalanceCents + 26001 },
  { asOfDate: '2026-03-31' }));
  assert.deepEqual(input, original);
});
