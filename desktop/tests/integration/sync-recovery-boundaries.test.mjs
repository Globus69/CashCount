import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDesktopData } from '../../core/model.mjs';
import { LEDGER_FILE, BUDGET_FILE } from '../../core/sync.mjs';
import { mountApp } from '../../ui/main.mjs';
import { makeDocument, button, settle } from '../acceptance/test-dom.mjs';

const copy = value => structuredClone(value);
const synthetic = (name, cents) => {
  const root = createEmptyDesktopData();
  root.ledger.accounts.push({ id: 'synthetic-account', name, startBalanceCents: cents });
  return root;
};
const syntheticWithTransaction = (name, cents) => {
  const root = synthetic(name, cents);
  root.ledger.categories.push({ id: 'synthetic-cat-food', name: 'Lebensmittel', type: 'expense' });
  root.ledger.transactions.push({
    id: 'synthetic-tx-1',
    date: '2026-04-05',
    type: 'expense',
    amountCents: 4500,
    accountId: 'synthetic-account',
    categoryId: 'synthetic-cat-food',
    note: 'Synthetischer Einkauf',
  });
  return root;
};
const syntheticAnnotation = (overrides = {}) => ({
  transactionId: 'synthetic-tx-1',
  costType: 'variable',
  scope: 'private',
  merchant: 'Testmarkt Nord',
  location: 'Musterstadt',
  tags: ['Haushalt', 'Einkauf'],
  note: 'Synthetische Zuordnung',
  ...overrides,
});
const mobile = root => JSON.stringify({ meta: { app: 'CashCount', version: 2 }, ...root.ledger });
const later = () => new Promise(resolve => setImmediate(resolve));

function fixture({ local, remote = null, checkpoint = null }) {
  const files = new Map();
  const disk = { root: copy(local), checkpoint: copy(checkpoint), journal: null };
  const calls = [];
  let serial = 0;
  let failCheckpoint = false;
  const putRemote = (root, file = LEDGER_FILE, revision = 1) => {
    const content = file === LEDGER_FILE ? mobile(root) : JSON.stringify({
      app: 'CashCountBudgetDesktop', version: 1, revision,
      ledgerSha: files.get(LEDGER_FILE)?.sha ?? null, budgetDesktopVersion: 1,
      budget: root.budget, plans: root.plans, goals: root.goals,
      envelopes: root.envelopes, refunds: root.refunds,
      annotations: root.annotations ?? [],
    });
    files.set(file, { sha: `synthetic-sha-${++serial}`, content });
  };
  if (remote) putRemote(remote);
  const request = async (operation, payload) => {
    calls.push({ operation, payload: copy(payload) });
    if (operation === 'loadState') return copy(disk.root);
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    if (operation === 'replaceState' || operation === 'saveState') {
      disk.root = copy(payload.data);
      return { saved: true };
    }
    if (operation === 'loadSyncState') return copy(disk.checkpoint);
    if (operation === 'loadSyncJournal') return copy(disk.journal);
    if (operation === 'beginSyncJournal') { disk.journal = copy(payload.journal); return { saved: true }; }
    if (operation === 'confirmSyncJournal') {
      if (payload.file === 'ledger' && disk.journal?.writesLedger !== true)
        throw new Error('Ungültiges Sync-Journal');
      disk.journal[payload.file === 'ledger' ? 'confirmedLedgerSha' : 'confirmedBudgetSha'] = payload.sha;
      return { saved: true };
    }
    if (operation === 'clearSyncJournal') {
      const journal = disk.journal;
      const point = disk.checkpoint;
      if (!journal?.confirmedBudgetSha || !point || point.pendingBudget ||
          point.budgetSha !== journal.confirmedBudgetSha || point.budgetHash !== journal.budgetHash ||
          point.ledgerHash !== journal.ledgerHash ||
          point.ledgerSha !== (journal.confirmedLedgerSha ?? journal.base.ledgerSha) ||
          point.budgetRevision !== journal.base.budgetRevision + 1)
        throw new Error('Finaler Sync-Checkpoint für Journalabschluss fehlt');
      disk.journal = null;
      return { saved: true };
    }
    if (operation === 'discardSyncJournal') {
      if (!disk.journal || disk.journal.confirmedLedgerSha !== undefined || disk.journal.confirmedBudgetSha !== undefined)
        throw new Error('Sync-Journal kann nicht verworfen werden');
      disk.journal = null;
      return { saved: true };
    }
    if (operation === 'saveSyncState') {
      if (failCheckpoint && payload.state.ledgerHash !== null)
        throw Object.assign(new Error('synthetic checkpoint storage failure'), { code: 'IO' });
      disk.checkpoint = copy(payload.state);
      return { saved: true };
    }
    if (operation === 'github' && payload.action === 'getConfig') return { configured: true, repo: 'synthetic/private' };
    if (operation === 'github' && payload.action === 'read') return copy(files.get(payload.file) ?? { missing: true });
    if (operation === 'github' && payload.action === 'write') {
      const current = files.get(payload.file);
      if ((current?.sha ?? null) !== payload.expectedSha)
        throw Object.assign(new Error('synthetic SHA conflict'), { code: 'GITHUB_CONFLICT' });
      const sha = `synthetic-sha-${++serial}`;
      files.set(payload.file, { sha, content: payload.content });
      return { sha };
    }
    throw new Error(`Unexpected synthetic bridge call: ${operation}`);
  };
  return {
    disk, files, calls, request, putRemote,
    failCheckpoint(value) { failCheckpoint = value; },
    writes() { return calls.filter(call => call.operation === 'github' && call.payload.action === 'write'); },
  };
}

