import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createEmptyDesktopData, normalizeDesktopData } from '../../core/model.mjs';
import { reconcileAdditionalAccounts } from '../../core/accounts.mjs';
import { createSyncClient, LEDGER_FILE, BUDGET_FILE } from '../../core/sync.mjs';

const bytes = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const clone = value => structuredClone(value);
const ledger = () => ({
  settings: { defaultAccountId: 'original-cash', currency: 'EUR' },
  accounts: [
    { id: 'original-cash', name: 'Synthetisch Bar', startBalanceCents: 12345, order: 10, archived: false },
    { id: 'original-bank', name: 'Synthetisch Bank', startBalanceCents: -400, order: 20, archived: true },
  ],
  categories: [
    { id: 'mixed', name: 'Synthetisch Gemischt', type: 'both', color: '#123456' },
    { id: 'expense', name: 'Synthetisch Ausgabe', type: 'expense' },
  ],
  transactions: [
    { id: 'booked-1', date: '2026-03-31', type: 'expense', amountCents: 125, accountId: 'original-cash', categoryId: 'mixed', recurringId: 'deleted-rule', note: 'nur Test' },
    { id: 'booked-2', date: '2026-04-01', type: 'income', amountCents: 50, accountId: 'original-bank', categoryId: 'mixed' },
  ],
  transfers: [{ id: 'transfer-1', date: '2026-04-01', amountCents: 25, fromAccountId: 'original-cash', toAccountId: 'original-bank' }],
  recurring: [],
});
const mobileV2 = source => ({ meta: { app: 'CashCount', version: 2, exportedAt: '2026-04-02T00:00:00.000Z' }, ...clone(source) });
const desktop = source => normalizeDesktopData({ ...createEmptyDesktopData(), ledger: source });
const sha = (content, n) => createHash('sha1').update(`blob ${n}\0${content}`).digest('hex');

function fakeTransport() {
  const files = new Map();
  const calls = [];
  let serial = 0;
  let failBudget = false;
  return {
    files, calls,
    failNextBudget() { failBudget = true; },
    mobileExport(value) {
      const content = JSON.stringify(value);
      files.set(LEDGER_FILE, { sha: sha(content, ++serial), content });
    },
    async readFile(file) {
      calls.push(['read', file]);
      return clone(files.get(file) ?? { missing: true });
    },
    async writeFile(file, content, expectedSha) {
      calls.push(['write', file, expectedSha]);
      if (failBudget && file === BUDGET_FILE) {
        failBudget = false;
        throw Object.assign(new Error('synthetic outage'), { code: 'GITHUB_NETWORK' });
      }
      if ((files.get(file)?.sha ?? null) !== expectedSha)
        throw Object.assign(new Error('synthetic CAS conflict'), { code: 'GITHUB_CONFLICT' });
      const next = { sha: sha(content, ++serial), content };
      files.set(file, next);
      return { sha: next.sha };
    },
  };
}
const writes = t => t.calls.filter(call => call[0] === 'write');
const remoteBytes = t => Object.fromEntries([...t.files].map(([file, value]) => [file, { sha: value.sha, digest: bytes(value.content) }]));

