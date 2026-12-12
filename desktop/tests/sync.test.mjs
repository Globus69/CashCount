import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyncClient, budgetPart, fingerprint, LEDGER_FILE, BUDGET_FILE } from '../core/sync.mjs';
import { desktopSnapshot, IDS } from './integration/fixtures.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { summarizeFunding } from '../core/funding.mjs';

const sha = n => String(n).padStart(40, '0');
function fake() {
  const files = new Map();
  let sequence = 1;
  let failNext;
  let raceAfterWrite;
  const transport = {
    calls: [],
    files,
    failWrite(file, code = 'GITHUB_NETWORK') { failNext = { file, code }; },
    raceAfter(file, apply) { raceAfterWrite = { file, apply }; },
    async readFile(file) { this.calls.push(['read', file]); return files.get(file) ?? null; },
    async writeFile(file, content, expectedSha) {
      this.calls.push(['write', file, expectedSha]);
      if (failNext?.file === file) { const code = failNext.code; failNext = null; throw Object.assign(new Error('synthetic'), { code }); }
      if ((files.get(file)?.sha ?? null) !== expectedSha) throw Object.assign(new Error('conflict'), { code: 'GITHUB_CONFLICT' });
      const result = { sha: sha(sequence++), content };
      files.set(file, result);
      if (raceAfterWrite?.file === file) { const race = raceAfterWrite; raceAfterWrite = null; race.apply(files, () => sha(sequence++)); }
      return { sha: result.sha };
    },
    mobileWrite(content) { files.set(LEDGER_FILE, { sha: sha(sequence++), content: JSON.stringify(content) }); },
  };
  return transport;
}
const mobile = ledger => ({ meta: { app: 'CashCount', version: 2, exportDate: 'synthetic' }, ...structuredClone(ledger) });
const withBudget = () => { const root = desktopSnapshot(); root.budget.months.push({ month: '2026-03', limitCents: 100000, categoryLimits: [] }); return root; };

function fundedGoalSnapshot() {
  const root = desktopSnapshot();
  const purposeId = 'synthetic-insurance-purpose';
  root.ledger.recurring.push({ id: 'synthetic-insurance-rule', type: 'expense', amountCents: 60000,
    accountId: IDS.bank, categoryId: IDS.insurance, interval: 'yearly', startDate: '2026-04-15', anchorDay: 15 });
  root.budget.templates.push({ id: 'synthetic-template', name: 'Jahresplan', limitCents: 100000,
    categoryLimits: [{ categoryId: IDS.insurance, limitCents: 60000, purposeId }] });
  root.budget.months.push({ month: '2026-03', limitCents: 100000, templateId: 'synthetic-template',
    categoryLimits: [{ categoryId: IDS.insurance, limitCents: 60000, purposeId }] });
  root.budget.carryovers.push({ month: '2026-04', mode: 'positive' });
  root.goals.push({ id: IDS.goal, name: 'Jahresversicherung', targetCents: 60000,
    monthlyContributionCents: 5000, purposeId, startMonth: '2026-03', dueDate: '2026-04-15',
    categoryId: IDS.insurance, archived: false,
    assignments: [{ id: 'synthetic-assignment', month: '2026-03', assignedCents: 5000 }] });
  root.plans.events.push({ id: IDS.plan, date: '2026-04-15', amountCents: 60000, type: 'expense',
    accountId: IDS.bank, categoryId: IDS.insurance, goalId: IDS.goal, purposeId,
    recurringId: 'synthetic-insurance-rule', occurrenceDate: '2026-04-15', note: 'Synthetische Fälligkeit' });
  root.plans.links.push({ id: 'synthetic-link', eventId: IDS.plan, transactionId: IDS.insurancePayment,
    amountCents: 20000, occurrenceDate: '2026-04-15' });
  root.envelopes = { settings: { fundingAccountIds: [IDS.bank], overdraft: 'reject' },
    buckets: [{ id: IDS.envelope, name: 'Versicherung', categoryIds: [IDS.insurance], goalId: IDS.goal, archived: false }],
    allocations: [{ id: 'synthetic-allocation', month: '2026-03', bucketId: IDS.envelope, amountCents: 60000 }] };
  root.refunds.push({ id: IDS.refund, expenseTransactionId: IDS.foodExpense,
    refundTransactionId: IDS.income, amountCents: 1000 });
  return normalizeDesktopData(root);
}