async function mounted(bridge) {
  const { ids, document } = makeDocument();
  globalThis.cashCountNative = { request: bridge.request };
  const app = mountApp(document);
  await settle();
  return { app, ids };
}

async function choose(ids, label) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const action = button(ids.get('sync-decision'), label);
    if (action) { await action.fire('click'); return; }
    await later();
  }
  assert.fail(`Sync choice missing: ${label}`);
}

test('foreign remote SHA after displayed conflict cannot authorize local overwrite', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 101), remote: synthetic('Remote A', 202) });
  try {
    const { app, ids } = await mounted(bridge);
    const run = app.syncNow();
    run.catch(() => {});
    for (let attempt = 0; attempt < 30 && !button(ids.get('sync-decision'), 'Lokale Daten veröffentlichen'); attempt++) await later();
    assert.ok(button(ids.get('sync-decision'), 'Lokale Daten veröffentlichen'));
    bridge.putRemote(synthetic('Remote B', 303));
    const selectedSha = bridge.files.get(LEDGER_FILE).sha;
    await choose(ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run);
    assert.equal(bridge.writes().length, 0, 'a version never shown for selection must not be overwritten');
    assert.equal(bridge.files.get(LEDGER_FILE).sha, selectedSha);
    assert.equal(bridge.disk.root.ledger.accounts[0].startBalanceCents, 101);
  } finally { delete globalThis.cashCountNative; }
});

test('checkpoint storage failure after pull cannot report success; restart inspects moved remote again', async () => {
  const bridge = fixture({ local: createEmptyDesktopData(), remote: synthetic('Remote A', 202) });
  bridge.failCheckpoint(true);
  try {
    const first = await mounted(bridge);
    await assert.rejects(first.app.syncNow(), /checkpoint|speicher/i);
    assert.equal(bridge.disk.root.ledger.accounts[0].startBalanceCents, 202);
    bridge.putRemote(synthetic('Remote B', 303));
    bridge.failCheckpoint(false);
    const readCount = bridge.calls.filter(call => call.operation === 'github' && call.payload.action === 'read').length;
    const restarted = await mounted(bridge);
    const retry = restarted.app.syncNow();
    retry.catch(() => {});
    for (let attempt = 0; attempt < 30 && !button(restarted.ids.get('sync-decision'), 'Abbrechen'); attempt++) await later();
    assert.ok(button(restarted.ids.get('sync-decision'), 'Abbrechen'), 'moved remote needs a fresh decision');
    assert.ok(bridge.calls.filter(call => call.operation === 'github' && call.payload.action === 'read').length > readCount);
    assert.equal(bridge.disk.root.ledger.accounts[0].startBalanceCents, 202);
    assert.equal(bridge.writes().length, 0);
    await choose(restarted.ids, 'Abbrechen');
    await assert.rejects(retry);
  } finally { delete globalThis.cashCountNative; }
});

test('checkpoint storage failure after remote push cannot report success; restart uses current remote', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 101) });
  bridge.failCheckpoint(true);
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow();
    run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /checkpoint|speicher/i);
    assert.ok(bridge.files.has(LEDGER_FILE));
    assert.ok(bridge.files.has(BUDGET_FILE));
    bridge.putRemote(synthetic('Fremd', 303));
    bridge.failCheckpoint(false);
    const before = bridge.writes().length;
    const restarted = await mounted(bridge);
    const retry = restarted.app.syncNow();
    await assert.rejects(retry, /Remote-SHA.*Konflikt/);
    assert.equal(bridge.writes().length, before);
  } finally { delete globalThis.cashCountNative; }
});

test('failed pending checkpoint retries the proven budget only after restart', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 101) });
  let failBudget = true;
  const original = bridge.request;
  bridge.request = async (operation, payload) => {
    if (failBudget && operation === 'github' && payload.action === 'write' && payload.file === BUDGET_FILE) {
      failBudget = false;
      throw Object.assign(new Error('synthetic budget outage'), { code: 'GITHUB_NETWORK' });
    }
    return original(operation, payload);
  };
  bridge.failCheckpoint(true);
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow();
    run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run);
    assert.ok(bridge.files.has(LEDGER_FILE));
    assert.equal(bridge.files.has(BUDGET_FILE), false);
    bridge.failCheckpoint(false);
    const before = bridge.writes().length;
    const restarted = await mounted(bridge);
    const retry = restarted.app.syncNow();
    assert.equal((await retry).status, 'synced');
    assert.equal(bridge.writes().length, before + 1);
    assert.equal(bridge.writes().filter(call => call.payload.file === LEDGER_FILE).length, 1);
    assert.equal(bridge.files.has(BUDGET_FILE), true);
  } finally { delete globalThis.cashCountNative; }
});

