import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppStore, localToday, mountApp } from '../../ui/main.mjs';
import { hasNativeBridge, nativeRequest } from '../../ui/native-bridge.mjs';
import { createEmptyDesktopData } from '../../core/model.mjs';

function fakeRoot() {
  class Element {
    constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.listeners = {}; this.hidden = false; }
    set textContent(value) { this.value = String(value); this.children = []; }
    get textContent() { return this.value || this.children.map(child => child.textContent).join(''); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; this.value = ''; }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    removeEventListener(type, handler) { if (this.listeners[type] === handler) delete this.listeners[type]; }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    querySelectorAll(tag) { return this.children.filter(child => child.tagName === tag); }
    querySelector(tag) { return this.querySelectorAll(tag)[0]; }
    focus() {}
  }
  const ids = new Map(['navigation', 'view', 'page-title', 'storage-status', 'notice', 'sync-decision', 'main'].map(id => [id, new Element('div')]));
  return { ids, root: { getElementById: id => ids.get(id), createElement: tag => new Element(tag) } };
}

test('native bridge is mandatory and the day uses the local calendar', async () => {
  assert.equal(hasNativeBridge({}), false);
  await assert.rejects(nativeRequest('loadState', null, {}), { code: 'NATIVE_UNAVAILABLE' });
  assert.equal(localToday(new Date(2026, 2, 9, 23, 45)), '2026-03-09');
});

test('first load creates a truly empty root without inventing existing accounts', async () => {
  const operations = [];
  const store = createAppStore(async (operation, payload) => {
    operations.push([operation, payload]);
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    return null;
  });
  const data = await store.load();
  assert.equal(store.wasMissing, true);
  assert.deepEqual(data, createEmptyDesktopData());
  assert.deepEqual(operations, [['loadState', null], ['loadAccountConfig', null]]);
  data.ledger.accounts.push({ id: 'fake', name: 'Falsch', startBalanceCents: 0 });
  assert.equal(store.getData().ledger.accounts.length, 0);
});

test('invalid and failed writes roll back; a confirmed save publishes one canonical snapshot', async () => {
  const calls = [];
  let fail = true;
  const store = createAppStore(async (operation, payload) => {
    calls.push(operation);
    if (operation === 'loadState') return createEmptyDesktopData();
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    if (fail) throw Object.assign(new Error('Datenträger voll'), { code: 'IO' });
    assert.equal(payload.data.budgetDesktopVersion, 1);
    return { saved: true };
  });
  await store.load();
  const updates = [];
  const unsubscribe = store.subscribe(data => updates.push(data));
  const invalid = store.getData();
  invalid.budgetDesktopVersion = 2;
  await assert.rejects(store.updateData(invalid));
  assert.deepEqual(calls, ['loadState', 'loadAccountConfig']);
  const proposed = store.getData();
  proposed.ledger.accounts.push({ id: 'synthetic', name: 'Testkonto', startBalanceCents: 12345 });
  await assert.rejects(store.updateData(proposed), /Datenträger voll/);
  assert.equal(store.getData().ledger.accounts.length, 0);
  assert.equal(updates.length, 0);
  fail = false;
  const saved = await store.updateData(proposed);
  assert.equal(saved.ledger.accounts[0].startBalanceCents, 12345);
  assert.equal(store.wasMissing, false);
  assert.equal(updates.length, 1);
  saved.ledger.accounts[0].name = 'Mutiert';
  assert.equal(store.getData().ledger.accounts[0].name, 'Testkonto');
  unsubscribe();
});

test('stale full-root edits cannot silently replace a newer save', async () => {
  const store = createAppStore(async operation => operation === 'loadState' ? createEmptyDesktopData() : operation === 'loadAccountConfig' ? { additionalAccounts: [] } : { saved: true });
  await store.load();
  const first = store.getData();
  const stale = store.getData();
  first.budget.months.push({ month: '2026-03', limitCents: 50000, categoryLimits: [] });
  await store.updateData(first);
  stale.budget.months.push({ month: '2026-04', limitCents: 10000, categoryLimits: [] });
  await assert.rejects(store.updateData(stale), { code: 'STALE_SNAPSHOT' });
  assert.equal(store.getData().budget.months.length, 1);
});