test('funded goal and every current optional budget field survive push, inspect and pull byte for byte', async () => {
  const t = fake(), c = createSyncClient(t), local = fundedGoalSnapshot();
  assert.equal(summarizeFunding(local, { asOfDate: '2026-03-31' }).coveredByGoalId[IDS.goal], 60000);
  const before = JSON.stringify(local);
  const point = (await c.inspect(local)).checkpoint;
  const pushed = await c.push(local, point, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  assert.equal(JSON.stringify(local), before);
  assert.equal(JSON.parse(t.files.get(LEDGER_FILE).content).budget, undefined);
  assert.equal(JSON.parse(t.files.get(BUDGET_FILE).content).envelopes.buckets[0].goalId, IDS.goal);
  const fresh = createSyncClient(t);
  const inspected = await fresh.inspect(local, pushed.checkpoint);
  assert.equal(inspected.status, 'ready');
  assert.equal(JSON.stringify(inspected.remote), before);
  const pulled = await fresh.pull(local, pushed.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.equal(JSON.stringify(pulled.data), before);
  assert.deepEqual(pulled.data.ledger, local.ledger);
});

test('partial budget retry preserves a linked goal bucket and the full canonical snapshot', async () => {
  const t = fake(), c = createSyncClient(t), local = fundedGoalSnapshot();
  let point = (await c.inspect(local)).checkpoint;
  point = (await c.push(local, point, { confirmed: true })).checkpoint;
  const edited = structuredClone(local);
  edited.ledger.transactions[0].amountCents += 1;
  edited.goals[0].assignments[0].assignedCents += 1;
  const expected = JSON.stringify(normalizeDesktopData(edited));
  t.failWrite(BUDGET_FILE);
  const partial = await c.push(edited, point, { confirmed: true });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.checkpoint.pendingBudget, true);
  const fresh = createSyncClient(t);
  assert.equal((await fresh.inspect(edited, partial.checkpoint)).status, 'ready');
  const retried = await fresh.push(edited, partial.checkpoint, { confirmed: true });
  assert.equal(retried.status, 'synced');
  assert.equal(JSON.parse(t.files.get(BUDGET_FILE).content).envelopes.buckets[0].goalId, IDS.goal);
  assert.equal(t.calls.filter(x => x[0] === 'write' && x[1] === LEDGER_FILE).length, 2);
  const pulled = await createSyncClient(t).pull(edited, retried.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.equal(JSON.stringify(pulled.data), expected);
});

test('remote goal bucket validation rejects bad IDs and unknown fields without writing', async () => {
  const t = fake(), c = createSyncClient(t), local = fundedGoalSnapshot();
  let point = (await c.inspect(local)).checkpoint;
  point = (await c.push(local, point, { confirmed: true })).checkpoint;
  const original = JSON.parse(t.files.get(BUDGET_FILE).content);
  for (const change of [
    budget => { budget.envelopes.buckets[0].goalId = '  '; },
    budget => { budget.envelopes.buckets[0].goalId = 'missing-goal'; },
    budget => { budget.envelopes.buckets[0].unexpected = true; },
  ]) {
    const invalid = structuredClone(original);
    change(invalid);
    t.files.set(BUDGET_FILE, { sha: sha(900), content: JSON.stringify(invalid) });
    assert.equal((await c.inspect(local, point)).status, 'invalid');
  }
  assert.equal(t.calls.filter(x => x[0] === 'write').length, 2);
});

test('new remote requires inspect and explicit push; two files with checkpoint', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  await assert.rejects(() => c.push(local, null, { confirmed: true }), { code: 'SYNC_CHECKPOINT' });
  const inspected = await c.inspect(local);
  assert.equal(inspected.status, 'ready');
  await assert.rejects(() => c.push(local, inspected.checkpoint), { code: 'SYNC_CONFIRMATION_REQUIRED' });
  const pushed = await c.push(local, inspected.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  assert.equal(JSON.parse(t.files.get(LEDGER_FILE).content).meta.version, 2);
  assert.equal(JSON.parse(t.files.get(LEDGER_FILE).content).budget, undefined);
  assert.equal(JSON.parse(t.files.get(BUDGET_FILE).content).ledgerSha, t.files.get(LEDGER_FILE).sha);
  assert.deepEqual(t.calls.filter(x => x[0] === 'write').map(x => x[2]), [null, null]);
  assert.equal((await c.inspect(local, pushed.checkpoint)).status, 'ready');
});

test('empty ledger never publishes on first inspect', async () => {
  const t = fake(), c = createSyncClient(t), local = createEmptyDesktopData();
  const inspected = await c.inspect(local);
  const result = await c.push(local, inspected.checkpoint, { confirmed: true });
  assert.equal(result.status, 'invalid');
  assert.equal(t.calls.filter(x => x[0] === 'write').length, 0);
});

test('empty local ledger cannot erase existing remote even with explicit useLocal', async () => {
  const t = fake(), c = createSyncClient(t), existing = withBudget();
  let point = (await c.inspect(existing)).checkpoint;
  point = (await c.push(existing, point, { confirmed: true })).checkpoint;
  const before = structuredClone([...t.files]);
  const inspected = await c.inspect(createEmptyDesktopData());
  const result = await c.push(createEmptyDesktopData(), inspected.checkpoint, { confirmed: true, resolution: 'useLocal' });
  assert.equal(result.status, 'invalid');
  assert.equal(result.error.code, 'SYNC_EMPTY_LEDGER');
  assert.deepEqual([...t.files], before);
});

test('changed ledger IDs permit only matching pending budget retry after restart', async () => {
  const t = fake(), first = createSyncClient(t), base = withBudget();
  let point = (await first.inspect(base)).checkpoint;
  point = (await first.push(base, point, { confirmed: true })).checkpoint;
  const edited = structuredClone(base);
  edited.ledger.categories[0].id = 'replacement-category';
  for (const tx of edited.ledger.transactions) if (tx.categoryId === base.ledger.categories[0].id) tx.categoryId = 'replacement-category';
  for (const rule of edited.ledger.recurring) if (rule.categoryId === base.ledger.categories[0].id) rule.categoryId = 'replacement-category';
  // Old budget refers to the removed category; the new local budget is valid.
  for (const month of edited.budget.months) for (const limit of month.categoryLimits) if (limit.categoryId === base.ledger.categories[0].id) limit.categoryId = 'replacement-category';
  for (const template of edited.budget.templates) for (const limit of template.categoryLimits) if (limit.categoryId === base.ledger.categories[0].id) limit.categoryId = 'replacement-category';
  for (const goal of edited.goals) if (goal.categoryId === base.ledger.categories[0].id) goal.categoryId = 'replacement-category';
  for (const event of edited.plans.events) if (event.categoryId === base.ledger.categories[0].id) event.categoryId = 'replacement-category';
  for (const bucket of edited.envelopes.buckets) bucket.categoryIds = bucket.categoryIds.map(id => id === base.ledger.categories[0].id ? 'replacement-category' : id);
  t.failWrite(BUDGET_FILE);
  const partial = await first.push(edited, point, { confirmed: true });
  assert.equal(partial.status, 'partial');
  const restarted = createSyncClient(t);
  const persistedCheckpoint = structuredClone(partial.checkpoint);
  assert.equal((await restarted.inspect(edited, persistedCheckpoint)).status, 'ready');
  const retry = await restarted.push(edited, persistedCheckpoint, { confirmed: true });
  assert.equal(retry.status, 'synced');
  assert.equal(t.calls.filter(x => x[0] === 'write' && x[1] === LEDGER_FILE).length, 2);
  assert.equal(JSON.parse(t.files.get(BUDGET_FILE).content).ledgerSha, t.files.get(LEDGER_FILE).sha);
});

test('partial retry tolerates old goals, plans, envelopes and refunds until the candidate is valid', async () => {
  const t = fake(), c = createSyncClient(t), base = withBudget();
  base.budget.months[0].categoryLimits = [{ categoryId: IDS.food, limitCents: 30000 }];
  base.goals = [{ id: 'goal', name: 'Testziel', targetCents: 30000, monthlyContributionCents: 1000, categoryId: IDS.food }];
  base.plans.events = [{ id: 'event', date: '2026-03-05', amountCents: 26000, type: 'expense', accountId: IDS.cash, categoryId: IDS.food, goalId: 'goal' }];
  base.plans.links = [{ id: 'link', eventId: 'event', transactionId: IDS.foodExpense }];
  base.envelopes = { settings: { fundingAccountIds: [IDS.bank], overdraft: 'reject' },
    buckets: [{ id: 'bucket', name: 'Testumschlag', categoryIds: [IDS.food] }], allocations: [] };
  base.refunds = [{ id: 'refund', expenseTransactionId: IDS.foodExpense, refundTransactionId: IDS.income, amountCents: 100 }];
  let point = (await c.inspect(base)).checkpoint;
  point = (await c.push(base, point, { confirmed: true })).checkpoint;
  const edited = structuredClone(base);
  const newCategory = 'new-category', newExpense = 'new-expense';
  edited.ledger.categories.find(x => x.id === IDS.food).id = newCategory;
  const expense = edited.ledger.transactions.find(x => x.id === IDS.foodExpense);
  expense.id = newExpense; expense.categoryId = newCategory;
  edited.budget.months[0].categoryLimits[0].categoryId = newCategory;
  edited.goals[0].categoryId = newCategory;
  edited.plans.events[0].categoryId = newCategory;
  edited.plans.links[0].transactionId = newExpense;
  edited.envelopes.buckets[0].categoryIds = [newCategory];
  edited.refunds[0].expenseTransactionId = newExpense;
  t.failWrite(BUDGET_FILE);
  const partial = await c.push(edited, point, { confirmed: true });
  assert.equal(partial.status, 'partial');
  const retryClient = createSyncClient(t);
  assert.equal((await retryClient.inspect(edited, partial.checkpoint)).status, 'ready');
  const retry = await retryClient.push(edited, partial.checkpoint, { confirmed: true });
  assert.equal(retry.status, 'synced');
  assert.equal(t.calls.filter(x => x[0] === 'write' && x[1] === LEDGER_FILE).length, 2);
  assert.equal(JSON.parse(t.files.get(BUDGET_FILE).content).refunds[0].expenseTransactionId, newExpense);
});

test('pending budget retry stops on foreign ledger movement', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  const point = (await c.inspect(local)).checkpoint;
  t.failWrite(BUDGET_FILE);
  const partial = await c.push(local, point, { confirmed: true });
  const remote = mobile(local.ledger); remote.transactions[0].amountCents += 1;
  t.mobileWrite(remote);
  const restarted = createSyncClient(t);
  assert.equal((await restarted.push(local, partial.checkpoint, { confirmed: true })).status, 'conflict');
  assert.equal(t.files.has(BUDGET_FILE), false);
});

test('pending budget retry stops on foreign budget movement', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  let point = (await c.inspect(local)).checkpoint;
  point = (await c.push(local, point, { confirmed: true })).checkpoint;
  const edited = structuredClone(local); edited.ledger.transactions[0].amountCents += 1;
  t.failWrite(BUDGET_FILE);
  const partial = await c.push(edited, point, { confirmed: true });
  const foreign = { ...t.files.get(BUDGET_FILE), sha: sha(999) };
  t.files.set(BUDGET_FILE, foreign);
  assert.equal((await createSyncClient(t).push(edited, partial.checkpoint, { confirmed: true })).status, 'conflict');
  assert.equal(t.files.get(BUDGET_FILE).sha, foreign.sha);
});