test('budget change in the same mount cannot retry under the old intent; final checkpoint failure recovers A', async () => {
  const localA = synthetic('Lokal', 101);
  localA.budget.months.push({ month: '2026-03', limitCents: 10000, categoryLimits: [] });
  const bridge = fixture({ local: localA });
  let failBudget = true;
  const original = bridge.request;
  bridge.request = async (operation, payload) => {
    if (failBudget && operation === 'github' && payload.action === 'write' && payload.file === BUDGET_FILE) {
      failBudget = false;
      throw Object.assign(new Error('synthetic budget outage'), { code: 'GITHUB_NETWORK' });
    }
    return original(operation, payload);
  };
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /Budgetdatei noch ausstehend/);
    const budgetHashA = bridge.disk.journal.budgetHash;
    assert.equal(bridge.disk.journal.candidate.budget.months[0].limitCents, 10000);
    const localB = first.app.store.getData();
    localB.budget.months[0].limitCents = 20000;
    await first.app.store.updateData(localB);
    const before = bridge.writes().length;
    await assert.rejects(first.app.syncNow(), /Sync-Journal|Ursprünglichen Stand/);
    assert.equal(bridge.writes().length, before);
    assert.equal(bridge.disk.checkpoint.pendingBudget, true);
    assert.equal(bridge.disk.journal.budgetHash, budgetHashA);
    assert.equal(bridge.files.has(BUDGET_FILE), false);

    const changedRestart = await mounted(bridge);
    await assert.rejects(changedRestart.app.syncNow(), /Sync-Journal/);
    assert.equal(bridge.writes().length, before);
    await changedRestart.app.store.updateData(localA);
    bridge.failCheckpoint(true);
    await assert.rejects(changedRestart.app.syncNow(), /checkpoint storage failure/);
    assert.equal(bridge.writes().length, before + 1);
    assert.equal(JSON.parse(bridge.files.get(BUDGET_FILE).content).budget.months[0].limitCents, 10000);
    assert.equal(bridge.disk.journal.budgetHash, budgetHashA);
    assert.ok(bridge.disk.journal.confirmedBudgetSha);

    bridge.failCheckpoint(false);
    const finalRestart = await mounted(bridge);
    assert.equal((await finalRestart.app.syncNow()).status, 'synced');
    assert.equal(bridge.writes().length, before + 1);
    assert.equal(bridge.disk.checkpoint.budgetHash, budgetHashA);
    assert.equal(bridge.disk.journal, null);
  } finally { delete globalThis.cashCountNative; }
});

test('incompatible old budget and failed pending save recover by budget-only CAS', async () => {
  const old = synthetic('Alt', 100);
  old.ledger.accounts[0].id = 'old-account';
  old.envelopes.settings = { fundingAccountIds: ['old-account'], overdraft: 'reject' };
  const local = synthetic('Neu', 200);
  local.ledger.accounts[0].id = 'new-account';
  const bridge = fixture({ local, remote: old });
  bridge.putRemote(old, BUDGET_FILE);
  const initialBudgetSha = bridge.files.get(BUDGET_FILE).sha;
  let outage = true;
  const original = bridge.request;
  bridge.request = async (operation, payload) => {
    if (outage && operation === 'github' && payload.action === 'write' && payload.file === BUDGET_FILE) {
      outage = false;
      throw Object.assign(new Error('synthetic outage'), { code: 'GITHUB_NETWORK' });
    }
    return original(operation, payload);
  };
  bridge.failCheckpoint(true);
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run);
    assert.equal(bridge.files.get(BUDGET_FILE).sha, initialBudgetSha);
    assert.ok(bridge.disk.journal.confirmedLedgerSha);
    bridge.failCheckpoint(false);
    const restarted = await mounted(bridge);
    assert.equal((await restarted.app.syncNow()).status, 'synced');
    assert.equal(bridge.writes().filter(call => call.payload.file === LEDGER_FILE).length, 1);
    assert.equal(bridge.writes().filter(call => call.payload.file === BUDGET_FILE).length, 1);
    assert.equal(bridge.writes().find(call => call.payload.file === BUDGET_FILE).payload.expectedSha, initialBudgetSha);
    assert.equal(bridge.disk.journal, null);
  } finally { delete globalThis.cashCountNative; }
});

test('journal begin failure prevents every remote write', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  const original = bridge.request;
  bridge.request = async (operation, payload) => {
    if (operation === 'beginSyncJournal') throw new Error('synthetic journal disk failure');
    return original(operation, payload);
  };
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /journal disk failure/);
    assert.equal(bridge.writes().length, 0);
  } finally { delete globalThis.cashCountNative; }
});

