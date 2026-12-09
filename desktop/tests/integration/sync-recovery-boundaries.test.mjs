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
const mobile = root => JSON.stringify({ meta: { app: 'CashCount', version: 2 }, ...root.ledger });
const later = () => new Promise(resolve => setImmediate(resolve));

function fixture({ local, remote = null, checkpoint = null }) {
  const files = new Map();
  const disk = { root: copy(local), checkpoint: copy(checkpoint), journal: null };
  const calls = [];
  let serial = 0;
  let failCheckpoint = false;
  const putRemote = (root, file = LEDGER_FILE) => {
    const content = file === LEDGER_FILE ? mobile(root) : JSON.stringify({
      app: 'CashCountBudgetDesktop', version: 1, revision: 1,
      ledgerSha: files.get(LEDGER_FILE)?.sha ?? null, budgetDesktopVersion: 1,
      budget: root.budget, plans: root.plans, goals: root.goals,
      envelopes: root.envelopes, refunds: root.refunds,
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