test('mobile pull retains separate budget and snapshot IDs', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  let point = (await c.inspect(local)).checkpoint;
  point = (await c.push(local, point, { confirmed: true })).checkpoint;
  const edited = mobile(local.ledger);
  edited.transactions[0].amountCents = 27000;
  t.mobileWrite(edited);
  const result = await c.pull(local, point);
  assert.equal(result.status, 'pulled');
  assert.equal(result.data.ledger.transactions[0].amountCents, 27000);
  assert.equal(result.data.ledger.accounts[0].id, IDS.cash);
  assert.deepEqual(result.data.budget, local.budget);
  assert.equal(result.checkpoint.ledgerSha, t.files.get(LEDGER_FILE).sha);
  assert.equal(t.calls.filter(x => x[0] === 'write').length, 2);
});

test('mobile import reports only converted legacy reference counts', async () => {
  const t = fake(), c = createSyncClient(t), source = withBudget();
  delete source.ledger.transactions[0].accountId;
  t.mobileWrite(mobile(source.ledger));
  const local = createEmptyDesktopData();
  const inspected = await c.inspect(local);
  assert.equal(inspected.status, 'ready');
  assert.deepEqual(inspected.importReport, { convertedTransactions: 1, convertedRecurring: 0, defaultAccountApplied: true });
  assert.equal(inspected.remote.ledger.transactions[0].accountId, IDS.bank);
  const pulled = await c.pull(local, inspected.checkpoint);
  assert.deepEqual(pulled.importReport, inspected.importReport);
  assert.equal(t.calls.filter(x => x[0] === 'write').length, 0);
});

