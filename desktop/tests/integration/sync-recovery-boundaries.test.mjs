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
  const disk = { root: copy(local), checkpoint: copy(checkpoint) };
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
    retry.catch(() => {});
    for (let attempt = 0; attempt < 30 && !button(restarted.ids.get('sync-decision'), 'Abbrechen'); attempt++) await later();
    assert.ok(button(restarted.ids.get('sync-decision'), 'Abbrechen'), 'moved remote needs a fresh decision');
    assert.equal(bridge.writes().length, before);
    await choose(restarted.ids, 'Abbrechen');
    await assert.rejects(retry);
    assert.equal(bridge.writes().length, before);
  } finally { delete globalThis.cashCountNative; }
});

test('failed pending checkpoint stays incomplete across restart and never silently reuses old SHA', async () => {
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
    retry.catch(() => {});
    await assert.rejects(retry);
    assert.equal(bridge.writes().length, before);
    assert.equal(bridge.files.has(BUDGET_FILE), false);
  } finally { delete globalThis.cashCountNative; }
});