test('unconfirmed intent survives first write failure and retries without premature journal clear', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  let outage = true;
  const original = bridge.request;
  bridge.request = async (operation, payload) => {
    if (outage && operation === 'github' && payload.action === 'write' && payload.file === LEDGER_FILE) {
      outage = false;
      throw Object.assign(new Error('synthetic ledger outage'), { code: 'GITHUB_NETWORK' });
    }
    return original(operation, payload);
  };
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /ledger outage/);
    assert.ok(bridge.disk.journal);
    assert.equal(bridge.disk.journal.confirmedLedgerSha, undefined);
    assert.equal(bridge.writes().length, 0);
    const restarted = await mounted(bridge);
    assert.equal((await restarted.app.syncNow()).status, 'synced');
    assert.equal(bridge.writes().length, 2);
    assert.equal(bridge.disk.journal, null);
    const prematureClear = bridge.calls.findIndex(call => call.operation === 'clearSyncJournal');
    const finalSave = bridge.calls.findLastIndex(call => call.operation === 'saveSyncState' && call.payload.state.budgetSha !== null);
    assert.ok(prematureClear > finalSave);
  } finally { delete globalThis.cashCountNative; }
});

test('unknown journal version blocks writes before inspecting', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  bridge.disk.journal = { version: 2 };
  try {
    const first = await mounted(bridge);
    await assert.rejects(first.app.syncNow(), /Journal-Version/);
    assert.equal(bridge.writes().length, 0);
  } finally { delete globalThis.cashCountNative; }
});

test('confirmed two-file upload completes checkpoint after restart without another write', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  bridge.failCheckpoint(true);
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run);
    assert.ok(bridge.disk.journal.confirmedLedgerSha);
    assert.ok(bridge.disk.journal.confirmedBudgetSha);
    const writes = bridge.writes().length;
    bridge.failCheckpoint(false);
    const restarted = await mounted(bridge);
    assert.equal((await restarted.app.syncNow()).status, 'synced');
    assert.equal(bridge.writes().length, writes);
    assert.equal(bridge.disk.journal, null);
    assert.equal(bridge.disk.checkpoint.budgetSha, bridge.files.get(BUDGET_FILE).sha);
  } finally { delete globalThis.cashCountNative; }
});

for (const changedFile of [LEDGER_FILE, BUDGET_FILE]) {
  test(`foreign ${changedFile} SHA after proven ledger partial blocks automatic retry`, async () => {
    const bridge = fixture({ local: synthetic('Lokal', 100) });
    const original = bridge.request;
    bridge.request = async (operation, payload) => {
      if (operation === 'github' && payload.action === 'write' && payload.file === BUDGET_FILE)
        throw Object.assign(new Error('synthetic outage'), { code: 'GITHUB_NETWORK' });
      return original(operation, payload);
    };
    bridge.failCheckpoint(true);
    try {
      const first = await mounted(bridge);
      const run = first.app.syncNow(); run.catch(() => {});
      await choose(first.ids, 'Lokale Daten veröffentlichen');
      await assert.rejects(run);
      bridge.putRemote(synthetic('Fremd', 999), changedFile);
      bridge.failCheckpoint(false);
      const count = bridge.writes().length;
      const restarted = await mounted(bridge);
      await assert.rejects(restarted.app.syncNow(), /Remote-SHA.*Konflikt/);
      assert.equal(bridge.writes().length, count);
    } finally { delete globalThis.cashCountNative; }
  });
}

test('crash gap after remote ledger write but before journal confirmation grants no ownership', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  const original = bridge.request;
  bridge.request = async (operation, payload) => {
    if (operation === 'confirmSyncJournal' && payload.file === 'ledger') throw new Error('synthetic journal fsync failure');
    return original(operation, payload);
  };
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run);
    assert.ok(bridge.files.has(LEDGER_FILE));
    assert.equal(bridge.disk.journal.confirmedLedgerSha, undefined);
    const count = bridge.writes().length;
    const restarted = await mounted(bridge);
    const retry = restarted.app.syncNow(); retry.catch(() => {});
    for (let attempt = 0; attempt < 30 && !button(restarted.ids.get('sync-decision'), 'Abbrechen'); attempt++) await later();
    assert.ok(button(restarted.ids.get('sync-decision'), 'Abbrechen'), 'unconfirmed crash gap requires explicit decision');
    assert.equal(bridge.disk.journal, null);
    assert.equal(bridge.writes().length, count);
    await choose(restarted.ids, 'Abbrechen');
    await assert.rejects(retry, /abgebrochen/);
    assert.equal(bridge.writes().length, count);
  } finally { delete globalThis.cashCountNative; }
});

