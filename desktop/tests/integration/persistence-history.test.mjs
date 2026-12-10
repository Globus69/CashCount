import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDesktopData, ModelValidationError, isCalendarDay } from '../../core/model.mjs';
import { calculateBudgetHistory, copyBudgetTemplate } from '../../core/budgets.mjs';
import { createMemoryStorageAdapter, createDesktopRepository, parseDesktopBackup,
  parseLegacyBackup, prepareSyncEnvelope } from '../../core/persistence.mjs';
import { summarizeEnvelopes } from '../../core/envelopes.mjs';
import { forecastDesktop } from '../../core/forecast.mjs';
import { summarizeGoal } from '../../core/goals.mjs';
import { IDS, desktopSnapshot, copyBaseline } from './fixtures.mjs';

const fullSnapshot = () => {
  const data = desktopSnapshot();
  data.budget.templates.push({ id: 'template-march', name: 'Test Vorlage', limitCents: 100000,
    categoryLimits: [{ categoryId: IDS.food, limitCents: 30000 }] });
  data.budget.months.push({ month: '2026-03', limitCents: 100000,
    categoryLimits: [{ categoryId: IDS.food, limitCents: 30000 }], templateId: 'template-march' });
  data.budget.carryovers.push({ month: '2026-04', mode: 'signed' });
  data.goals.push({ id: IDS.goal, name: 'Test Jahresversicherung', targetCents: 60000,
    monthlyContributionCents: 5000, dueDate: '2026-04-15', categoryId: IDS.insurance });
  data.plans.events.push({ id: IDS.plan, date: '2026-04-15', type: 'expense', amountCents: 60000,
    accountId: IDS.bank, categoryId: IDS.insurance, goalId: IDS.goal });
  data.plans.links.push({ id: 'plan-payment-link', eventId: IDS.plan, transactionId: IDS.insurancePayment });
  data.envelopes.settings = { fundingAccountIds: [IDS.cash, IDS.bank], overdraft: 'reject' };
  data.envelopes.buckets.push({ id: IDS.envelope, name: 'Test Lebensmittel', categoryIds: [IDS.food] });
  data.envelopes.allocations.push({ id: 'allocation-march', month: '2026-03',
    bucketId: IDS.envelope, amountCents: 30000 });
  data.refunds.push({ id: IDS.refund, expenseTransactionId: IDS.foodExpense,
    refundTransactionId: IDS.income, amountCents: 4000 });
  return data;
};

test('Gesamtes Budget mit Ledger, Plänen, Zielen, Umschlägen und Erstattungen bleibt im Backup erhalten', async () => {
  const input = fullSnapshot();
  const before = structuredClone(input);
  const repository = createDesktopRepository(createMemoryStorageAdapter());
  await repository.replaceData(input, 0);
  const backup = await repository.exportDesktopBackup();
  assert.deepEqual(parseDesktopBackup(JSON.stringify(backup)), normalizeDesktopData(input));
  assert.deepEqual(await repository.readData(), normalizeDesktopData(input));
  assert.deepEqual((await repository.readData()).ledger, before.ledger);
  assert.deepEqual(input, before);

  const target = createDesktopRepository(createMemoryStorageAdapter());
  await target.importDesktopBackup(JSON.stringify(backup), 0);
  assert.deepEqual(await target.readData(), normalizeDesktopData(input));
  assert.equal(await target.readRevision(), 1);
  const stable = await target.readData();
  const bad = structuredClone(backup);
  bad.data.plans.links[0].transactionId = 'missing-transaction';
  await assert.rejects(() => target.importDesktopBackup(JSON.stringify(bad), 1), ModelValidationError);
  assert.deepEqual(await target.readData(), stable);
  assert.equal(await target.readRevision(), 1);

  const sync = prepareSyncEnvelope(stable);
  assert.deepEqual(sync.data, stable);
  assert.equal(sync.revision, 1);
  assert.throws(() => prepareSyncEnvelope(stable, sync, 0), /Revisionskonflikt/);
});

