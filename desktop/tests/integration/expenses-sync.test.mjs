import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDesktopData, normalizeDesktopData } from '../../core/model.mjs';
import { parseLegacyBackup } from '../../core/persistence.mjs';
import {
  enrichTransactions,
  filterTransactions,
  groupTransactions,
  summarizeFilteredTransactions,
  upsertTransactionAnnotation,
} from '../../core/expenses.mjs';
import { summarizeAnnotationBreakdowns } from '../../core/analytics.mjs';
import { BUDGET_FILE, LEDGER_FILE, createSyncClient } from '../../core/sync.mjs';

const IDS = Object.freeze({
  giro: 'syn-acc-giro',
  cash: 'syn-acc-cash',
  living: 'syn-cat-living',
  rent: 'syn-cat-rent',
  food: 'syn-cat-food',
  work: 'syn-cat-work',
  income: 'syn-cat-income',
  txRent: 'syn-tx-rent',
  txGroceries: 'syn-tx-groceries',
  txEquipment: 'syn-tx-equipment',
  txUnclassified: 'syn-tx-unclassified',
  txRefundIn: 'syn-tx-refund-in',
  txSalary: 'syn-tx-salary',
  envelope: 'syn-env-food',
  allocation: 'syn-alloc-food',
  planEvent: 'syn-plan-rent',
  planLink: 'syn-link-rent',
  refund: 'syn-refund-groceries',
});

function createSyntheticMobileV2() {
  return {
    meta: { app: 'CashCount', version: 2, exportDate: '2026-04-20T09:00:00.000Z' },
    settings: { defaultAccountId: IDS.giro, currency: 'EUR', locale: 'de-DE' },
    accounts: [
      { id: IDS.giro, name: 'Test Giro', startBalanceCents: 300000, order: 10, archived: false },
      { id: IDS.cash, name: 'Test Bargeld', startBalanceCents: 50000, order: 20, archived: false },
    ],
    categories: [
      { id: IDS.living, name: 'Wohnen', type: 'expense' },
      { id: IDS.rent, name: 'Miete', type: 'expense', parentId: IDS.living },
      { id: IDS.food, name: 'Lebensmittel', type: 'expense' },
      { id: IDS.work, name: 'Arbeitsmittel', type: 'expense' },
      { id: IDS.income, name: 'Einnahmen', type: 'income' },
    ],
    transactions: [
      { id: IDS.txRent, date: '2026-04-01', type: 'expense', amountCents: 85000, accountId: IDS.giro, categoryId: IDS.rent, note: 'Monatsmiete' },
      { id: IDS.txGroceries, date: '2026-04-06', type: 'expense', amountCents: 12000, accountId: IDS.cash, categoryId: IDS.food, note: 'Wocheneinkauf' },
      { id: IDS.txEquipment, date: '2026-04-12', type: 'expense', amountCents: 45000, accountId: IDS.giro, categoryId: IDS.work, note: 'Monitor' },
      { id: IDS.txUnclassified, date: '2026-04-18', type: 'expense', amountCents: 3500, accountId: IDS.cash, categoryId: IDS.food, note: 'Kleinbetrag' },
      { id: IDS.txRefundIn, date: '2026-04-14', type: 'income', amountCents: 4000, accountId: IDS.giro, categoryId: IDS.income, note: 'Teilerstattung Einkauf' },
      { id: IDS.txSalary, date: '2026-04-02', type: 'income', amountCents: 250000, accountId: IDS.giro, categoryId: IDS.income, note: 'Monatsgehalt' },
    ],
    transfers: [],
    recurring: [],
  };
}

function createDesktopBaseSnapshot() {
  const root = parseLegacyBackup(createSyntheticMobileV2());
  root.envelopes = {
    settings: { fundingAccountIds: [IDS.giro, IDS.cash], overdraft: 'reject' },
    buckets: [{ id: IDS.envelope, name: 'Haushalt-Umschlag', categoryIds: [IDS.food], archived: false }],
    allocations: [{ id: IDS.allocation, month: '2026-04', bucketId: IDS.envelope, amountCents: 20000 }],
  };
  root.plans = {
    events: [{
      id: IDS.planEvent,
      date: '2026-04-01',
      amountCents: 85000,
      type: 'expense',
      accountId: IDS.giro,
      categoryId: IDS.rent,
      note: 'Geplante Monatsmiete',
    }],
    links: [{
      id: IDS.planLink,
      eventId: IDS.planEvent,
      transactionId: IDS.txRent,
      amountCents: 85000,
    }],
  };
  root.refunds = [{
    id: IDS.refund,
    expenseTransactionId: IDS.txGroceries,
    refundTransactionId: IDS.txRefundIn,
    amountCents: 4000,
  }];
  return normalizeDesktopData(root);
}