test('both sides changed produces explicit conflict; cancel makes no write', async () => {
  const t = fake(), c = createSyncClient(t), base = withBudget();
  let point = (await c.inspect(base)).checkpoint;
  point = (await c.push(base, point, { confirmed: true })).checkpoint;
  const local = structuredClone(base); local.budget.months[0].limitCents = 110000;
  const remote = mobile(base.ledger); remote.transactions[0].amountCents = 28000; t.mobileWrite(remote);
  const result = await c.inspect(local, point);
  assert.equal(result.status, 'conflict');
  assert.ok(result.conflict.choices.includes('cancel'));
  assert.equal((await c.push(local, point, { confirmed: true })).status, 'conflict');
  assert.equal(t.calls.filter(x => x[0] === 'write').length, 2);
});

test('partial ledger success and budget outage retain retry checkpoint', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  const point = (await c.inspect(local)).checkpoint;
  t.failWrite(BUDGET_FILE);
  const partial = await c.push(local, point, { confirmed: true });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.checkpoint.ledgerSha, t.files.get(LEDGER_FILE).sha);
  assert.equal(partial.checkpoint.budgetSha, null);
  assert.equal(t.files.has(BUDGET_FILE), false);
  const retry = await c.push(local, partial.checkpoint, { confirmed: true });
  assert.equal(retry.status, 'synced');
  assert.equal(t.calls.filter(x => x[0] === 'write' && x[1] === LEDGER_FILE).length, 1);
});

test('ledger-only partial retries budget checkpoint without repeating ledger write', async () => {
  const t = fake(), c = createSyncClient(t), base = withBudget();
  let point = (await c.inspect(base)).checkpoint;
  point = (await c.push(base, point, { confirmed: true })).checkpoint;
  const local = structuredClone(base); local.ledger.transactions[0].amountCents = 26500;
  t.failWrite(BUDGET_FILE);
  const partial = await c.push(local, point, { confirmed: true });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.checkpoint.pendingBudget, true);
  const retry = await c.push(local, partial.checkpoint, { confirmed: true });
  assert.equal(retry.status, 'synced');
  assert.equal(retry.checkpoint.pendingBudget, undefined);
  assert.equal(JSON.parse(t.files.get(BUDGET_FILE).content).ledgerSha, t.files.get(LEDGER_FILE).sha);
  assert.equal(t.calls.filter(x => x[0] === 'write' && x[1] === LEDGER_FILE).length, 2);
});

test('race at SHA write is conflict; no false synced', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  const point = (await c.inspect(local)).checkpoint;
  t.failWrite(LEDGER_FILE, 'GITHUB_CONFLICT');
  assert.equal((await c.push(local, point, { confirmed: true })).status, 'conflict');
  assert.equal(t.files.size, 0);
});

test('budget-only update leaves mobile ledger unchanged', async () => {
  const t = fake(), c = createSyncClient(t), base = withBudget();
  let point = (await c.inspect(base)).checkpoint;
  point = (await c.push(base, point, { confirmed: true })).checkpoint;
  const old = t.files.get(LEDGER_FILE).content;
  const edited = structuredClone(base); edited.budget.months[0].limitCents = 120000;
  const result = await c.push(edited, point, { confirmed: true });
  assert.equal(result.status, 'synced');
  assert.equal(t.files.get(LEDGER_FILE).content, old);
  assert.equal(t.calls.filter(x => x[0] === 'write' && x[1] === LEDGER_FILE).length, 1);
});