test('local conflict resolution with unchanged local ledger sets writesLedger against remote and syncs', async () => {
  const base = synthetic('Basis', 100);
  const bridge = fixture({ local: base, remote: base });
  bridge.putRemote(base, BUDGET_FILE);
  try {
    const first = await mounted(bridge);
    assert.equal((await first.app.syncNow()).status, 'synced');
    // Remote ledger advances while desktop only edits its budget.
    bridge.putRemote(synthetic('Handy-Änderung', 250), LEDGER_FILE);
    const updated = first.app.store.getData();
    updated.budget.months.push({ month: '2026-04', limitCents: 30000, categoryLimits: [] });
    await first.app.store.updateData(updated);
    const resolveRun = first.app.syncNow(); resolveRun.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    assert.equal((await resolveRun).status, 'synced');
    assert.equal(bridge.disk.journal, null);
    assert.equal(JSON.parse(bridge.files.get(LEDGER_FILE).content).accounts[0].startBalanceCents, 100);
    assert.equal(JSON.parse(bridge.files.get(BUDGET_FILE).content).budget.months[0].limitCents, 30000);
  } finally { delete globalThis.cashCountNative; }
});

test('unconfirmed offline outage followed by local edit discards stale intent and syncs latest data', async () => {
  const bridge = fixture({ local: synthetic('Erststand', 100) });
  let outage = true;
  const original = bridge.request;
  bridge.request = async (operation, payload) => {
    if (outage && operation === 'github' && payload.action === 'write') {
      outage = false;
      throw Object.assign(new Error('synthetic offline'), { code: 'GITHUB_NETWORK' });
    }
    return original(operation, payload);
  };
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /offline/);
    assert.ok(bridge.disk.journal);
    assert.equal(bridge.disk.journal.confirmedLedgerSha, undefined);
    const edited = first.app.store.getData();
    edited.ledger.accounts[0].startBalanceCents = 420;
    await first.app.store.updateData(edited);
    const restarted = await mounted(bridge);
    const retry = restarted.app.syncNow(); retry.catch(() => {});
    await choose(restarted.ids, 'Lokale Daten veröffentlichen');
    assert.equal((await retry).status, 'synced');
    assert.equal(bridge.disk.journal, null);
    assert.equal(JSON.parse(bridge.files.get(LEDGER_FILE).content).accounts[0].startBalanceCents, 420);
  } finally { delete globalThis.cashCountNative; }
});

test('conflict resolved locally against identical remote content discards unconfirmed journal cleanly', async () => {
  const same = synthetic('Gleich', 500);
  const bridge = fixture({ local: same, remote: same });
  bridge.putRemote(same, BUDGET_FILE);
  try {
    const first = await mounted(bridge);
    assert.equal((await first.app.syncNow()).status, 'synced');
    bridge.putRemote(same, LEDGER_FILE);
    const before = bridge.writes().length;
    // Force conflict state with identical content via checkpoint hash mismatch.
    bridge.disk.checkpoint.ledgerHash = '0'.repeat(64);
    const resolveRun = first.app.syncNow(); resolveRun.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    assert.equal((await resolveRun).status, 'synced');
    assert.equal(bridge.writes().length, before);
    assert.equal(bridge.disk.journal, null);
  } finally { delete globalThis.cashCountNative; }
});

test('concurrent getSyncStatus during syncNow reports running without resetting journal', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  try {
    const { app, ids } = await mounted(bridge);
    const run = app.syncNow(); run.catch(() => {});
    for (let attempt = 0; attempt < 30 && !button(ids.get('sync-decision'), 'Lokale Daten veröffentlichen'); attempt++) await later();
    const statusDuringSync = await app.getSyncStatus();
    assert.equal(statusDuringSync, 'Synchronisierung läuft; Status danach erneut abfragen.');
    await choose(ids, 'Lokale Daten veröffentlichen');
    assert.equal((await run).status, 'synced');
    assert.equal(bridge.disk.journal, null);
  } finally { delete globalThis.cashCountNative; }
});

test('local annotations-only change pushes only cashcount-budget-desktop.json with writesLedger: false', async () => {
  const base = syntheticWithTransaction('Basis', 150000);
  const bridge = fixture({ local: base, remote: base });
  bridge.putRemote(base, BUDGET_FILE);
  try {
    const { app, ids } = await mounted(bridge);
    assert.equal((await app.syncNow()).status, 'synced');
    const ledgerBefore = copy(bridge.files.get(LEDGER_FILE));
    const budgetBefore = copy(bridge.files.get(BUDGET_FILE));
    const writesBefore = bridge.writes().length;

    const updated = app.store.getData();
    const annotation = syntheticAnnotation();
    updated.annotations.push(annotation);
    await app.store.updateData(updated);

    const pushRun = app.syncNow(); pushRun.catch(() => {});
    await choose(ids, 'Lokale Daten veröffentlichen');
    assert.equal((await pushRun).status, 'synced');

    const beginCalls = bridge.calls.filter(call => call.operation === 'beginSyncJournal');
    assert.equal(beginCalls.length, 1);
    assert.equal(beginCalls[0].payload.journal.writesLedger, false);
    assert.deepEqual(beginCalls[0].payload.journal.candidate.annotations, [annotation]);

    const confirmCalls = bridge.calls.filter(call => call.operation === 'confirmSyncJournal');
    assert.deepEqual(confirmCalls.map(call => call.payload.file), ['budget']);

    const newWrites = bridge.writes().slice(writesBefore);
    assert.deepEqual(newWrites.map(call => call.payload.file), [BUDGET_FILE]);
    assert.equal(newWrites[0].payload.expectedSha, budgetBefore.sha);

    assert.deepEqual(bridge.files.get(LEDGER_FILE), ledgerBefore);
    assert.equal('annotations' in JSON.parse(bridge.files.get(LEDGER_FILE).content), false);

    const remoteBudget = JSON.parse(bridge.files.get(BUDGET_FILE).content);
    assert.equal(remoteBudget.revision, 2);
    assert.equal(remoteBudget.ledgerSha, ledgerBefore.sha);
    assert.deepEqual(remoteBudget.annotations, [annotation]);
    assert.equal(bridge.disk.journal, null);
    assert.equal(bridge.disk.checkpoint.ledgerSha, ledgerBefore.sha);
    assert.equal(bridge.disk.checkpoint.budgetRevision, 2);
  } finally { delete globalThis.cashCountNative; }
});