test('import replacement uses native backup path and keeps memory unchanged on backup failure', async () => {
  const operations = [];
  let fail = true;
  const store = createAppStore(async (operation, payload) => {
    operations.push(operation);
    if (operation === 'loadState') return createEmptyDesktopData();
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    if (operation === 'replaceState') {
      if (fail) throw new Error('Sicherung fehlgeschlagen');
      return { saved: true };
    }
    throw new Error(`Unerwartet: ${operation}`);
  });
  await store.load();
  const initialRevision = store.revision;
  const imported = store.getData();
  imported.ledger.accounts.push({ id: 'synthetic', name: 'Synthetisch', startBalanceCents: 42 });
  await assert.rejects(store.updateData(imported, { reason: 'import', createBackup: true, allowReplace: true }), /Sicherung fehlgeschlagen/);
  assert.equal(store.revision, initialRevision);
  assert.equal(store.getData().ledger.accounts.length, 0);
  fail = false;
  await store.updateData(imported, { reason: 'import', createBackup: true, allowReplace: true });
  assert.deepEqual(operations, ['loadState', 'loadAccountConfig', 'replaceState', 'replaceState']);
});

test('startup adds only explicitly configured accounts once and saves before publishing', async () => {
  let disk = createEmptyDesktopData();
  const operations = [];
  const request = async (operation, payload) => {
    operations.push(operation);
    if (operation === 'loadState') return disk;
    if (operation === 'loadAccountConfig') return { additionalAccounts: [{ id: 'extra', name: 'Zusatz', startBalanceCents: -123 }] };
    if (operation === 'saveState') { disk = payload.data; return { saved: true }; }
  };
  const first = createAppStore(request);
  await first.load();
  assert.equal(first.getData().ledger.accounts[0].startBalanceCents, -123);
  const second = createAppStore(request);
  await second.load();
  assert.deepEqual(second.getData().ledger.accounts, first.getData().ledger.accounts);
  assert.deepEqual(operations, ['loadState', 'loadAccountConfig', 'saveState', 'loadState', 'loadAccountConfig']);
});

test('a screen render error cannot turn a confirmed native save into a failed save', async () => {
  const errors = [];
  const store = createAppStore(async operation => operation === 'loadState' ? createEmptyDesktopData() : operation === 'loadAccountConfig' ? { additionalAccounts: [] } : { saved: true }, error => errors.push(error.message));
  await store.load();
  store.subscribe(() => { throw new Error('Renderfehler'); });
  const next = store.getData();
  next.budget.months.push({ month: '2026-03', limitCents: 50000, categoryLimits: [] });
  const saved = await store.updateData(next);
  assert.equal(saved.budget.months.length, 1);
  assert.deepEqual(errors, ['Renderfehler']);
});

test('all six screen modules expose a mount function', async () => {
  for (const name of ['budgets', 'goals', 'planning', 'envelopes', 'refunds', 'settings']) {
    const module = await import(`../../ui/${name}-ui.mjs`);
    assert.equal(typeof module.mount, 'function', `${name} mount`);
  }
});

test('empty first start pulls a synthetic mobile ledger through the native sync bridge', async () => {
  const { root, ids } = fakeRoot();
  const ledger = { meta: { app: 'CashCount', version: 2 }, ...createEmptyDesktopData().ledger };
  ledger.accounts.push({ id: 'synthetic', name: 'Testkonto', startBalanceCents: 5000 });
  const calls = [];
  globalThis.cashCountNative = { request: async (operation, payload) => {
    calls.push([operation, payload]);
    if (operation === 'loadState') return null;
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    if (operation === 'replaceState') return { saved: true };
    if (operation === 'loadSyncState') return null;
    if (operation === 'saveSyncState') return { saved: true };
    if (operation === 'github' && payload.action === 'getConfig') return { configured: true, repo: 'synthetic/private' };
    if (operation === 'github' && payload.action === 'read') return payload.file === 'cashcount-data.json'
      ? { sha: 'synthetic-sha', content: JSON.stringify(ledger) } : null;
    throw new Error('Unbekannter Testaufruf');
  } };
  try {
    const app = mountApp(root);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(app.store.wasMissing, true);
    assert.match(ids.get('view').textContent, /Noch keine Desktop-Daten/);
    const result = await app.syncNow();
    assert.equal(result.status, 'synced');
    assert.equal(app.store.getData().ledger.accounts[0].name, 'Testkonto');
    assert.equal(calls.filter(([operation]) => operation === 'replaceState').length, 1);
    assert.equal(calls.filter(([operation]) => operation === 'saveSyncState').length, 1);
    assert.equal(calls.filter(([operation, payload]) => operation === 'github' && payload.action === 'write').length, 0);
  } finally {
    delete globalThis.cashCountNative;
  }
});

