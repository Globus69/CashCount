// Regressionstests zu den Sync-Befunden 3, 6 und 7 (Review HEAD d5875a1).
// Ausschließlich synthetische Daten und eine Fake-Bridge mit den nativen Journalregeln;
// keine echten Profile, Token oder Repositories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDesktopData } from '../../core/model.mjs';
import { LEDGER_FILE, BUDGET_FILE } from '../../core/sync.mjs';
import { mountApp } from '../../ui/main.mjs';
import { makeDocument, button, settle, descendants } from '../acceptance/test-dom.mjs';

const copy = value => structuredClone(value);
const synthetic = (name, cents) => {
  const root = createEmptyDesktopData();
  root.ledger.accounts.push({ id: 'synthetic-account', name, startBalanceCents: cents });
  return root;
};
const mobile = root => JSON.stringify({ meta: { app: 'CashCount', version: 2 }, ...root.ledger });
// Wartet in echter Zeit: die Sync-Ablaeufe brauchen unter Last deutlich mehr als ein paar
// Event-Loop-Ticks, bevor die Entscheidung im Bild steht.
const waitFor = async (predicate, timeoutMs = 5000) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const hit = predicate();
    if (hit) return hit;
    if (Date.now() >= deadline) return null;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
};
const networkError = message => Object.assign(new Error(message), { code: 'GITHUB_NETWORK' });

// Fake-Bridge: bildet confirm/clear/discard wie Storage.swift nach (siehe sync-recovery-boundaries).
function fixture({ local, remote = null, checkpoint = null }) {
  const files = new Map();
  const disk = { root: copy(local), checkpoint: copy(checkpoint), journal: null };
  const calls = [];
  let serial = 0;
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
    if (operation === 'replaceState' || operation === 'saveState') { disk.root = copy(payload.data); return { saved: true }; }
    if (operation === 'loadSyncState') return copy(disk.checkpoint);
    if (operation === 'loadSyncJournal') return copy(disk.journal);
    if (operation === 'beginSyncJournal') { disk.journal = copy(payload.journal); return { saved: true }; }
    if (operation === 'confirmSyncJournal') {
      if (payload.file === 'ledger' && disk.journal?.writesLedger !== true) throw new Error('Ungültiges Sync-Journal');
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
    if (operation === 'saveSyncState') { disk.checkpoint = copy(payload.state); return { saved: true }; }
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
    writes() { return calls.filter(call => call.operation === 'github' && call.payload.action === 'write'); },
  };
}

// Greift in einzelne Remote-Writes ein; `before`/`after` bekommen Datei und Aufrufnummer je Datei.
function intercept(bridge, { failWrite = () => null, afterWrite = () => {} }) {
  const original = bridge.request;
  const counts = new Map();
  bridge.request = async (operation, payload) => {
    if (operation === 'github' && payload.action === 'write') {
      const n = (counts.get(payload.file) ?? 0) + 1;
      counts.set(payload.file, n);
      const error = failWrite(payload.file, n);
      if (error) throw error;
      const result = await original(operation, payload);
      afterWrite(payload.file, n);
      return result;
    }
    return original(operation, payload);
  };
}

async function mounted(bridge) {
  const { ids, document } = makeDocument();
  globalThis.cashCountNative = { request: bridge.request };
  globalThis.document = document;
  const app = mountApp(document);
  await settle();
  return { app, ids, document };
}
const cleanup = () => { delete globalThis.cashCountNative; delete globalThis.document; };

async function waitForButton(ids, label) {
  return waitFor(() => button(ids.get('sync-decision'), label));
}
async function choose(ids, label) {
  const action = await waitForButton(ids, label);
  assert.ok(action, `Sync choice missing: ${label}`);
  await action.fire('click');
}
const dialogLabels = ids => descendants(ids.get('sync-decision')).filter(node => node.tagName === 'button').map(node => node.textContent);