test('Altes Backup importiert nur den synthetischen Ledger und verlangt gültige Referenzen', () => {
  const ledger = copyBaseline();
  const legacy = { meta: { app: 'CashCount', version: 2 }, ...ledger };
  const imported = parseLegacyBackup(JSON.stringify(legacy));
  assert.deepEqual(imported.ledger, ledger);
  assert.deepEqual(imported.budget, { months: [], templates: [], carryovers: [], areas: [], allocations: [] });
  legacy.transactions[0].accountId = 'unbekannt';
  assert.throws(() => parseLegacyBackup(legacy), ModelValidationError);
});

test('Vertrags-Snapshot speist Umschläge und Prognose direkt ohne zweiten Ledger', () => {
  const data = normalizeDesktopData(fullSnapshot());
  const before = structuredClone(data);
  const envelopes = summarizeEnvelopes(data, { asOfDate: '2026-03-31' });
  assert.equal(envelopes.envelopes[0].spentCents, 22000);
  assert.equal(envelopes.envelopes[0].remainingCents, 8000);
  assert.equal(envelopes.controlCents, envelopes.balanceCents);
  const beforePayment = forecastDesktop(data, { asOf: '2026-03-31', days: 90 });
  assert.equal(beforePayment.ending.totalCents, 266000);
  const afterPayment = forecastDesktop(data, { asOf: '2026-04-15', days: 30 });
  assert.equal(afterPayment.ending.totalCents, 266000);
  assert.equal(afterPayment.openEvents.find(event => event.id === IDS.plan).openCents, 0);
  assert.deepEqual(data, before);
});

test('Vertrags-Ziel verknüpft Fälligkeit und gebuchte Zahlung zu einem Zweck', () => {
  const data = normalizeDesktopData(fullSnapshot());
  const result = summarizeGoal({ goal: data.goals[0], asOfMonth: '2026-04',
    transactions: data.ledger.transactions, plannedEvents: data.plans.events,
    links: data.plans.links });
  assert.equal(result.paidCents, 60000);
  assert.equal(result.openCents, 0);
  assert.equal(result.linkedPlannedEventCount, 1);
});

test('Monatsgrenzen, bewusste Vorlage und Übertrag werden nach Rückdatierung neu berechnet', () => {
  assert.equal(isCalendarDay('2028-02-29'), true);
  assert.equal(isCalendarDay('2026-02-29'), false);
  const ledger = copyBaseline();
  const template = { id: 'limit-template', name: 'Test', limitCents: 50000,
    categoryLimits: [{ categoryId: IDS.insurance, limitCents: 50000 }] };
  const april = copyBudgetTemplate(template, '2026-04');
  assert.equal(april.month, '2026-04');
  const months = [{ month: '2026-03', limitCents: 100000, categoryLimits: [] }, april];
  const carryovers = [{ month: '2026-04', mode: 'signed' }];
  const original = structuredClone(ledger);
  const first = calculateBudgetHistory({ months, carryovers, transactions: ledger.transactions });
  assert.equal(first[0].restCents, 41000);
  assert.equal(first[1].carryInCents, 41000);
  assert.equal(first[1].restCents, 31000);
  assert.deepEqual(ledger, original);

  const backdated = structuredClone(ledger.transactions);
  backdated.find(tx => tx.id === IDS.insurancePayment).date = '2026-03-31';
  const updated = calculateBudgetHistory({ months, carryovers, transactions: backdated });
  assert.equal(updated[0].grossActualCents, 119000);
  assert.equal(updated[0].restCents, -19000);
  assert.equal(updated[1].carryInCents, -19000);
  assert.equal(updated[1].grossActualCents, 0);
  assert.equal(updated[1].restCents, 31000);
  assert.deepEqual(ledger, original);
});