test('conflict with concurrent remote mobile booking and local annotations reaches dialog and resolves via useRemote without data loss', async () => {
  const base = syntheticWithTransaction('Basis', 150000);
  const syncedAnnotation = syntheticAnnotation({ merchant: 'Sync-Markt', note: 'Synchronisierter Stand' });
  base.annotations.push(syncedAnnotation);
  const bridge = fixture({ local: base, remote: base });
  bridge.putRemote(base, BUDGET_FILE);
  try {
    const { app, ids } = await mounted(bridge);
    assert.equal((await app.syncNow()).status, 'synced');
    const writesBefore = bridge.writes().length;

    const remoteAdvanced = copy(base);
    const mobileBooking = {
      id: 'synthetic-tx-mobile',
      date: '2026-04-08',
      type: 'expense',
      amountCents: 1850,
      accountId: 'synthetic-account',
      categoryId: 'synthetic-cat-food',
      note: 'Handy-Buchung',
    };
    remoteAdvanced.ledger.transactions.push(mobileBooking);
    bridge.putRemote(remoteAdvanced, LEDGER_FILE);

    const locallyEdited = app.store.getData();
    locallyEdited.annotations[0] = syntheticAnnotation({
      merchant: 'Lokaler Markt',
      tags: ['Haushalt', 'Lokal'],
      note: 'Lokale Zuordnung',
    });
    await app.store.updateData(locallyEdited);

    const cancelRun = app.syncNow(); cancelRun.catch(() => {});
    for (let attempt = 0; attempt < 30 && !button(ids.get('sync-decision'), 'Remote-Daten übernehmen'); attempt++) await later();
    assert.ok(button(ids.get('sync-decision'), 'Remote-Daten übernehmen'), 'useRemote choice must be reachable');
    assert.ok(button(ids.get('sync-decision'), 'Lokale Daten veröffentlichen'), 'useLocal choice must be reachable');
    assert.ok(button(ids.get('sync-decision'), 'Abbrechen'), 'cancel choice must be reachable');
    assert.equal(bridge.writes().length, writesBefore);
    await choose(ids, 'Abbrechen');
    await assert.rejects(cancelRun, /abgebrochen/);
    assert.equal(app.store.getData().annotations[0].merchant, 'Lokaler Markt');
    assert.equal(bridge.writes().length, writesBefore);

    const useRemoteRun = app.syncNow(); useRemoteRun.catch(() => {});
    await choose(ids, 'Remote-Daten übernehmen');
    assert.equal((await useRemoteRun).status, 'synced');
    assert.equal(bridge.writes().length, writesBefore);
    assert.equal(bridge.disk.journal, null);

    const merged = app.store.getData();
    assert.deepEqual(merged.ledger.transactions.map(tx => tx.id), ['synthetic-tx-1', 'synthetic-tx-mobile']);
    assert.deepEqual(merged.annotations, [syncedAnnotation]);
    assert.deepEqual(bridge.disk.root.ledger.transactions.map(tx => tx.id), ['synthetic-tx-1', 'synthetic-tx-mobile']);
    assert.deepEqual(bridge.disk.root.annotations, [syncedAnnotation]);
  } finally { delete globalThis.cashCountNative; }
});

