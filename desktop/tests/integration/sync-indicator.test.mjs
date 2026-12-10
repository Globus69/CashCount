import test from 'node:test';
import assert from 'node:assert/strict';
import { mountApp } from '../../ui/main.mjs';
import { localSyncHashes } from '../../core/sync-pending.mjs';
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
  const names = ['navigation', 'view', 'page-title', 'storage-status', 'notice', 'sync-decision', 'main', 'brand-mark'];
  const ids = new Map(names.map(id => [id, new Element('div')]));
  return { ids, root: { getElementById: id => ids.get(id), createElement: tag => new Element(tag) } };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

// Wartet, bis die Shell den Ladevorgang abgeschlossen hat (Laden … / Fehler).
async function settle(ui) {
  for (let attempt = 0; attempt < 200; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 1));
    const text = ui.ids.get('storage-status').textContent;
    if (text !== 'Laden …' && ui.ids.get('brand-mark').dataset.state) return text;
  }
  throw new Error('Die Shell wurde nicht fertig geladen.');
}

function withAccount() {
  const data = createEmptyDesktopData();
  data.ledger.accounts.push({ id: 'synthetic', name: 'Testkonto', startBalanceCents: 5000 });
  return data;
}

async function mountShell(request) {
  const ui = fakeRoot();
  globalThis.document = ui.root;
  globalThis.cashCountNative = { request };
  const app = mountApp(ui.root);
  await settle(ui);
  return { ui, app };
}

test('lokale Eingabe meldet in der Kopfzeile, dass ein Sync noetig ist', async () => {
  let disk = withAccount();
  const { ui, app } = await mountShell(async (operation, payload) => {
    if (operation === 'loadState') return disk;
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    if (operation === 'saveState') { disk = payload.data; return { saved: true }; }
    if (operation === 'loadSyncState') return null;
    if (operation === 'github' && payload.action === 'getConfig') return { configured: false, repo: null };
    throw new Error(`Unerwarteter Aufruf: ${operation}`);
  });
  try {
    assert.equal(ui.ids.get('storage-status').textContent, 'Lokal geladen');
    assert.equal(ui.ids.get('storage-status').dataset.kind, 'ready');
    assert.equal(ui.ids.get('brand-mark').dataset.state, 'unknown');
    assert.match(ui.ids.get('brand-mark').attributes['aria-label'], /unbekannt/);

    const next = app.store.getData();
    next.ledger.accounts.push({ id: 'neu', name: 'Neues Konto', startBalanceCents: 100 });
    await app.updateData(next);

    assert.equal(ui.ids.get('storage-status').dataset.kind, 'pending');
    assert.match(ui.ids.get('storage-status').textContent, /Lokal gespeichert/);
    assert.match(ui.ids.get('storage-status').textContent, /Sync nötig/);
    assert.equal(ui.ids.get('brand-mark').dataset.state, 'pending');
    assert.match(ui.ids.get('brand-mark').attributes['aria-label'], /Sync nötig/);
  } finally {
    delete globalThis.cashCountNative;
    delete globalThis.document;
  }
});

test('unveraenderte Daten loesen keinen Sync-Hinweis aus', async () => {
  const disk = withAccount();
  const { ui, app } = await mountShell(async (operation) => {
    if (operation === 'loadState') return disk;
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    if (operation === 'saveState') return { saved: true };
    if (operation === 'loadSyncState') return null;
    if (operation === 'github') return { configured: false, repo: null };
    throw new Error(`Unerwarteter Aufruf: ${operation}`);
  });
  try {
    await app.updateData(app.store.getData());
    assert.equal(ui.ids.get('storage-status').dataset.kind, 'ready');
    assert.doesNotMatch(ui.ids.get('storage-status').textContent, /Sync nötig/);
  } finally {
    delete globalThis.cashCountNative;
    delete globalThis.document;
  }
});

test('bekannter veroeffentlichter Stand ohne Abweichung meldet Synchronisiert', async () => {
  const disk = withAccount();
  const hashes = await localSyncHashes(disk);
  const { ui } = await mountShell(async (operation) => {
    if (operation === 'loadState') return disk;
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    if (operation === 'loadSyncState') return { version: 1, ledgerSha: 'a'.repeat(40), budgetSha: 'b'.repeat(40),
      ledgerHash: hashes.ledgerHash, budgetHash: hashes.budgetHash, budgetRevision: 1 };
    throw new Error(`Unerwarteter Aufruf: ${operation}`);
  });
  try {
    assert.equal(ui.ids.get('storage-status').textContent, 'Synchronisiert');
    assert.equal(ui.ids.get('storage-status').dataset.kind, 'synced');
    assert.equal(ui.ids.get('brand-mark').dataset.state, 'synced');
    assert.match(ui.ids.get('brand-mark').attributes['aria-label'], /Synchronisiert/);
  } finally {
    delete globalThis.cashCountNative;
    delete globalThis.document;
  }
});

test('abweichender veroeffentlichter Stand meldet beim Start einen noetigen Sync', async () => {
  const disk = withAccount();
  const { ui } = await mountShell(async (operation) => {
    if (operation === 'loadState') return disk;
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    if (operation === 'loadSyncState') return { version: 1, ledgerSha: 'a'.repeat(40), budgetSha: 'b'.repeat(40),
      ledgerHash: 'c'.repeat(64), budgetHash: 'd'.repeat(64), budgetRevision: 1 };
    throw new Error(`Unerwarteter Aufruf: ${operation}`);
  });
  try {
    assert.equal(ui.ids.get('storage-status').dataset.kind, 'pending');
    assert.match(ui.ids.get('storage-status').textContent, /Sync nötig/);
    assert.equal(ui.ids.get('brand-mark').dataset.state, 'pending');
  } finally {
    delete globalThis.cashCountNative;
    delete globalThis.document;
  }
});

test('nach dem Verbinden mit dem Repository wird der bekannte Stand uebernommen', async () => {
  const disk = withAccount();
  let connected = false;
  const { ui, app } = await mountShell(async (operation) => {
    if (operation === 'loadState') return disk;
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    if (operation === 'loadSyncState') return connected
      ? { version: 1, ledgerSha: 'a'.repeat(40), budgetSha: 'b'.repeat(40), ledgerHash: 'e'.repeat(64), budgetHash: 'f'.repeat(64), budgetRevision: 1 }
      : null;
    if (operation === 'loadSyncJournal') return null;
    if (operation === 'github') return { configured: connected, repo: connected ? 'synthetic/private' : null };
    throw new Error(`Unerwarteter Aufruf: ${operation}`);
  });
  try {
    assert.equal(ui.ids.get('storage-status').dataset.kind, 'ready');
    connected = true;
    await app.refreshSyncState();
    assert.equal(ui.ids.get('storage-status').dataset.kind, 'pending');
    assert.match(ui.ids.get('storage-status').textContent, /Sync nötig/);
    assert.equal(ui.ids.get('brand-mark').dataset.state, 'pending');
  } finally {
    delete globalThis.cashCountNative;
    delete globalThis.document;
  }
});