test('invalid remote and secret field never reach write or return secret', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  t.files.set(LEDGER_FILE, { sha: sha(9), content: '{bad' });
  assert.equal((await c.inspect(local)).status, 'invalid');
  t.files.clear();
  const leaked = structuredClone(local); leaked.ledger.settings.githubToken = 'synthetic-secret';
  await assert.rejects(() => c.inspect(leaked), /Geheimfeld/);
  assert.equal(t.calls.filter(x => x[0] === 'write').length, 0);
});

test('existing remote divergence requires explicit useLocal and exact selected SHAs', async () => {
  const t = fake(), c = createSyncClient(t), remote = withBudget();
  let point = (await c.inspect(remote)).checkpoint;
  point = (await c.push(remote, point, { confirmed: true })).checkpoint;
  const local = structuredClone(remote); local.budget.months[0].limitCents = 130000;
  const inspected = await c.inspect(local);
  assert.equal(inspected.status, 'conflict');
  assert.equal((await c.push(local, inspected.checkpoint, { confirmed: true })).status, 'conflict');
  assert.equal((await c.push(local, inspected.checkpoint, { confirmed: true, resolution: 'useLocal', expectedRemote: { ledgerSha: 'wrong', budgetSha: 'wrong' } })).status, 'conflict');
  const resolved = await c.push(local, inspected.checkpoint, { confirmed: true, resolution: 'useLocal' });
  assert.equal(resolved.status, 'synced');
  assert.equal(JSON.parse(t.files.get(BUDGET_FILE).content).budget.months[0].limitCents, 130000);
});

test('native 404 marker is treated as absent and cannot create false remote', async () => {
  const t = fake();
  t.readFile = async () => ({ missing: true });
  const inspected = await createSyncClient(t).inspect(withBudget());
  assert.equal(inspected.status, 'ready');
  assert.equal(inspected.remote, null);
});

test('mobile race after budget write is partial, never falsely synced', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  const point = (await c.inspect(local)).checkpoint;
  t.raceAfter(BUDGET_FILE, (files, nextSHA) => {
    const ledger = JSON.parse(files.get(LEDGER_FILE).content);
    ledger.transactions[0].amountCents = 29000;
    files.set(LEDGER_FILE, { sha: nextSHA(), content: JSON.stringify(ledger) });
  });
  const result = await c.push(local, point, { confirmed: true });
  assert.equal(result.status, 'partial');
  assert.equal(result.error.code, 'SYNC_RACE');
  assert.equal((await c.push(local, result.checkpoint, { confirmed: true })).status, 'conflict');
});

test('remote choice cannot silently pull a newer mobile revision', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  let point = (await c.inspect(local)).checkpoint;
  point = (await c.push(local, point, { confirmed: true })).checkpoint;
  const edited = mobile(local.ledger); edited.transactions[0].amountCents = 27000;
  t.mobileWrite(edited);
  await c.inspect(local, point);
  edited.transactions[0].amountCents = 28000;
  t.mobileWrite(edited);
  const result = await c.pull(local, point, { resolution: 'useRemote' });
  assert.equal(result.status, 'conflict');
  assert.equal(result.conflict.reason, 'remoteChangedAfterChoice');
});