test('partial remote upload stores a separate retry checkpoint and never reports success', async () => {
  const { root, ids } = fakeRoot();
  const local = createEmptyDesktopData();
  local.ledger.accounts.push({ id: 'synthetic', name: 'Testkonto', startBalanceCents: 5000 });
  let ledgerFile = null;
  let budgetFile = null;
  let savedSyncState = null;
  let failBudget = true;
  let ledgerWrites = 0;
  globalThis.cashCountNative = { request: async (operation, payload) => {
    if (operation === 'loadState') return local;
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    if (operation === 'loadSyncState') return savedSyncState;
    if (operation === 'saveSyncState') { savedSyncState = payload.state; return { saved: true }; }
    if (operation === 'github' && payload.action === 'getConfig') return { configured: true, repo: 'synthetic/private' };
    if (operation === 'github' && payload.action === 'read') return payload.file === 'cashcount-data.json' ? ledgerFile : budgetFile;
    if (operation === 'github' && payload.action === 'write') {
      if (payload.file === 'cashcount-data.json') {
        ledgerWrites++;
        ledgerFile = { sha: 'synthetic-sha', content: payload.content };
        return { sha: 'synthetic-sha' };
      }
      if (failBudget) throw Object.assign(new Error('Budgetdatei nicht gespeichert'), { code: 'GITHUB_NETWORK' });
      budgetFile = { sha: 'synthetic-budget-sha', content: payload.content };
      return { sha: 'synthetic-budget-sha' };
    }
    throw new Error('Unbekannter Testaufruf');
  } };
  try {
    const app = mountApp(root);
    await new Promise(resolve => setImmediate(resolve));
    const run = app.syncNow();
    run.catch(() => {});
    let actions;
    for (let attempt = 0; attempt < 20 && !actions; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5));
      actions = ids.get('sync-decision').children.find(child => child.className === 'state-actions');
    }
    assert.ok(actions);
    const publish = actions.children.find(child => child.textContent === 'Lokale Daten veröffentlichen');
    assert.ok(publish);
    publish.listeners.click();
    await assert.rejects(run, /Budgetdatei noch ausstehend/);
    assert.equal(savedSyncState.pendingBudget, true);
    assert.notEqual(savedSyncState.budgetHash, 'cashcount-pending-budget-v1');
    assert.equal(savedSyncState.ledgerSha, 'synthetic-sha');
    assert.equal(ids.get('sync-decision').hidden, true);
    failBudget = false;
    const restarted = fakeRoot();
    const retryApp = mountApp(restarted.root);
    await new Promise(resolve => setImmediate(resolve));
    const retry = retryApp.syncNow();
    retry.catch(() => {});
    let retryActions;
    for (let attempt = 0; attempt < 20 && !retryActions; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5));
      retryActions = restarted.ids.get('sync-decision').children.find(child => child.className === 'state-actions');
    }
    assert.ok(retryActions);
    retryActions.children.find(child => child.textContent === 'Lokale Daten veröffentlichen').listeners.click();
    assert.equal((await retry).status, 'synced');
    assert.equal(ledgerWrites, 1);
    assert.ok(budgetFile);
    assert.equal(savedSyncState.pendingBudget, undefined);
  } finally {
    delete globalThis.cashCountNative;
  }
});