function applySyntheticAnnotations(baseRoot) {
  let state = upsertTransactionAnnotation(baseRoot, IDS.txRent, {
    costType: 'fixed',
    scope: 'private',
    merchant: 'Wohnbau Test GmbH',
    location: 'Musterstadt',
    tags: ['Wohnen', 'Miete'],
    note: 'Dauerauftrag geprüft',
  });
  state = upsertTransactionAnnotation(state, IDS.txGroceries, {
    costType: 'variable',
    scope: 'private',
    merchant: 'BioMarkt Nord',
    location: 'Musterstadt',
    tags: 'Haushalt, Lebensmittel',
    note: 'Mit Kassenbon abgelegt',
  });
  state = upsertTransactionAnnotation(state, IDS.txEquipment, {
    costType: 'one_off',
    scope: 'business',
    merchant: 'Technik Haus',
    location: 'Neustadt',
    tags: ['Arbeit', 'Ausstattung'],
    note: 'Beleg für Steuer',
  });
  state = upsertTransactionAnnotation(state, IDS.txSalary, {
    costType: 'fixed',
    scope: 'private',
    merchant: 'Arbeitgeber Test',
    location: 'Musterstadt',
    tags: ['Gehalt'],
    note: 'Reguläre Gehaltszahlung',
  });
  return state;
}

const makeSha = n => String(n).padStart(40, '0');

function createFakeTransport() {
  const files = new Map();
  let seq = 1;
  return {
    calls: [],
    files,
    setRaw(file, payload) {
      const sha = makeSha(seq++);
      files.set(file, { sha, content: JSON.stringify(payload) });
      return sha;
    },
    async readFile(file) {
      this.calls.push({ op: 'read', file });
      return files.get(file) ?? { missing: true };
    },
    async writeFile(file, content, expectedSha) {
      this.calls.push({ op: 'write', file, expectedSha });
      const current = files.get(file)?.sha ?? null;
      if (current !== expectedSha) {
        throw Object.assign(new Error('CAS conflict'), { code: 'GITHUB_CONFLICT' });
      }
      const next = { sha: makeSha(seq++), content };
      files.set(file, next);
      return { sha: next.sha };
    },
  };
}