test('empty first Mac start explicitly pulls existing mobile v2 with exact IDs and default account', async () => {
  const t = fakeTransport();
  const original = ledger();
  t.mobileExport(mobileV2(original));
  const c = createSyncClient(t);
  const empty = createEmptyDesktopData();
  const before = bytes(empty);
  const inspection = await c.inspect(empty);
  assert.equal(inspection.status, 'ready');
  assert.deepEqual(inspection.remote.ledger, original);
  assert.equal(inspection.remote.budget.months.length, 0);
  assert.equal(t.files.has(BUDGET_FILE), false);
  assert.equal(writes(t).length, 0);
  const remoteBeforeRejectedPush = remoteBytes(t);
  const exactRemoteBeforeRejectedPush = clone([...t.files]);
  const noAutoSnapshot = await c.push(empty, inspection.checkpoint, { confirmed: true });
  assert.equal(noAutoSnapshot.status, 'invalid');
  assert.equal(noAutoSnapshot.error.code, 'SYNC_EMPTY_LEDGER');
  assert.equal(writes(t).length, 0);
  assert.deepEqual(remoteBytes(t), remoteBeforeRejectedPush);
  assert.deepEqual([...t.files], exactRemoteBeforeRejectedPush);
  const pulled = await c.pull(empty, inspection.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.deepEqual(pulled.data.ledger, original);
  assert.deepEqual(pulled.data.ledger.accounts.map(a => a.id), ['original-cash', 'original-bank']);
  assert.equal(pulled.data.ledger.settings.defaultAccountId, 'original-cash');
  assert.equal(pulled.data.ledger.transactions[0].recurringId, 'deleted-rule');
  assert.equal(pulled.data.ledger.categories[0].type, 'both');
  assert.equal(bytes(empty), before);
  assert.equal(writes(t).length, 0);
});

test('mobile booking advances ledger while desktop budget and ledger references survive in separate file', async () => {
  const t = fakeTransport();
  t.mobileExport(mobileV2(ledger()));
  const c = createSyncClient(t);
  const first = await c.pull(createEmptyDesktopData());
  assert.equal(first.status, 'pulled');
  const local = clone(first.data);
  local.budget.months.push({ month: '2026-03', limitCents: 10000, categoryLimits: [{ categoryId: 'mixed', limitCents: 1000 }] });
  local.plans.events.push({ id: 'plan-1', date: '2026-03-31', type: 'expense', amountCents: 125, accountId: 'original-cash', categoryId: 'mixed' });
  local.plans.links.push({ id: 'link-1', eventId: 'plan-1', transactionId: 'booked-1' });
  const ledgerBeforeBudgetPush = clone(t.files.get(LEDGER_FILE));
  const pushed = await c.push(local, first.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  assert.deepEqual(t.files.get(LEDGER_FILE), ledgerBeforeBudgetPush);
  const budgetBeforeMobileExport = clone(t.files.get(BUDGET_FILE));
  const mobileUpdate = mobileV2(ledger());
  mobileUpdate.transactions.push({ id: 'mobile-new', date: '2026-04-02', type: 'expense', amountCents: 99, accountId: 'original-bank', categoryId: 'mixed' });
  t.mobileExport(mobileUpdate); // The unchanged mobile writer addresses only cashcount-data.json.
  assert.deepEqual(t.files.get(BUDGET_FILE), budgetBeforeMobileExport);
  const inspection = await c.inspect(local, pushed.checkpoint);
  assert.equal(inspection.status, 'ready');
  assert.equal(inspection.ledgerAdvancedSinceBudget, true);
  const pulled = await c.pull(local, pushed.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.deepEqual(pulled.data.budget, local.budget);
  assert.deepEqual(pulled.data.plans, local.plans);
  assert.equal(pulled.data.ledger.transactions.at(-1).id, 'mobile-new');
  assert.equal(pulled.data.ledger.transactions[0].recurringId, 'deleted-rule');
  assert.deepEqual(pulled.data.ledger.accounts, ledger().accounts);
  assert.deepEqual(Object.keys(JSON.parse(t.files.get(LEDGER_FILE).content)).sort(),
    ['meta', 'settings', 'accounts', 'categories', 'transactions', 'transfers', 'recurring'].sort());
});

test('both changed and cancel preserve byte, SHA, local state and dirty checkpoint; moved remote defeats resolution', async () => {
  const t = fakeTransport();
  t.mobileExport(mobileV2(ledger()));
  const c = createSyncClient(t);
  const base = await c.pull(createEmptyDesktopData());
  const local = clone(base.data);
  local.budget.months.push({ month: '2026-04', limitCents: 3000, categoryLimits: [] });
  const changedMobile = mobileV2(ledger());
  changedMobile.transactions[0].amountCents = 126;
  t.mobileExport(changedMobile);
  const localBytes = bytes(local), checkpointBytes = bytes(base.checkpoint), remote = remoteBytes(t);
  const conflict = await c.inspect(local, base.checkpoint);
  assert.equal(conflict.status, 'conflict');
  assert.equal(conflict.conflict.localChanged, true);
  assert.equal(conflict.conflict.remoteChanged, true);
  assert.ok(conflict.conflict.choices.includes('cancel'));
  assert.deepEqual(remoteBytes(t), remote);
  assert.equal(bytes(local), localBytes);
  assert.equal(bytes(base.checkpoint), checkpointBytes);
  assert.equal(writes(t).length, 0);
  // A later mobile commit invalidates the previously displayed remote choice.
  changedMobile.transactions[0].amountCents = 127;
  t.mobileExport(changedMobile);
  const moved = remoteBytes(t);
  const resolved = await c.pull(local, base.checkpoint, { resolution: 'useRemote' });
  assert.equal(resolved.status, 'conflict');
  assert.equal(resolved.conflict.reason, 'remoteChangedAfterChoice');
  assert.deepEqual(remoteBytes(t), moved);
  assert.equal(bytes(local), localBytes);
  assert.equal(bytes(base.checkpoint), checkpointBytes);
  assert.equal(writes(t).length, 0);
  const localResolution = await c.push(local, conflict.checkpoint, { confirmed: true, resolution: 'useLocal' });
  assert.equal(localResolution.status, 'conflict');
  assert.deepEqual(remoteBytes(t), moved);
  assert.equal(writes(t).length, 0);
});

test('first write succeeds, second fails; serialized checkpoint resumes after client restart without data loss', async () => {
  const t = fakeTransport();
  t.mobileExport(mobileV2(ledger()));
  const firstClient = createSyncClient(t);
  const first = await firstClient.pull(createEmptyDesktopData());
  const local = clone(first.data);
  local.ledger.transactions.push({ id: 'mac-booking', date: '2026-04-03', type: 'expense', amountCents: 75, accountId: 'original-cash', categoryId: 'expense' });
  local.budget.months.push({ month: '2026-04', limitCents: 5000, categoryLimits: [] });
  const localBytes = bytes(local);
  t.failNextBudget();
  const partial = await firstClient.push(local, first.checkpoint, { confirmed: true });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.error.code, 'GITHUB_NETWORK');
  assert.equal(partial.checkpoint.pendingBudget, true);
  assert.equal(partial.checkpoint.ledgerSha, t.files.get(LEDGER_FILE).sha);
  assert.equal(t.files.has(BUDGET_FILE), false);
  assert.equal(JSON.parse(t.files.get(LEDGER_FILE).content).transactions.at(-1).id, 'mac-booking');
  const persistedCheckpoint = JSON.parse(JSON.stringify(partial.checkpoint));
  const restartedClient = createSyncClient(t);
  const resumed = await restartedClient.push(local, persistedCheckpoint, { confirmed: true });
  assert.equal(resumed.status, 'synced');
  assert.equal(resumed.checkpoint.pendingBudget, undefined);
  assert.equal(JSON.parse(t.files.get(BUDGET_FILE).content).ledgerSha, t.files.get(LEDGER_FILE).sha);
  assert.equal(JSON.parse(t.files.get(BUDGET_FILE).content).budget.months[0].limitCents, 5000);
  assert.equal(writes(t).filter(call => call[1] === LEDGER_FILE).length, 1);
  assert.equal(bytes(local), localBytes);
});

test('optional desktop account keeps original identities, start values and references across sync', async () => {
  const t = fakeTransport();
  t.mobileExport(mobileV2(ledger()));
  const c = createSyncClient(t);
  const first = await c.pull(createEmptyDesktopData());
  const original = clone(first.data.ledger);
  const configured = reconcileAdditionalAccounts(first.data, { additionalAccounts: [{ id: 'mac-extra-stable', name: 'Synthetisch Zusatz', startBalanceCents: -250 }] });
  assert.deepEqual(configured.ledger.accounts.slice(0, 2), original.accounts);
  assert.deepEqual(configured.ledger.settings, original.settings);
  assert.deepEqual(configured.ledger.transactions, original.transactions);
  assert.deepEqual(configured.ledger.transfers, original.transfers);
  assert.deepEqual(reconcileAdditionalAccounts(configured, { additionalAccounts: [{ id: 'mac-extra-stable', name: 'Synthetisch Zusatz', startBalanceCents: -250 }] }), configured);
  const pushed = await c.push(configured, first.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  const wire = JSON.parse(t.files.get(LEDGER_FILE).content);
  assert.deepEqual(wire.accounts.slice(0, 2), original.accounts);
  assert.equal(wire.accounts[2].id, 'mac-extra-stable');
  assert.equal(wire.settings.defaultAccountId, 'original-cash');
  assert.equal(wire.transactions[0].accountId, 'original-cash');
});

test('unknown budget version stops before local takeover or write', async () => {
  const t = fakeTransport();
  t.mobileExport(mobileV2(ledger()));
  const content = JSON.stringify({ app: 'CashCountBudgetDesktop', version: 99, revision: 1, ledgerSha: t.files.get(LEDGER_FILE).sha, budgetDesktopVersion: 1 });
  t.files.set(BUDGET_FILE, { sha: sha(content, 2), content });
  const before = remoteBytes(t);
  const local = desktop(ledger());
  const c = createSyncClient(t);
  assert.equal((await c.inspect(local)).status, 'invalid');
  assert.equal((await c.pull(local)).status, 'invalid');
  assert.deepEqual(remoteBytes(t), before);
  assert.equal(writes(t).length, 0);
});