test('conflict with concurrent remote mobile booking and local annotations resolves via useLocal preserving annotations', async () => {
  const base = syntheticWithTransaction('Basis', 150000);
  const bridge = fixture({ local: base, remote: base });
  bridge.putRemote(base, BUDGET_FILE);
  try {
    const { app, ids } = await mounted(bridge);
    assert.equal((await app.syncNow()).status, 'synced');

    const remoteAdvanced = copy(base);
    remoteAdvanced.ledger.transactions.push({
      id: 'synthetic-tx-mobile',
      date: '2026-04-08',
      type: 'expense',
      amountCents: 1850,
      accountId: 'synthetic-account',
      categoryId: 'synthetic-cat-food',
      note: 'Handy-Buchung',
    });
    bridge.putRemote(remoteAdvanced, LEDGER_FILE);

    const localAnnotation = syntheticAnnotation({
      costType: 'fixed',
      scope: 'business',
      merchant: 'Büro-Bedarf Test',
      note: 'Lokal priorisierte Zuordnung',
    });
    const locallyEdited = app.store.getData();
    locallyEdited.annotations.push(localAnnotation);
    await app.store.updateData(locallyEdited);

    const useLocalRun = app.syncNow(); useLocalRun.catch(() => {});
    for (let attempt = 0; attempt < 30 && !button(ids.get('sync-decision'), 'Lokale Daten veröffentlichen'); attempt++) await later();
    assert.ok(button(ids.get('sync-decision'), 'Remote-Daten übernehmen'));
    assert.ok(button(ids.get('sync-decision'), 'Lokale Daten veröffentlichen'));
    await choose(ids, 'Lokale Daten veröffentlichen');
    assert.equal((await useLocalRun).status, 'synced');

    const beginCalls = bridge.calls.filter(call => call.operation === 'beginSyncJournal');
    assert.equal(beginCalls.length, 1);
    assert.equal(beginCalls[0].payload.journal.writesLedger, true);
    assert.deepEqual(beginCalls[0].payload.journal.candidate.annotations, [localAnnotation]);

    const remoteLedger = JSON.parse(bridge.files.get(LEDGER_FILE).content);
    assert.deepEqual(remoteLedger.transactions.map(tx => tx.id), ['synthetic-tx-1']);
    assert.equal('annotations' in remoteLedger, false);

    const remoteBudget = JSON.parse(bridge.files.get(BUDGET_FILE).content);
    assert.equal(remoteBudget.revision, 2);
    assert.deepEqual(remoteBudget.annotations, [localAnnotation]);
    assert.deepEqual(app.store.getData().annotations, [localAnnotation]);
    assert.deepEqual(bridge.disk.root.annotations, [localAnnotation]);
    assert.equal(bridge.disk.journal, null);
  } finally { delete globalThis.cashCountNative; }
});

test('offline failure before confirmed remote write after local annotations change discards unconfirmed journal via discardSyncJournal and syncs updated annotations', async () => {
  const base = syntheticWithTransaction('Basis', 150000);
  const bridge = fixture({ local: base, remote: base });
  bridge.putRemote(base, BUDGET_FILE);
  let outage = true;
  const original = bridge.request;
  bridge.request = async (operation, payload) => {
    if (outage && operation === 'github' && payload.action === 'write' && payload.file === BUDGET_FILE) {
      outage = false;
      throw Object.assign(new Error('synthetic offline before budget write'), { code: 'GITHUB_NETWORK' });
    }
    return original(operation, payload);
  };
  try {
    const first = await mounted(bridge);
    assert.equal((await first.app.syncNow()).status, 'synced');
    const ledgerBefore = copy(bridge.files.get(LEDGER_FILE));
    const budgetBefore = copy(bridge.files.get(BUDGET_FILE));

    const firstEdit = first.app.store.getData();
    firstEdit.annotations.push(syntheticAnnotation({ note: 'Erste Zuordnung vor Offline' }));
    await first.app.store.updateData(firstEdit);

    const failedRun = first.app.syncNow(); failedRun.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(failedRun, /offline/);

    assert.ok(bridge.disk.journal);
    assert.equal(bridge.disk.journal.writesLedger, false);
    assert.equal(bridge.disk.journal.confirmedLedgerSha, undefined);
    assert.equal(bridge.disk.journal.confirmedBudgetSha, undefined);
    assert.deepEqual(bridge.files.get(BUDGET_FILE), budgetBefore);
    assert.deepEqual(bridge.files.get(LEDGER_FILE), ledgerBefore);

    const secondAnnotation = syntheticAnnotation({
      merchant: 'Testmarkt Süd',
      tags: ['Haushalt', 'Aktualisiert'],
      note: 'Aktualisierte Zuordnung nach Offline',
    });
    const secondEdit = first.app.store.getData();
    secondEdit.annotations[0] = secondAnnotation;
    await first.app.store.updateData(secondEdit);

    const restarted = await mounted(bridge);
    const retryRun = restarted.app.syncNow(); retryRun.catch(() => {});
    await choose(restarted.ids, 'Lokale Daten veröffentlichen');
    assert.equal((await retryRun).status, 'synced');

    assert.equal(bridge.calls.filter(call => call.operation === 'discardSyncJournal').length, 1);
    const discardIdx = bridge.calls.findIndex(call => call.operation === 'discardSyncJournal');
    const secondBeginIdx = bridge.calls.findLastIndex(call => call.operation === 'beginSyncJournal');
    assert.ok(discardIdx !== -1 && secondBeginIdx > discardIdx);
    assert.equal(bridge.calls[secondBeginIdx].payload.journal.writesLedger, false);
    assert.equal(bridge.disk.journal, null);
    assert.deepEqual(bridge.files.get(LEDGER_FILE), ledgerBefore);
    assert.deepEqual(JSON.parse(bridge.files.get(BUDGET_FILE).content).annotations, [secondAnnotation]);
    assert.deepEqual(restarted.app.store.getData().annotations, [secondAnnotation]);
    assert.deepEqual(bridge.disk.root.annotations, [secondAnnotation]);
  } finally { delete globalThis.cashCountNative; }
});