test('E2E annotations: enrich, filter (default expenses + income/all), group (gross/refund/net), and analytics breakdown', () => {
  const base = createDesktopBaseSnapshot();
  const baseBefore = JSON.stringify(base);
  const ledgerBefore = JSON.stringify(base.ledger);

  const annotated = applySyntheticAnnotations(base);

  // Input snapshot and mobile ledger remain byte-identical.
  assert.equal(JSON.stringify(base), baseBefore);
  assert.equal(JSON.stringify(annotated.ledger), ledgerBefore);
  assert.equal(annotated.annotations.length, 4);

  const enriched = enrichTransactions(annotated);
  assert.equal(enriched.length, 6);

  const rentRow = enriched.find(tx => tx.id === IDS.txRent);
  assert.equal(rentRow.categoryPath, 'Wohnen / Miete');
  assert.equal(rentRow.accountName, 'Test Giro');
  assert.equal(rentRow.planLinks.length, 1);
  assert.equal(rentRow.planLinks[0].linkedAmountCents, 85000);
  assert.equal(rentRow.annotation.costType, 'fixed');
  assert.equal(rentRow.annotation.scope, 'private');
  assert.equal(rentRow.annotation.merchant, 'Wohnbau Test GmbH');
  assert.equal(rentRow.annotation.location, 'Musterstadt');
  assert.deepEqual(rentRow.annotation.tags, ['Wohnen', 'Miete']);
  assert.equal(rentRow.annotation.note, 'Dauerauftrag geprüft');
  assert.equal(rentRow.isUnclassified, false);

  const groceriesRow = enriched.find(tx => tx.id === IDS.txGroceries);
  assert.deepEqual(groceriesRow.envelope, { id: IDS.envelope, name: 'Haushalt-Umschlag' });
  assert.equal(groceriesRow.refunds.refundedCents, 4000);
  assert.equal(groceriesRow.refunds.netCents, 8000);
  assert.equal(groceriesRow.refunds.links.length, 1);

  const refundIncomeRow = enriched.find(tx => tx.id === IDS.txRefundIn);
  assert.equal(refundIncomeRow.refunds.allocatedAsRefundCents, 4000);
  assert.equal(refundIncomeRow.isUnclassified, true);

  const unclassifiedRow = enriched.find(tx => tx.id === IDS.txUnclassified);
  assert.equal(unclassifiedRow.annotation, null);
  assert.equal(unclassifiedRow.isUnclassified, true);

  // Default filter returns expenses only, sorted by date descending.
  const defaultExpenses = filterTransactions(enriched);
  assert.deepEqual(defaultExpenses.map(tx => tx.id), [
    IDS.txUnclassified,
    IDS.txEquipment,
    IDS.txGroceries,
    IDS.txRent,
  ]);
  assert.ok(defaultExpenses.every(tx => tx.type === 'expense'));

  // Switching to incomes and all transactions.
  const incomesOnly = filterTransactions(enriched, { flow: 'income' });
  assert.deepEqual(incomesOnly.map(tx => tx.id), [IDS.txRefundIn, IDS.txSalary]);
  const allRows = filterTransactions(enriched, { flow: 'all' });
  assert.equal(allRows.length, 6);

  // Targeted dimension filters.
  assert.deepEqual(filterTransactions(enriched, { costType: 'one_off', scope: 'business' }).map(tx => tx.id), [IDS.txEquipment]);
  assert.deepEqual(filterTransactions(enriched, { merchant: 'biomarkt nord' }).map(tx => tx.id), [IDS.txGroceries]);
  assert.deepEqual(filterTransactions(enriched, { location: 'Musterstadt' }).map(tx => tx.id), [IDS.txGroceries, IDS.txRent]);
  assert.deepEqual(filterTransactions(enriched, { tag: 'haushalt' }).map(tx => tx.id), [IDS.txGroceries]);
  assert.deepEqual(filterTransactions(enriched, { envelopeId: IDS.envelope }).map(tx => tx.id), [IDS.txUnclassified, IDS.txGroceries]);
  assert.deepEqual(filterTransactions(enriched, { unclassifiedOnly: true }).map(tx => tx.id), [IDS.txUnclassified]);

  // Grouping by merchant preserves cent-exact gross / refunded / net totals and sorts missing last.
  const byMerchant = groupTransactions(defaultExpenses, 'merchant');
  assert.deepEqual(byMerchant.map(g => g.label), [
    'Wohnbau Test GmbH',
    'Technik Haus',
    'BioMarkt Nord',
    'Ohne Geschäft',
  ]);
  const bioGroup = byMerchant.find(g => g.label === 'BioMarkt Nord');
  assert.equal(bioGroup.grossExpenseCents, 12000);
  assert.equal(bioGroup.refundedCents, 4000);
  assert.equal(bioGroup.netExpenseCents, 8000);

  // Grouping by costType covers Fix, Variabel, Einmalig, and Ohne Kostenart.
  const byCostType = groupTransactions(defaultExpenses, 'costType');
  assert.deepEqual(byCostType.map(g => [g.key, g.grossExpenseCents, g.refundedCents, g.netExpenseCents]), [
    ['fixed', 85000, 0, 85000],
    ['one_off', 45000, 0, 45000],
    ['variable', 12000, 4000, 8000],
    ['none', 3500, 0, 3500],
  ]);

  // Overall summary across all flows.
  const allSummary = summarizeFilteredTransactions(allRows);
  assert.equal(allSummary.grossExpenseCents, 145500);
  assert.equal(allSummary.refundedCents, 4000);
  assert.equal(allSummary.netExpenseCents, 141500);
  assert.equal(allSummary.incomeCents, 254000);
  assert.equal(allSummary.unclassifiedCount, 2);

  // Analytics breakdowns aggregate expenses only (excluding annotated income).
  const breakdown = summarizeAnnotationBreakdowns(annotated, { month: '2026-04' });
  assert.equal(breakdown.month, '2026-04');
  assert.equal(breakdown.totalExpenseCount, 4);
  assert.equal(breakdown.totalExpenseCents, 145500);
  assert.equal(breakdown.classifiedCount, 3);
  assert.equal(breakdown.unclassifiedCount, 1);
  assert.equal(breakdown.unclassifiedCents, 3500);
  assert.deepEqual(breakdown.topMerchants.map(m => [m.label, m.amountCents]), [
    ['Wohnbau Test GmbH', 85000],
    ['Technik Haus', 45000],
    ['BioMarkt Nord', 12000],
  ]);
  assert.deepEqual(breakdown.topLocations.map(l => [l.label, l.count, l.amountCents]), [
    ['Musterstadt', 2, 97000],
    ['Neustadt', 1, 45000],
  ]);
  assert.deepEqual(breakdown.byCostType.map(c => [c.key, c.amountCents]), [
    ['fixed', 85000],
    ['variable', 12000],
    ['one_off', 45000],
    ['none', 3500],
  ]);
  assert.deepEqual(breakdown.byScope.map(s => [s.key, s.amountCents]), [
    ['private', 97000],
    ['business', 45000],
    ['none', 3500],
  ]);
  assert.ok(breakdown.topTags.some(t => t.label === 'Wohnen' && t.amountCents === 85000));
  assert.ok(breakdown.topTags.some(t => t.label === 'Arbeit' && t.amountCents === 45000));
  assert.ok(!breakdown.topTags.some(t => t.label === 'Gehalt'));
});