// ---------------------------------------------------------------- Befund 3
test('F3: network failure before any confirmed write, then phone write → conflict dialog offers remote adoption and ends synced', async () => {
  const phone = synthetic('Handy-Stand', 777);
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  intercept(bridge, { failWrite: (file, n) => file === LEDGER_FILE && n === 1 ? networkError('synthetic outage') : null });
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /synthetic outage/);
    assert.ok(bridge.disk.journal, 'unconfirmed journal stays after the outage');
    assert.equal(bridge.disk.journal.confirmedLedgerSha, undefined);
    assert.equal(bridge.writes().length, 0, 'the failed attempt never reached the remote');

    // The phone publishes after the desktop journal began (CAS-conflict class).
    bridge.putRemote(phone, LEDGER_FILE);
    bridge.putRemote(phone, BUDGET_FILE);
    const phoneLedgerSha = bridge.files.get(LEDGER_FILE).sha;

    const retry = first.app.syncNow(); retry.catch(() => {});
    const remoteButton = await waitForButton(first.ids, 'Remote-Daten übernehmen');
    assert.ok(remoteButton, `conflict dialog must be reachable; got ${JSON.stringify(dialogLabels(first.ids))}`);
    assert.ok(button(first.ids.get('sync-decision'), 'Lokale Daten veröffentlichen'));
    assert.ok(button(first.ids.get('sync-decision'), 'Abbrechen'));
    assert.equal(bridge.disk.journal, null, 'stale unconfirmed intent is discarded before the dialog');
    assert.equal(bridge.writes().length, 0, 'no remote write while deciding');
    await remoteButton.fire('click');

    const result = await retry;
    assert.equal(result.status, 'synced');
    assert.equal(bridge.disk.journal, null);
    assert.equal(bridge.disk.root.ledger.accounts[0].startBalanceCents, 777);
    assert.equal(bridge.disk.root.ledger.accounts[0].name, 'Handy-Stand');
    assert.equal(bridge.files.get(LEDGER_FILE).sha, phoneLedgerSha);
    assert.equal(bridge.writes().length, 0, 'adopting remote writes nothing to GitHub');
    assert.equal(bridge.disk.checkpoint.ledgerSha, phoneLedgerSha);
    assert.equal(bridge.disk.checkpoint.pendingBudget, undefined);
    assert.equal(await first.app.getSyncStatus(), 'Lokale und entfernte Daten stimmen überein.');
  } finally { cleanup(); }
});

test('F3: same recovery after an app restart (fresh mount) reaches the dialog with remote adoption', async () => {
  const phone = synthetic('Handy-Stand', 888);
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  intercept(bridge, { failWrite: (file, n) => file === LEDGER_FILE && n === 1 ? networkError('synthetic outage') : null });
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run);
    bridge.putRemote(phone, LEDGER_FILE);
    bridge.putRemote(phone, BUDGET_FILE);

    const restarted = await mounted(bridge);
    const retry = restarted.app.syncNow(); retry.catch(() => {});
    await choose(restarted.ids, 'Remote-Daten übernehmen');
    assert.equal((await retry).status, 'synced');
    assert.equal(bridge.disk.journal, null);
    assert.equal(bridge.disk.root.ledger.accounts[0].startBalanceCents, 888);
    assert.equal(bridge.writes().length, 0);
  } finally { cleanup(); }
});

test('F3: GITHUB_CONFLICT on the first write discards the unconfirmed journal at once; next sync reaches the dialog and adopts remote', async () => {
  const phone = synthetic('Handy-Stand', 555);
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  // Phone publishes between the desktop's remote read and its write → CAS rejection, zero own writes.
  intercept(bridge, {});
  const original = bridge.request;
  let raced = false;
  bridge.request = async (operation, payload) => {
    if (!raced && operation === 'github' && payload.action === 'write' && payload.file === LEDGER_FILE) {
      raced = true;
      bridge.putRemote(phone, LEDGER_FILE);
      bridge.putRemote(phone, BUDGET_FILE);
    }
    return original(operation, payload);
  };
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run);
    assert.equal(raced, true);
    assert.equal(bridge.writes().length, 1, 'only the rejected attempt reached the bridge');
    const phoneSha = bridge.files.get(LEDGER_FILE).sha;
    assert.equal(JSON.parse(bridge.files.get(LEDGER_FILE).content).accounts[0].startBalanceCents, 555, 'phone ledger not overwritten');
    assert.equal(bridge.disk.journal, null, 'a rejected CAS write proves no ownership; journal is discarded');
    assert.ok(bridge.calls.some(call => call.operation === 'discardSyncJournal'));
    assert.equal(bridge.disk.root.ledger.accounts[0].startBalanceCents, 100, 'local data untouched');

    const retry = first.app.syncNow(); retry.catch(() => {});
    await choose(first.ids, 'Remote-Daten übernehmen');
    assert.equal((await retry).status, 'synced');
    assert.equal(bridge.disk.root.ledger.accounts[0].startBalanceCents, 555);
    assert.equal(bridge.disk.journal, null);
    assert.equal(bridge.writes().length, 1, 'no further write after the rejected attempt');
    assert.equal(bridge.files.get(LEDGER_FILE).sha, phoneSha);
  } finally { cleanup(); }
});