test('annotations push and pull write only BUDGET_FILE and leave LEDGER_FILE untouched', async () => {
  const t = fake(), c = createSyncClient(t), base = withBudget();
  assert.deepEqual(budgetPart(base).annotations, []);
  let point = (await c.inspect(base)).checkpoint;
  point = (await c.push(base, point, { confirmed: true })).checkpoint;
  const ledgerBefore = t.files.get(LEDGER_FILE).content;
  const ledgerShaBefore = t.files.get(LEDGER_FILE).sha;
  assert.equal(JSON.parse(ledgerBefore).annotations, undefined);

  const edited = structuredClone(base);
  edited.annotations = [
    {
      transactionId: IDS.foodExpense,
      costType: 'variable',
      scope: 'private',
      merchant: 'Testmarkt',
      location: 'Berlin',
      tags: ['Wocheneinkauf', 'Bio'],
      note: 'Synthetische Zuordnung',
    },
    {
      transactionId: IDS.insurancePayment,
      costType: 'fixed',
      scope: 'business',
      merchant: null,
      location: null,
      tags: [],
      note: null,
    },
    {
      transactionId: IDS.travelExpense,
      costType: 'one_off',
      merchant: 'm'.repeat(120),
      location: 'l'.repeat(120),
      tags: Array.from({ length: 20 }, (_, i) => `${'t'.repeat(37)}-${String(i).padStart(2, '0')}`),
      note: 'n'.repeat(500),
    },
  ];
  const expectedAnnotations = normalizeDesktopData(edited).annotations;
  assert.deepEqual(budgetPart(edited).annotations, edited.annotations);

  const pushed = await c.push(edited, point, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  assert.equal(t.calls.filter(x => x[0] === 'write' && x[1] === LEDGER_FILE).length, 1);
  assert.equal(t.calls.filter(x => x[0] === 'write' && x[1] === BUDGET_FILE).length, 2);
  assert.equal(t.files.get(LEDGER_FILE).content, ledgerBefore);
  assert.equal(t.files.get(LEDGER_FILE).sha, ledgerShaBefore);
  assert.equal(JSON.parse(t.files.get(LEDGER_FILE).content).annotations, undefined);
  assert.deepEqual(JSON.parse(t.files.get(BUDGET_FILE).content).annotations, expectedAnnotations);

  const fresh = createSyncClient(t);
  const inspected = await fresh.inspect(createEmptyDesktopData());
  assert.equal(inspected.status, 'ready');
  assert.deepEqual(inspected.remote.annotations, expectedAnnotations);
  const pulled = await fresh.pull(createEmptyDesktopData(), inspected.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.deepEqual(pulled.data.annotations, expectedAnnotations);
  assert.deepEqual(pulled.data.ledger, normalizeDesktopData(edited).ledger);
});

test('legacy v1 remote budget without annotations field loads cleanly as empty array', async () => {
  const t = fake(), c = createSyncClient(t), base = withBudget();
  let point = (await c.inspect(base)).checkpoint;
  point = (await c.push(base, point, { confirmed: true })).checkpoint;
  const legacyBudget = JSON.parse(t.files.get(BUDGET_FILE).content);
  delete legacyBudget.annotations;
  assert.equal('annotations' in legacyBudget, false);
  t.files.set(BUDGET_FILE, { sha: sha(800), content: JSON.stringify(legacyBudget) });

  const fresh = createSyncClient(t);
  const inspected = await fresh.inspect(createEmptyDesktopData());
  assert.equal(inspected.status, 'ready');
  assert.deepEqual(inspected.remote.annotations, []);
  const pulled = await fresh.pull(createEmptyDesktopData(), inspected.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.deepEqual(pulled.data.annotations, []);

  // Remote annotation entry without optional tags field also loads cleanly.
  const withoutTags = JSON.parse(t.files.get(BUDGET_FILE).content);
  withoutTags.annotations = [{ transactionId: IDS.foodExpense, costType: 'one_off' }];
  t.files.set(BUDGET_FILE, { sha: sha(801), content: JSON.stringify(withoutTags) });
  const pulledOmittedTags = await createSyncClient(t).pull(createEmptyDesktopData());
  assert.equal(pulledOmittedTags.status, 'pulled');
  assert.deepEqual(pulledOmittedTags.data.annotations, [{ transactionId: IDS.foodExpense, costType: 'one_off', tags: [] }]);
});

test('invalid annotations in remote budget are rejected as SYNC_FORMAT without writing', async () => {
  const t = fake(), c = createSyncClient(t), base = withBudget();
  let point = (await c.inspect(base)).checkpoint;
  point = (await c.push(base, point, { confirmed: true })).checkpoint;
  const original = JSON.parse(t.files.get(BUDGET_FILE).content);

  const invalidCases = [
    budget => { budget.annotations = null; },
    budget => { budget.annotations = {}; },
    budget => { budget.annotations = [null]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, unexpected: true }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, costType: 'recurring' }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, scope: 'shared' }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense }, { transactionId: IDS.foodExpense }]; },
    budget => { budget.annotations = [{ transactionId: ` ${IDS.foodExpense}` }]; },
    budget => { budget.annotations = [{ transactionId: '   ' }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, merchant: '' }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, merchant: ' Laden ' }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, merchant: 'm'.repeat(121) }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, location: ' Berlin ' }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, location: 'l'.repeat(121) }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, note: ' Notiz ' }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, note: 'n'.repeat(501) }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, tags: null }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, tags: Array.from({ length: 21 }, (_, i) => `tag-${i}`) }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, tags: ['t'.repeat(41)] }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, tags: [' Büro'] }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, tags: ['Büro', 'büro'] }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, token: 'synthetic-secret' }]; },
    budget => { budget.annotations = [{ transactionId: IDS.foodExpense, apiKey: 'synthetic-key' }]; },
    budget => { budget.annotations = [{ transactionId: 'missing-transaction' }]; },
  ];

  for (const [index, mutate] of invalidCases.entries()) {
    const invalid = structuredClone(original);
    mutate(invalid);
    t.files.set(BUDGET_FILE, { sha: sha(900 + index), content: JSON.stringify(invalid) });
    const inspected = await c.inspect(base, point);
    assert.equal(inspected.status, 'invalid', `case ${index} should be invalid`);
    assert.equal(inspected.error.code, 'SYNC_FORMAT', `case ${index} should fail with SYNC_FORMAT`);
  }
  assert.equal(t.calls.filter(x => x[0] === 'write').length, 2);
});

test('an empty import rule list is neither written nor hashed, so old checkpoints stay valid', async () => {
  const root = withBudget();
  const empty = structuredClone(root);
  empty.importRules = [];
  assert.equal('importRules' in budgetPart(empty), false);
  assert.equal(await fingerprint(budgetPart(empty)), await fingerprint(budgetPart(root)));

  const withRule = structuredClone(root);
  withRule.importRules = [{ id: 'synthetic-rule', pattern: 'beispielkaffee' }];
  assert.deepEqual(budgetPart(withRule).importRules, [{ id: 'synthetic-rule', pattern: 'beispielkaffee' }]);
  assert.notEqual(await fingerprint(budgetPart(withRule)), await fingerprint(budgetPart(root)));
});