test('conflict with concurrently changed remote and local annotations reaches dialog and useLocal writes budget only with writesLedger: false', async () => {
  const base = syntheticWithTransaction('Basis', 150000);
  const bridge = fixture({ local: base, remote: base });
  bridge.putRemote(base, BUDGET_FILE, 1);
  try {
    const { app, ids } = await mounted(bridge);
    assert.equal((await app.syncNow()).status, 'synced');
    const ledgerBefore = copy(bridge.files.get(LEDGER_FILE));
    const writesBefore = bridge.writes().length;

    const remoteEdited = copy(base);
    remoteEdited.annotations.push(syntheticAnnotation({ merchant: 'Zweitgerät-Markt', note: 'Remote-Zuordnung' }));
    bridge.putRemote(remoteEdited, BUDGET_FILE, 2);
    const remoteBudgetSha = bridge.files.get(BUDGET_FILE).sha;

    const localAnnotation = syntheticAnnotation({ merchant: 'Erstgerät-Markt', note: 'Lokale Zuordnung' });
    const localEdited = app.store.getData();
    localEdited.annotations.push(localAnnotation);
    await app.store.updateData(localEdited);

    const resolveRun = app.syncNow(); resolveRun.catch(() => {});
    for (let attempt = 0; attempt < 30 && !button(ids.get('sync-decision'), 'Lokale Daten veröffentlichen'); attempt++) await later();
    assert.ok(button(ids.get('sync-decision'), 'Remote-Daten übernehmen'));
    assert.ok(button(ids.get('sync-decision'), 'Lokale Daten veröffentlichen'));
    await choose(ids, 'Lokale Daten veröffentlichen');
    assert.equal((await resolveRun).status, 'synced');

    const beginCalls = bridge.calls.filter(call => call.operation === 'beginSyncJournal');
    assert.equal(beginCalls.length, 1);
    assert.equal(beginCalls[0].payload.journal.writesLedger, false);
    assert.deepEqual(beginCalls[0].payload.journal.candidate.annotations, [localAnnotation]);

    const newWrites = bridge.writes().slice(writesBefore);
    assert.deepEqual(newWrites.map(call => call.payload.file), [BUDGET_FILE]);
    assert.equal(newWrites[0].payload.expectedSha, remoteBudgetSha);
    assert.deepEqual(bridge.files.get(LEDGER_FILE), ledgerBefore);

    const finalBudget = JSON.parse(bridge.files.get(BUDGET_FILE).content);
    assert.equal(finalBudget.revision, 3);
    assert.deepEqual(finalBudget.annotations, [localAnnotation]);
    assert.equal(bridge.disk.journal, null);
  } finally { delete globalThis.cashCountNative; }
});

test('crash before confirmSyncJournal on annotations-only budget write discards unconfirmed journal via discardSyncJournal and recovers cleanly', async () => {
  const base = syntheticWithTransaction('Basis', 150000);
  const bridge = fixture({ local: base, remote: base });
  bridge.putRemote(base, BUDGET_FILE);
  let failConfirm = true;
  const original = bridge.request;
  bridge.request = async (operation, payload) => {
    if (failConfirm && operation === 'confirmSyncJournal' && payload.file === 'budget') {
      failConfirm = false;
      throw new Error('synthetic journal fsync failure');
    }
    return original(operation, payload);
  };
  try {
    const first = await mounted(bridge);
    assert.equal((await first.app.syncNow()).status, 'synced');
    const ledgerBefore = copy(bridge.files.get(LEDGER_FILE));

    const annotation = syntheticAnnotation({ note: 'Crash vor Journal-Bestätigung' });
    const edited = first.app.store.getData();
    edited.annotations.push(annotation);
    await first.app.store.updateData(edited);

    const crashedRun = first.app.syncNow(); crashedRun.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(crashedRun, /journal fsync failure/);

    assert.ok(bridge.disk.journal);
    assert.equal(bridge.disk.journal.writesLedger, false);
    assert.equal(bridge.disk.journal.confirmedLedgerSha, undefined);
    assert.equal(bridge.disk.journal.confirmedBudgetSha, undefined);
    const writesAfterCrash = bridge.writes().length;

    const restarted = await mounted(bridge);
    assert.equal((await restarted.app.syncNow()).status, 'synced');

    assert.equal(bridge.calls.filter(call => call.operation === 'discardSyncJournal').length, 1);
    assert.equal(bridge.writes().length, writesAfterCrash);
    assert.equal(bridge.disk.journal, null);
    assert.deepEqual(bridge.files.get(LEDGER_FILE), ledgerBefore);
    assert.deepEqual(JSON.parse(bridge.files.get(BUDGET_FILE).content).annotations, [annotation]);
    assert.deepEqual(restarted.app.store.getData().annotations, [annotation]);
    assert.equal(bridge.disk.checkpoint.budgetSha, bridge.files.get(BUDGET_FILE).sha);
    assert.equal(bridge.disk.checkpoint.budgetRevision, 2);
  } finally { delete globalThis.cashCountNative; }
});