test('F3: unconfirmed journal whose remote file changed only in budget revision (same SHA) is discarded, no write, status not blocked', async () => {
  const base = synthetic('Basis', 100);
  const bridge = fixture({ local: base, remote: base });
  bridge.putRemote(base, BUDGET_FILE);
  intercept(bridge, { failWrite: (file, n) => file === BUDGET_FILE && n === 1 ? networkError('synthetic outage') : null });
  try {
    const first = await mounted(bridge);
    assert.equal((await first.app.syncNow()).status, 'synced');
    const edited = first.app.store.getData();
    edited.budget.months.push({ month: '2026-05', limitCents: 12000, categoryLimits: [] });
    await first.app.store.updateData(edited);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /synthetic outage/);
    assert.ok(bridge.disk.journal, 'unconfirmed journal open');
    assert.equal(bridge.disk.journal.confirmedBudgetSha, undefined);
    const writesBefore = bridge.writes().length;

    // Same SHA, but the stored budget revision differs from the journal base (core/main.mjs revision check).
    const budgetFile = bridge.files.get(BUDGET_FILE);
    const tampered = JSON.parse(budgetFile.content);
    tampered.revision += 5;
    bridge.files.set(BUDGET_FILE, { sha: budgetFile.sha, content: JSON.stringify(tampered) });

    const restarted = await mounted(bridge);
    const retry = restarted.app.syncNow(); retry.catch(() => {});
    const decision = await waitForButton(restarted.ids, 'Abbrechen');
    assert.ok(decision, 'recovery must not stay blocked; a regular decision is offered');
    assert.equal(bridge.disk.journal, null, 'revision mismatch without confirmation discards the intent');
    assert.ok(bridge.calls.some(call => call.operation === 'discardSyncJournal'));
    assert.equal(bridge.writes().length, writesBefore, 'no write during recovery');
    await decision.fire('click');
    await assert.rejects(retry, /abgebrochen/);
    assert.equal(bridge.writes().length, writesBefore);
  } finally { cleanup(); }
});

// ---------------------------------------------------------------- Befund 6
const STATUS = {
  partial: 'Teilabschluss: Budgetdatei ausstehend; erneute Synchronisierung möglich.',
  interrupted: 'Unterbrochene Synchronisierung: noch keine Datei bestätigt übertragen; erneute Synchronisierung möglich.',
  conflict: 'Konflikt: lokale und entfernte Änderungen müssen ausdrücklich geprüft werden.',
  noRemote: 'Noch kein Remote-Ledger vorhanden.',
  both: 'Lokale und entfernte Änderungen vorhanden.',
  local: 'Lokale Änderungen warten auf Veröffentlichung.',
  remote: 'Entfernte Änderungen warten auf Übernahme.',
  synced: 'Lokale und entfernte Daten stimmen überein.',
};

async function syncedPair() {
  const base = synthetic('Basis', 100);
  const bridge = fixture({ local: base, remote: base });
  bridge.putRemote(base, BUDGET_FILE);
  const mount = await mounted(bridge);
  assert.equal((await mount.app.syncNow()).status, 'synced');
  return { bridge, ...mount };
}

test('F6: getSyncStatus after ledger confirmed but budget write failed reports Teilabschluss', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  intercept(bridge, { failWrite: file => file === BUDGET_FILE ? networkError('synthetic budget outage') : null });
  try {
    const { app, ids } = await mounted(bridge);
    const run = app.syncNow(); run.catch(() => {});
    await choose(ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /Budgetdatei noch ausstehend/);
    assert.ok(bridge.disk.journal.confirmedLedgerSha, 'journal carries the confirmed ledger write');
    assert.equal(bridge.disk.checkpoint.pendingBudget, true);
    assert.equal(await app.getSyncStatus(), STATUS.partial);
    const restarted = await mounted(bridge);
    assert.equal(await restarted.app.getSyncStatus(), STATUS.partial, 'also after a restart');
  } finally { cleanup(); }
});