test('import rules survive push, inspect and pull byte for byte', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  local.importRules = [{ id: 'synthetic-rule', pattern: 'beispielkaffee', categoryId: IDS.food, accountId: IDS.bank }];
  const before = JSON.stringify(normalizeDesktopData(local));
  const point = (await c.inspect(local)).checkpoint;
  const pushed = await c.push(local, point, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  assert.deepEqual(JSON.parse(t.files.get(BUDGET_FILE).content).importRules, local.importRules);
  const fresh = createSyncClient(t);
  const inspected = await fresh.inspect(local, pushed.checkpoint);
  assert.equal(inspected.status, 'ready');
  const pulled = await fresh.pull(local, pushed.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.equal(JSON.stringify(pulled.data), before);
});

test('invalid import rules in the remote budget are rejected as SYNC_FORMAT without writing', async () => {
  const t = fake(), c = createSyncClient(t), base = withBudget();
  let point = (await c.inspect(base)).checkpoint;
  point = (await c.push(base, point, { confirmed: true })).checkpoint;
  const original = JSON.parse(t.files.get(BUDGET_FILE).content);

  const invalidCases = [
    budget => { budget.importRules = null; },
    budget => { budget.importRules = {}; },
    budget => { budget.importRules = [null]; },
    budget => { budget.importRules = [{}]; },
    budget => { budget.importRules = [{ id: 'r1' }]; },
    budget => { budget.importRules = [{ id: 'r1', pattern: 'kaffee', unexpected: true }]; },
    budget => { budget.importRules = [{ id: 'r1', pattern: 'kaffee' }, { id: 'r1', pattern: 'tee' }]; },
    budget => { budget.importRules = [{ id: 'r1', pattern: 'kaffee', target: 'verbuchung' }]; },
    budget => { budget.importRules = [{ id: 'r1', pattern: 'kaffee', ignore: true }]; },
    budget => { budget.importRules = [{ id: 'r1', pattern: 'kaffee', categoryId: ' ' }]; },
  ];

  for (const [index, mutate] of invalidCases.entries()) {
    const invalid = structuredClone(original);
    mutate(invalid);
    t.files.set(BUDGET_FILE, { sha: sha(950 + index), content: JSON.stringify(invalid) });
    const inspected = await c.inspect(base, point);
    assert.equal(inspected.status, 'invalid', `case ${index} should be invalid`);
    assert.equal(inspected.error.code, 'SYNC_FORMAT', `case ${index} should fail with SYNC_FORMAT`);
  }
  assert.equal(t.calls.filter(x => x[0] === 'write').length, 2);
});

test('contract fields on recurring rules survive push, inspect and pull byte for byte', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  local.ledger.recurring = [{
    id: 'synthetic-contract', type: 'expense', amountCents: 1299, accountId: IDS.bank, categoryId: IDS.food,
    interval: 'quarterly', startDate: '2026-01-12', anchorDay: 12, active: true,
    kind: 'subscription', provider: 'Netflix', subtype: 'Standard',
    expectedAmountCents: 1299, amountToleranceCents: 100, toleranceDays: 3,
    match: { patterns: ['netflix'] }, attributes: { noticePeriod: 30 }, status: 'active',
    amountHistory: [{ date: '2026-01-12', fromCents: 1200, toCents: 1299 }], autoBook: false,
  }];
  const before = JSON.stringify(normalizeDesktopData(local));
  const point = (await c.inspect(local)).checkpoint;
  const pushed = await c.push(local, point, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  const stored = JSON.parse(t.files.get(LEDGER_FILE).content);
  assert.equal(stored.recurring[0].provider, 'Netflix');
  assert.equal(stored.recurring[0].kind, 'subscription');
  assert.equal(stored.recurring[0].interval, 'quarterly');
  assert.equal(stored.recurring[0].autoBook, false);
  assert.deepEqual(stored.recurring[0].amountHistory, [{ date: '2026-01-12', fromCents: 1200, toCents: 1299 }]);
  const fresh = createSyncClient(t);
  const pulled = await fresh.pull(local, pushed.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.equal(JSON.stringify(pulled.data), before);
});

test('receipts with direction and all optional detail fields survive push, inspect and pull and bad ones are rejected', async () => {
  const t = fake(), c = createSyncClient(t), local = withBudget();
  local.receipts = [{
    id: 'synthetic-receipt', date: '2026-03-10', store: 'Beispielmarkt', currency: 'EUR', totalCents: 1000,
    source: 'manual', direction: 'income', time: '14:05', address: 'Beispielweg 1, 12345 Beispielstadt',
    paymentMethod: 'card', receiptNumber: 'B-0815', vatCents: 160, discountCents: 50, depositCents: 25,
    positions: [{ id: 'synthetic-pos', product: 'Milch', amountCents: 1000, unit: 'l', qty: 2,
      vatRatePercent: 7, discountCents: 50, isDeposit: true }],
  }];
  const before = JSON.stringify(normalizeDesktopData(local));
  const point = (await c.inspect(local)).checkpoint;
  const pushed = await c.push(local, point, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  const fresh = createSyncClient(t);
  assert.equal((await fresh.inspect(local, pushed.checkpoint)).status, 'ready');
  const pulled = await fresh.pull(local, pushed.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.equal(JSON.stringify(pulled.data), before);

  const original = JSON.parse(t.files.get(BUDGET_FILE).content);
  const invalidCases = [
    r => { r.time = '25:00'; }, r => { r.paymentMethod = 'bitcoin'; }, r => { r.vatCents = -1; },
    r => { r.direction = 'sideways'; }, r => { r.positions[0].unit = 'lb'; },
    r => { r.positions[0].vatRatePercent = 120; }, r => { r.positions[0].isDeposit = false; },
  ];
  for (const [index, mutate] of invalidCases.entries()) {
    const invalid = structuredClone(original);
    mutate(invalid.receipts[0]);
    t.files.set(BUDGET_FILE, { sha: sha(970 + index), content: JSON.stringify(invalid) });
    const inspected = await c.inspect(local, pushed.checkpoint);
    assert.equal(inspected.status, 'invalid', `case ${index} should be invalid`);
    assert.equal(inspected.error.code, 'SYNC_FORMAT');
  }
});

test('an empty catalog is neither written nor hashed, a filled one survives push and pull byte for byte', async () => {
  const root = withBudget();
  const empty = structuredClone(root);
  empty.catalog = { storeTypes: [], storeTypeDefaults: [], merchants: [], products: [] };
  assert.equal('catalog' in budgetPart(empty), false);
  assert.equal(await fingerprint(budgetPart(empty)), await fingerprint(budgetPart(root)));

  const t = fake(), c = createSyncClient(t), local = withBudget();
  local.catalog = {
    storeTypes: [{ id: 'type-1', name: 'Hofladen' }],
    storeTypeDefaults: [{ storeTypeId: 'bakery', categoryId: IDS.food }],
    merchants: [{ id: 'm1', name: 'Beispielmarkt', storeTypeId: 'discounter', aliases: ['beispielmarkt gmbh'] }],
    products: [{ id: 'pr1', name: 'Milch', categoryId: IDS.food, aliases: [{ merchantId: 'm1', originalName: 'H-MILCH 1,5%' }] }],
  };
  const before = JSON.stringify(normalizeDesktopData(local));
  assert.notEqual(await fingerprint(budgetPart(local)), await fingerprint(budgetPart(root)));
  const point = (await c.inspect(local)).checkpoint;
  const pushed = await c.push(local, point, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  assert.deepEqual(JSON.parse(t.files.get(BUDGET_FILE).content).catalog, local.catalog);
  const fresh = createSyncClient(t);
  assert.equal((await fresh.inspect(local, pushed.checkpoint)).status, 'ready');
  const pulled = await fresh.pull(local, pushed.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.equal(JSON.stringify(pulled.data), before);
});

test('invalid catalog in the remote budget is rejected as SYNC_FORMAT', async () => {
  const t = fake(), c = createSyncClient(t), base = withBudget();
  let point = (await c.inspect(base)).checkpoint;
  point = (await c.push(base, point, { confirmed: true })).checkpoint;
  const original = JSON.parse(t.files.get(BUDGET_FILE).content);
  const cases = [
    budget => { budget.catalog = null; },
    budget => { budget.catalog = []; },
    budget => { budget.catalog = { erfunden: [] }; },
    budget => { budget.catalog = { merchants: [{ id: 'm1', name: '' }] }; },
    budget => { budget.catalog = { merchants: [{ id: 'm1', name: 'A' }, { id: 'm1', name: 'B' }] }; },
    budget => { budget.catalog = { storeTypes: [{ id: 'a', name: 'X' }, { id: 'b', name: 'x' }] }; },
    budget => { budget.catalog = { products: [{ id: 'p', name: 'A', aliases: [{ merchantId: 'm', originalName: 'x'.repeat(201) }] }] }; },
  ];
  for (const [index, mutate] of cases.entries()) {
    const invalid = structuredClone(original);
    mutate(invalid);
    t.files.set(BUDGET_FILE, { sha: sha(980 + index), content: JSON.stringify(invalid) });
    const inspected = await c.inspect(base, point);
    assert.equal(inspected.status, 'invalid', `case ${index} should be invalid`);
    assert.equal(inspected.error.code, 'SYNC_FORMAT', `case ${index}`);
  }
});

test('coicop und tags überstehen parseLedger → serialisieren → parseLedger unverändert', () => {
  const root = desktopSnapshot();
  root.ledger.categories[0].coicop = '07';
  root.ledger.transactions[0].tags = ['Boot', 'Urlaub 2026'];
  const first = normalizeDesktopData(root);
  const again = normalizeDesktopData(JSON.parse(JSON.stringify(first)));
  assert.equal(again.ledger.categories[0].coicop, '07');
  assert.deepEqual(again.ledger.transactions[0].tags, ['Boot', 'Urlaub 2026']);
  assert.deepEqual(again.ledger, first.ledger);
});