test('E2E sync push writes annotations only to cashcount-budget-desktop.json without rewriting cashcount-data.json, and pull on empty client restores identically', async () => {
  const transport = createFakeTransport();
  const clientA = createSyncClient(transport);

  // Establish synced baseline (ledger + budget without annotations).
  const baseline = createDesktopBaseSnapshot();
  const initialInspect = await clientA.inspect(baseline);
  assert.equal(initialInspect.status, 'ready');
  const initialPush = await clientA.push(baseline, initialInspect.checkpoint, { confirmed: true });
  assert.equal(initialPush.status, 'synced');

  const ledgerSnapshotBefore = structuredClone(transport.files.get(LEDGER_FILE));
  const budgetRevisionBefore = JSON.parse(transport.files.get(BUDGET_FILE).content).revision;
  assert.equal(budgetRevisionBefore, 1);

  // Add annotations ONLY (ledger untouched).
  const annotated = applySyntheticAnnotations(baseline);
  assert.deepEqual(annotated.ledger, baseline.ledger);

  // Reset call log and push annotation-only update.
  transport.calls.length = 0;
  const beforePushInspect = await clientA.inspect(annotated, initialPush.checkpoint);
  assert.equal(beforePushInspect.status, 'ready');
  assert.equal(beforePushInspect.localChanged, true);
  assert.equal(beforePushInspect.remoteChanged, false);

  const pushed = await clientA.push(annotated, beforePushInspect.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');

  // Verify ONLY cashcount-budget-desktop.json was written; cashcount-data.json was NOT written or altered.
  const writeCalls = transport.calls.filter(c => c.op === 'write');
  assert.deepEqual(writeCalls.map(c => c.file), [BUDGET_FILE]);
  assert.deepEqual(transport.files.get(LEDGER_FILE), ledgerSnapshotBefore);
  assert.equal(JSON.parse(transport.files.get(LEDGER_FILE).content).annotations, undefined);

  const remoteBudget = JSON.parse(transport.files.get(BUDGET_FILE).content);
  assert.equal(remoteBudget.revision, budgetRevisionBefore + 1);
  assert.equal(remoteBudget.ledgerSha, ledgerSnapshotBefore.sha);
  assert.deepEqual(remoteBudget.annotations, annotated.annotations);

  // Pull on a second completely empty client restores every annotation and section identically.
  const clientB = createSyncClient(transport);
  const emptyLocal = createEmptyDesktopData();
  const pulled = await clientB.pull(emptyLocal);
  assert.equal(pulled.status, 'pulled');
  assert.deepEqual(pulled.data.annotations, annotated.annotations);
  assert.equal(JSON.stringify(pulled.data), JSON.stringify(annotated));
  assert.deepEqual(pulled.data.ledger, baseline.ledger);
});

test('E2E sync backward compatibility: pulling legacy remote budget file without annotations yields annotations: []', async () => {
  const transport = createFakeTransport();
  const mobile = createSyntheticMobileV2();
  const base = createDesktopBaseSnapshot();

  const ledgerSha = transport.setRaw(LEDGER_FILE, mobile);
  const legacyBudgetFile = {
    app: 'CashCountBudgetDesktop',
    version: 1,
    revision: 3,
    ledgerSha,
    budgetDesktopVersion: 1,
    budget: base.budget,
    plans: base.plans,
    goals: base.goals,
    envelopes: base.envelopes,
    refunds: base.refunds,
    // Deliberately no `annotations` field (pre-F12 remote file).
  };
  assert.equal('annotations' in legacyBudgetFile, false);
  transport.setRaw(BUDGET_FILE, legacyBudgetFile);

  const client = createSyncClient(transport);
  const inspected = await client.inspect(createEmptyDesktopData());
  assert.equal(inspected.status, 'ready');
  assert.deepEqual(inspected.remote.annotations, []);

  const pulled = await client.pull(createEmptyDesktopData());
  assert.equal(pulled.status, 'pulled');
  assert.deepEqual(pulled.data.annotations, []);
  assert.deepEqual(pulled.data.refunds, base.refunds);
  assert.deepEqual(pulled.data.plans, base.plans);
  assert.deepEqual(pulled.data.envelopes, base.envelopes);
  assert.deepEqual(pulled.data.ledger, base.ledger);
});