test('F6: getSyncStatus with an open journal without any confirmed write reports Unterbrochene Synchronisierung, not Teilabschluss', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  intercept(bridge, { failWrite: (file, n) => file === LEDGER_FILE && n === 1 ? networkError('synthetic outage') : null });
  try {
    const { app, ids } = await mounted(bridge);
    const run = app.syncNow(); run.catch(() => {});
    await choose(ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /synthetic outage/);
    assert.ok(bridge.disk.journal);
    assert.equal(bridge.disk.journal.confirmedLedgerSha, undefined);
    assert.equal(bridge.disk.journal.confirmedBudgetSha, undefined);
    const status = await app.getSyncStatus();
    assert.equal(status, STATUS.interrupted);
    assert.notEqual(status, STATUS.partial);
    assert.ok(bridge.disk.journal, 'status query must not discard or clear the journal');
    assert.equal(bridge.writes().length, 0);
  } finally { cleanup(); }
});

test('F6: getSyncStatus without journal covers synced, local, remote, both, conflict and no-remote states', async () => {
  const { bridge, app } = await syncedPair();
  try {
    assert.equal(await app.getSyncStatus(), STATUS.synced);

    const local = app.store.getData();
    local.ledger.accounts[0].startBalanceCents = 150;
    await app.store.updateData(local);
    assert.equal(await app.getSyncStatus(), STATUS.local);

    bridge.putRemote(synthetic('Handy', 999), LEDGER_FILE);
    const status = await app.getSyncStatus();
    assert.equal(status, STATUS.conflict, 'local and remote changed against the checkpoint');
    assert.equal(bridge.disk.journal, null);
    assert.equal(bridge.writes().length, 0, 'status queries never write');
  } finally { cleanup(); }
});

test('F6: getSyncStatus reports remote-only changes and missing remote ledger', async () => {
  const { bridge, app } = await syncedPair();
  try {
    bridge.putRemote(synthetic('Handy', 321), LEDGER_FILE);
    assert.equal(await app.getSyncStatus(), STATUS.remote);
  } finally { cleanup(); }
  const empty = fixture({ local: synthetic('Lokal', 100) });
  try {
    const { app: fresh } = await mounted(empty);
    assert.equal(await fresh.getSyncStatus(), STATUS.noRemote);
    assert.equal(empty.disk.journal, null);
    assert.equal(empty.writes().length, 0);
  } finally { cleanup(); }
});

test('F6: Teilabschluss text from getSyncStatus is visible in the settings screen, not the fallback', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  intercept(bridge, { failWrite: file => file === BUDGET_FILE ? networkError('synthetic budget outage') : null });
  try {
    const { app, ids } = await mounted(bridge);
    const run = app.syncNow(); run.catch(() => {});
    await choose(ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /Budgetdatei noch ausstehend/);
    app.select('settings');
    await settle(); await settle();
    const view = ids.get('view');
    const statusButton = button(view, 'Sync-Status abrufen');
    assert.ok(statusButton, 'settings screen offers the status query');
    await statusButton.fire('click');
    // Die Statusabfrage läuft über echte asynchrone Abläufe; unter Last reichen feste settle()-Zyklen nicht.
    const paragraphs = () => descendants(view).filter(node => node.tagName === 'p').map(node => node.textContent);
    for (let i = 0; i < 200 && paragraphs().includes('Sync-Status: Noch nicht abgefragt.'); i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    await settle();
    const lines = paragraphs();
    assert.ok(lines.includes(`Sync-Status: ${STATUS.partial}`), `status line missing; got ${JSON.stringify(lines.filter(l => l.includes('Sync')))}`);
    assert.ok(!lines.some(line => /nicht verfügbar/.test(line)), 'fallback text must not replace the partial state');
  } finally { cleanup(); }
});

// ---------------------------------------------------------------- Befund 7
const raceOnBudgetWrite = (bridge, phone) => intercept(bridge, {
  afterWrite: (file, n) => {
    if (file === BUDGET_FILE && n === 1) { bridge.putRemote(phone, LEDGER_FILE); }
  },
});

test('F7: remote moves after the successful budget write → message names the unconfirmed re-check, not a pending budget file', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  raceOnBudgetWrite(bridge, synthetic('Handy-Race', 4242));
  try {
    const { app, ids } = await mounted(bridge);
    const run = app.syncNow(); run.catch(() => {});
    await choose(ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, error => {
      assert.match(error.message, /Remote-Abgleich danach unbestätigt/);
      assert.doesNotMatch(error.message, /Budgetdatei noch ausstehend/);
      return true;
    });
    assert.equal(bridge.writes().length, 2, 'ledger + budget were written exactly once');
    assert.ok(bridge.disk.checkpoint, 'checkpoint of the written state is stored');
    assert.equal(bridge.disk.checkpoint.pendingBudget, undefined, 'budget is not pending');
    assert.equal(bridge.disk.checkpoint.budgetSha, bridge.files.get(BUDGET_FILE).sha, 'checkpoint holds the written budget SHA');
    assert.equal(bridge.disk.journal, null, 'confirmed budget closes the journal via finishJournal');
    assert.ok(bridge.calls.some(call => call.operation === 'clearSyncJournal'));
    assert.equal(bridge.disk.root.ledger.accounts[0].startBalanceCents, 100, 'local data kept');
  } finally { cleanup(); }
});

