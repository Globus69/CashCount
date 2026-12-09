import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createEmptyDesktopData, normalizeDesktopData } from '../../core/model.mjs';
import { createSyncClient, LEDGER_FILE, BUDGET_FILE } from '../../core/sync.mjs';

const copy = value => structuredClone(value);
const sha = content => createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0${content}`).digest('hex');
const writes = transport => transport.calls.filter(call => call[0] === 'write');
const fileState = transport => copy([...transport.files]);

function transport() {
  const files = new Map(), calls = [];
  let failBudget = false;
  return {
    files, calls,
    failNextBudget() { failBudget = true; },
    move(file) {
      const current = files.get(file);
      const content = `${current.content} `; // Valid JSON, different Git blob SHA.
      files.set(file, { content, sha: sha(content) });
    },
    async readFile(file) {
      calls.push(['read', file]);
      return copy(files.get(file) ?? { missing: true });
    },
    async writeFile(file, content, expectedSha) {
      calls.push(['write', file, expectedSha]);
      if (failBudget && file === BUDGET_FILE) {
        failBudget = false;
        throw Object.assign(new Error('synthetic outage'), { code: 'GITHUB_NETWORK' });
      }
      if ((files.get(file)?.sha ?? null) !== expectedSha)
        throw Object.assign(new Error('synthetic CAS conflict'), { code: 'GITHUB_CONFLICT' });
      const saved = { content, sha: sha(content) };
      files.set(file, saved);
      return { sha: saved.sha };
    },
  };
}

function snapshot(prefix) {
  const root = createEmptyDesktopData();
  const id = name => `${prefix}-${name}`;
  root.ledger = {
    settings: { defaultAccountId: id('cash') },
    accounts: [
      { id: id('cash'), name: 'Synthetisch Bar', startBalanceCents: 50000 },
      { id: id('bank'), name: 'Synthetisch Bank', startBalanceCents: 10000 },
    ],
    categories: [
      { id: id('expense-category'), name: 'Synthetisch Ausgabe', type: 'expense' },
      { id: id('income-category'), name: 'Synthetisch Einnahme', type: 'income' },
    ],
    transactions: [
      { id: id('expense'), date: '2026-03-10', type: 'expense', amountCents: 500, accountId: id('cash'), categoryId: id('expense-category') },
      { id: id('income'), date: '2026-03-12', type: 'income', amountCents: 200, accountId: id('bank'), categoryId: id('income-category') },
    ],
    transfers: [{ id: id('transfer'), date: '2026-03-15', amountCents: 100, fromAccountId: id('cash'), toAccountId: id('bank') }],
    recurring: [],
  };
  root.budget.months.push({ month: '2026-03', limitCents: 1000, categoryLimits: [{ categoryId: id('expense-category'), limitCents: 600 }] });
  root.goals.push({ id: id('goal'), name: 'Synthetisches Ziel', targetCents: 1000, monthlyContributionCents: 100, categoryId: id('expense-category') });
  root.plans.events.push(
    { id: id('event-expense'), date: '2026-03-10', type: 'expense', amountCents: 500, accountId: id('cash'), categoryId: id('expense-category'), goalId: id('goal') },
    { id: id('event-transfer'), date: '2026-03-15', type: 'transfer', amountCents: 100, fromAccountId: id('cash'), toAccountId: id('bank') },
  );
  root.plans.links.push(
    { id: id('link-expense'), eventId: id('event-expense'), transactionId: id('expense') },
    { id: id('link-transfer'), eventId: id('event-transfer'), transferId: id('transfer') },
  );
  root.envelopes.buckets.push({ id: id('bucket'), name: 'Synthetischer Umschlag', categoryIds: [id('expense-category')] });
  root.refunds.push({ id: id('refund'), expenseTransactionId: id('expense'), refundTransactionId: id('income'), amountCents: 100 });
  return normalizeDesktopData(root);
}

function budgetAreas(root) {
  return Object.fromEntries(['budget', 'plans', 'goals', 'envelopes', 'refunds'].map(key => [key, copy(root[key])]));
}

async function partialFixture() {
  const t = transport(), client = createSyncClient(t), previous = snapshot('previous');
  const inspected = await client.inspect(previous);
  assert.equal(inspected.status, 'ready');
  const initial = await client.push(previous, inspected.checkpoint, { confirmed: true });
  assert.equal(initial.status, 'synced');
  const oldBudget = copy(t.files.get(BUDGET_FILE));
  const next = snapshot('next');
  t.failNextBudget();
  const partial = await client.push(next, initial.checkpoint, { confirmed: true });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.error.code, 'GITHUB_NETWORK');
  assert.equal(partial.checkpoint.pendingBudget, true);
  assert.deepEqual(t.files.get(BUDGET_FILE), oldBudget);
  assert.equal(partial.checkpoint.ledgerSha, t.files.get(LEDGER_FILE).sha);
  assert.equal(partial.checkpoint.budgetSha, oldBudget.sha);
  assert.equal(partial.checkpoint.budgetRevision, JSON.parse(oldBudget.content).revision);
  return { t, previous, next, partial, initial, oldBudget };
}

test('old budget and new ledger are valid separately, while every old cross-file reference is stale', async () => {
  const { t, previous, next } = await partialFixture();
  assert.deepEqual(normalizeDesktopData(previous), previous);
  assert.deepEqual(normalizeDesktopData(next), next);
  const oldBudget = JSON.parse(t.files.get(BUDGET_FILE).content);
  assert.deepEqual(normalizeDesktopData({ ...createEmptyDesktopData(), ledger: previous.ledger, ...budgetAreas(oldBudget) }), previous);
  assert.equal(oldBudget.ledgerSha !== t.files.get(LEDGER_FILE).sha, true);
  assert.deepEqual(Object.keys(JSON.parse(t.files.get(LEDGER_FILE).content)).sort(),
    ['meta', 'settings', 'accounts', 'categories', 'transactions', 'transfers', 'recurring'].sort());
  assert.throws(() => normalizeDesktopData({ ...createEmptyDesktopData(), ledger: next.ledger, ...budgetAreas(previous) }), { code: 'REFERENCE' });
  const assertStale = (label, areas, path) => assert.throws(
    () => normalizeDesktopData({ ...createEmptyDesktopData(), ledger: next.ledger, ...areas }),
    error => error.code === 'REFERENCE' && error.path === path,
    label,
  );
  assertStale('month category limit', { budget: previous.budget }, 'budget.months[0].categoryLimits[0].categoryId');
  assertStale('goal category', { goals: previous.goals }, 'goals[0].categoryId');
  assertStale('envelope category', { envelopes: previous.envelopes }, 'envelopes.buckets[0].categoryIds[0]');
  assertStale('refund expense transaction', { refunds: previous.refunds }, 'refunds[0].expenseTransactionId');

  const event = copy(previous.plans.events[0]);
  delete event.goalId;
  assertStale('plan account', { plans: { events: [event], links: [] } }, 'plans.events[0].accountId');
  event.accountId = next.ledger.accounts[0].id;
  assertStale('plan category', { plans: { events: [event], links: [] } }, 'plans.events[0].categoryId');
  const transferEvent = copy(previous.plans.events[1]);
  assertStale('transfer source account', { plans: { events: [transferEvent], links: [] } }, 'plans.events[0].fromAccountId');
  transferEvent.fromAccountId = next.ledger.accounts[0].id;
  assertStale('transfer destination account', { plans: { events: [transferEvent], links: [] } }, 'plans.events[0].toAccountId');

  const expenseLink = copy(previous.plans.links[0]);
  assertStale('plan link event', { plans: { events: next.plans.events, links: [expenseLink] }, goals: next.goals }, 'plans.links[0].eventId');
  expenseLink.eventId = next.plans.events[0].id;
  assertStale('plan link transaction', { plans: { events: next.plans.events, links: [expenseLink] }, goals: next.goals }, 'plans.links[0].transactionId');
  const transferLink = copy(previous.plans.links[1]);
  transferLink.eventId = next.plans.events[1].id;
  assertStale('plan link transfer', { plans: { events: next.plans.events, links: [transferLink] }, goals: next.goals }, 'plans.links[0].transferId');
});

test('only serialized own pending checkpoint retries budget with CAS after client restart', async () => {
  const { t, previous, next, partial, initial, oldBudget } = await partialFixture();
  const before = fileState(t), oldWrites = writes(t).length;
  const restarted = createSyncClient(t);
  assert.equal((await restarted.inspect(next, initial.checkpoint)).status, 'invalid');
  assert.equal((await restarted.push(next, initial.checkpoint, { confirmed: true })).status, 'invalid');
  assert.deepEqual(fileState(t), before);
  assert.equal(writes(t).length, oldWrites);
  const persisted = JSON.parse(JSON.stringify(partial.checkpoint));
  const inspected = await restarted.inspect(next, persisted);
  assert.equal(inspected.status, 'ready');
  assert.equal(inspected.pendingBudget, true);
  const result = await restarted.push(next, persisted, { confirmed: true });
  assert.equal(result.status, 'synced');
  assert.equal(result.checkpoint.pendingBudget, undefined);
  assert.equal(writes(t).length, oldWrites + 1);
  assert.deepEqual(writes(t).at(-1), ['write', BUDGET_FILE, oldBudget.sha]);
  assert.equal(JSON.parse(t.files.get(BUDGET_FILE).content).ledgerSha, t.files.get(LEDGER_FILE).sha);
  assert.deepEqual((await restarted.pull(next, result.checkpoint)).data, next);
  assert.deepEqual(normalizeDesktopData(previous), previous);
});

test('pending checkpoint with a different local ledger hash cannot retry', async () => {
  const { t, next, partial } = await partialFixture();
  const changed = copy(next);
  changed.ledger.transactions[0].amountCents += 1;
  const before = fileState(t), oldWrites = writes(t).length;
  const result = await createSyncClient(t).push(changed, JSON.parse(JSON.stringify(partial.checkpoint)), { confirmed: true });
  assert.equal(result.status, 'conflict');
  assert.equal(result.conflict.reason, 'localLedgerChangedDuringRetry');
  assert.deepEqual(fileState(t), before);
  assert.equal(writes(t).length, oldWrites);
});

for (const movedFile of [LEDGER_FILE, BUDGET_FILE]) {
  test(`foreign ${movedFile} movement blocks pending retry without any write`, async () => {
    const { t, next, partial } = await partialFixture();
    t.move(movedFile);
    const before = fileState(t), oldWrites = writes(t).length;
    const result = await createSyncClient(t).push(next, JSON.parse(JSON.stringify(partial.checkpoint)), { confirmed: true });
    assert.equal(result.status, 'conflict');
    assert.deepEqual(fileState(t), before);
    assert.equal(writes(t).length, oldWrites);
  });
}