test('F7: next sync after the post-write race adopts the foreign ledger instead of overwriting it', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  raceOnBudgetWrite(bridge, synthetic('Handy-Race', 4242));
  try {
    const { app, ids } = await mounted(bridge);
    const run = app.syncNow(); run.catch(() => {});
    await choose(ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /Remote-Abgleich danach unbestätigt/);
    const writes = bridge.writes().length;
    const foreignSha = bridge.files.get(LEDGER_FILE).sha;
    // Local is unchanged against the stored checkpoint, so the foreign ledger is adopted without overwriting it.
    assert.equal(await app.getSyncStatus(), STATUS.remote);
    assert.equal((await app.syncNow()).status, 'synced');
    assert.equal(bridge.writes().length, writes, 'the foreign ledger is never overwritten');
    assert.equal(bridge.files.get(LEDGER_FILE).sha, foreignSha);
    assert.equal(bridge.disk.root.ledger.accounts[0].startBalanceCents, 4242);
  } finally { cleanup(); }
});

test('F7: budget-only upload (annotations path) followed by a foreign remote move reports the unconfirmed re-check and closes the journal', async () => {
  const base = synthetic('Basis', 100);
  const bridge = fixture({ local: base, remote: base });
  bridge.putRemote(base, BUDGET_FILE);
  raceOnBudgetWrite(bridge, synthetic('Handy-Race', 4242));
  try {
    const { app, ids } = await mounted(bridge);
    // The first run is a plain adoption of identical data; then the budget changes locally.
    assert.equal((await app.syncNow()).status, 'synced');
    const edited = app.store.getData();
    edited.budget.months.push({ month: '2026-06', limitCents: 9900, categoryLimits: [] });
    await app.store.updateData(edited);
    const run = app.syncNow(); run.catch(() => {});
    await choose(ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, error => {
      assert.match(error.message, /Remote-Abgleich danach unbestätigt/);
      assert.doesNotMatch(error.message, /Budgetdatei noch ausstehend/);
      return true;
    });
    assert.equal(bridge.writes().length, 1, 'budget file only; ledger untouched');
    assert.equal(bridge.writes()[0].payload.file, BUDGET_FILE);
    assert.equal(bridge.disk.journal, null);
    assert.equal(bridge.disk.checkpoint.pendingBudget, undefined);
  } finally { cleanup(); }
});

test('F7: pending-budget retry whose post-write check races reports the unconfirmed re-check and closes the journal', async () => {
  const bridge = fixture({ local: synthetic('Lokal', 100) });
  let budgetOutage = true;
  intercept(bridge, {
    failWrite: (file, n) => {
      if (file === BUDGET_FILE && budgetOutage) { budgetOutage = false; return networkError('synthetic budget outage'); }
      return null;
    },
    afterWrite: (file, n) => { if (file === BUDGET_FILE) bridge.putRemote(synthetic('Handy-Race', 4242), LEDGER_FILE); },
  });
  try {
    const first = await mounted(bridge);
    const run = first.app.syncNow(); run.catch(() => {});
    await choose(first.ids, 'Lokale Daten veröffentlichen');
    await assert.rejects(run, /Budgetdatei noch ausstehend/, 'first run: genuinely pending budget file');
    assert.equal(bridge.disk.checkpoint.pendingBudget, true);
    assert.ok(bridge.disk.journal.confirmedLedgerSha);

    const retry = first.app.syncNow();
    await assert.rejects(retry, error => {
      assert.match(error.message, /Remote-Abgleich danach unbestätigt/);
      assert.doesNotMatch(error.message, /Budgetdatei noch ausstehend/);
      return true;
    });
    assert.equal(bridge.disk.checkpoint.pendingBudget, undefined);
    assert.equal(bridge.disk.journal, null, 'confirmed budget write closes the journal');
    assert.equal(bridge.writes().filter(call => call.payload.file === LEDGER_FILE).length, 1, 'ledger not rewritten');
  } finally { cleanup(); }
});
