import test from 'node:test';
import assert from 'node:assert/strict';
import { mount } from '../ui/settings-ui.mjs';
import { desktopSnapshot } from './integration/fixtures.mjs';

class Node {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.listeners = {}; this.value = ''; this.checked = false; this.disabled = false; this.textContent = ''; this.files = []; }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  setAttribute(name, value) { this[name] = value; }
  async fire(name) { await this.listeners[name]?.({ preventDefault() {} }); }
}
const all = (root, tag) => [root, ...root.children.flatMap(child => all(child, tag))].filter(node => node.tagName === tag);
const button = (root, text) => all(root, 'button').find(node => node.textContent === text);

test('import requires validated preview and explicit confirmation; failure preserves state', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); let data = desktopSnapshot(); let saves = 0; let options;
  const ctx = { getData: () => data, updateData: async (next, supplied) => { saves++; options = supplied; data = next; return next; }, today: () => '2026-03-15', notify() {}, nativeRequest: async () => ({ additionalAccounts: [] }), subscribe: () => () => {} };
  const cleanup = mount(root, ctx);
  await Promise.resolve();
  let file = all(root, 'input').find(node => node.type === 'file');
  file.files = [{ size: 20, text: async () => '{"meta":{"app":"CashCount","version":1}}' }];
  await file.fire('change');
  assert.equal(saves, 0);
  assert.equal(button(root, 'Geprüftes Backup importieren'), undefined);
  file = all(root, 'input').find(node => node.type === 'file');
  const backup = { meta: { app: 'CashCountDesktop', version: 1 }, data: desktopSnapshot() };
  backup.data.ledger.accounts[0].name = 'Synthetisch geändert';
  file.files = [{ size: 500, text: async () => JSON.stringify(backup) }];
  await file.fire('change');
  let importButton = button(root, 'Geprüftes Backup importieren');
  assert.equal(importButton.disabled, true);
  assert.equal(saves, 0);
  const checkbox = all(root, 'input').find(node => node.type === 'checkbox'); checkbox.checked = true; await checkbox.fire('change');
  importButton = button(root, 'Geprüftes Backup importieren'); await importButton.fire('click');
  assert.equal(saves, 1);
  assert.deepEqual(options, { reason: 'import', createBackup: true, allowReplace: true });
  assert.equal(data.ledger.accounts[0].name, 'Synthetisch geändert');
  cleanup();
});

test('missing native account bridge is visible and no config save occurs', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); const messages = [];
  const ctx = { getData: desktopSnapshot, updateData: async () => { throw new Error('unexpected'); }, today: () => '2026-03-15', notify: m => messages.push(m), subscribe: () => () => {} };
  mount(root, ctx); await Promise.resolve(); await Promise.resolve();
  assert.match(messages.join(' '), /Native Bridge fehlt: loadAccountConfig/);
  assert.equal(button(root, 'Kontenkonfiguration prüfen und speichern').disabled, true);
});

test('invalid additional account config never reaches native save', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); const calls = [];
  const ctx = { getData: desktopSnapshot, updateData: async () => { throw new Error('unexpected'); }, today: () => '2026-03-15', notify() {},
    nativeRequest: async (operation, payload) => { calls.push({ operation, payload }); return { additionalAccounts: [] }; }, subscribe: () => () => {} };
  mount(root, ctx); await new Promise(resolve => setImmediate(resolve));
  const editor = all(root, 'textarea')[0];
  editor.value = JSON.stringify({ additionalAccounts: [{ id: 'new-id', name: 'Test Giro', startBalanceCents: 0 }] });
  await editor.fire('input');
  await button(root, 'Kontenkonfiguration prüfen und speichern').fire('click');
  assert.deepEqual(calls.map(call => call.operation), ['loadAccountConfig']);
});

test('legacy backup with broken references is rejected before updateData', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); let saves = 0;
  const ctx = { getData: desktopSnapshot, updateData: async () => { saves++; }, today: () => '2026-03-15', notify() {},
    nativeRequest: async () => ({ additionalAccounts: [] }), subscribe: () => () => {} };
  mount(root, ctx); await Promise.resolve();
  const snap = desktopSnapshot();
  snap.ledger.transactions[0].accountId = 'missing';
  const legacy = { meta: { app: 'CashCount', version: 2 }, ...snap.ledger };
  const file = all(root, 'input').find(node => node.type === 'file');
  file.files = [{ size: 500, text: async () => JSON.stringify(legacy) }];
  await file.fire('change');
  assert.equal(saves, 0);
  assert.equal(button(root, 'Geprüftes Backup importieren'), undefined);
});

test('sync partial is shown as incomplete and token only crosses configure bridge', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); const calls = [];
  const ctx = { getData: desktopSnapshot, updateData: async () => {}, today: () => '2026-03-15', notify() {},
    nativeRequest: async (operation, payload) => { calls.push({ operation, payload }); return operation === 'loadAccountConfig' ? { additionalAccounts: [] } : { configured: true }; },
    syncNow: async () => ({ status: 'partial' }), subscribe: () => () => {} };
  mount(root, ctx); await new Promise(resolve => setImmediate(resolve));
  const form = all(root, 'form')[0]; const inputs = all(form, 'input');
  inputs[0].value = 'synthetic/private'; inputs[1].value = 'synthetic-token';
  await form.fire('submit'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(inputs[1].value, '');
  assert.deepEqual(calls.find(call => call.operation === 'github')?.payload, { action: 'configure', repo: 'synthetic/private', token: 'synthetic-token' });
  await button(root, 'Jetzt synchronisieren').fire('click'); await new Promise(resolve => setImmediate(resolve));
  assert.match(all(root, 'p').map(node => node.textContent).join(' '), /Teilabschluss/);
});

test('native load uses null and confirmed config save adds account without editing existing ledger records', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); const calls = []; const notices = [];
  let data = desktopSnapshot(); const originalAccounts = structuredClone(data.ledger.accounts);
  const ctx = { getData: () => structuredClone(data), updateData: async next => { data = next; return next; },
    today: () => '2026-03-15', notify: (...args) => notices.push(args),
    nativeRequest: async (operation, payload) => {
      calls.push({ operation, payload });
      return operation === 'loadAccountConfig' ? { additionalAccounts: [] } : { saved: true };
    }, subscribe: () => () => {} };
  mount(root, ctx); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [{ operation: 'loadAccountConfig', payload: null }]);
  const editor = all(root, 'textarea')[0];
  editor.value = JSON.stringify({ additionalAccounts: [{ id: 'desktop-extra', name: 'Freiwillig', startBalanceCents: -123 }] });
  await editor.fire('input');
  await button(root, 'Kontenkonfiguration prüfen und speichern').fire('click');
  assert.equal(calls[1].operation, 'saveAccountConfig');
  assert.deepEqual(data.ledger.accounts.slice(0, originalAccounts.length), originalAccounts);
  assert.equal(data.ledger.accounts.at(-1).id, 'desktop-extra');
  assert.equal(data.ledger.accounts.at(-1).startBalanceCents, -123);
  assert.match(notices.at(-1)[0], /übernommen/);
});

test('failed account state save keeps native config available and reports no success', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); const notices = []; const calls = [];
  const data = desktopSnapshot(); const original = structuredClone(data);
  const ctx = { getData: () => structuredClone(data), updateData: async () => { throw new Error('Synthetischer Speicherfehler'); },
    today: () => '2026-03-15', notify: (...args) => notices.push(args),
    nativeRequest: async (operation, payload) => { calls.push({ operation, payload }); return operation === 'loadAccountConfig' ? { additionalAccounts: [] } : { saved: true }; },
    subscribe: () => () => {} };
  mount(root, ctx); await new Promise(resolve => setImmediate(resolve));
  const editor = all(root, 'textarea')[0];
  editor.value = JSON.stringify({ additionalAccounts: [{ id: 'new-desktop', name: 'Neues Konto', startBalanceCents: 0 }] });
  await editor.fire('input');
  await button(root, 'Kontenkonfiguration prüfen und speichern').fire('click');
  assert.deepEqual(data, original);
  assert.equal(calls.filter(call => call.operation === 'saveAccountConfig').length, 1);
  assert.equal(button(root, 'Kontenkonfiguration prüfen und speichern').disabled, false);
  assert.match(all(root, 'textarea')[0].value, /new-desktop/);
  assert.equal(notices.at(-1)[1], 'error');
  assert.match(notices.at(-1)[0], /Kontenkonfiguration gesichert; Desktop-Kontoübernahme fehlgeschlagen/);
  assert.doesNotMatch(notices.map(item => item[0]).join(' '), /gespeichert und Desktop-Konten übernommen/);
});

test('sync UI only marks confirmed statuses successful and never prints result fields', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); const notices = []; let result = { status: 'conflict', token: 'SECRET-SYNTHETIC' };
  const ctx = { getData: desktopSnapshot, updateData: async () => {}, today: () => '2026-03-15',
    notify: (...args) => notices.push(args), nativeRequest: async operation => operation === 'loadAccountConfig' ? { additionalAccounts: [] } : { configured: true },
    getSyncStatus: async () => ({ token: 'SECRET-SYNTHETIC' }), syncNow: async () => result, subscribe: () => () => {} };
  mount(root, ctx); await new Promise(resolve => setImmediate(resolve));
  for (const [status, success] of [['conflict', false], ['partial', false], ['cancelled', false], ['unknown', false], ['pulled', false], ['synced', true]]) {
    result = { status, token: 'SECRET-SYNTHETIC', message: 'SECRET-SYNTHETIC' };
    await button(root, 'Jetzt synchronisieren').fire('click'); await new Promise(resolve => setImmediate(resolve));
    assert.equal(notices.at(-1)[1] === 'info', success);
    assert.equal(/Synchronisierung abgeschlossen/.test(notices.at(-1)[0]), success);
  }
  await button(root, 'Sync-Status abrufen').fire('click'); await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(all(root, 'p').map(node => node.textContent).join(' '), /SECRET-SYNTHETIC|\"token\"/);
});

const inputAfter = (root, labelText) => all(root, 'label').find(node => node.textContent === labelText)?.children.find(node => node.tagName === 'input');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('new account form saves UUID and euro cents while preserving original ledger bytes', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); let data = desktopSnapshot();
  const original = JSON.stringify(data.ledger);
  const calls = [];
  const ctx = { getData: () => structuredClone(data), updateData: async next => { data = next; return next; }, today: () => '2026-03-15', notify() {},
    nativeRequest: async (operation, payload) => { calls.push({ operation, payload }); return operation === 'loadAccountConfig' ? { additionalAccounts: [] } : { saved: true }; }, subscribe: () => () => {} };
  mount(root, ctx); await tick();
  const name = inputAfter(root, 'Neuer Kontoname '), euro = inputAfter(root, 'Startwert in Euro '), id = inputAfter(root, 'Konto-ID ');
  assert.match(id.value, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  name.value = 'Privates Sparkonto'; await name.fire('input');
  euro.value = '-12,34'; await euro.fire('input');
  await button(root, 'Neues Konto anlegen').fire('click');
  assert.equal(data.ledger.accounts.at(-1).startBalanceCents, -1234);
  assert.equal(data.ledger.accounts.at(-1).id, id.value);
  assert.equal(JSON.stringify({ ...data.ledger, accounts: data.ledger.accounts.slice(0, -1) }), original);
  assert.deepEqual(calls.at(-1).payload.config.additionalAccounts[0], { id: id.value, name: 'Privates Sparkonto', startBalanceCents: -1234 });
  assert.match(all(root, 'textarea')[0].value, /Privates Sparkonto/);
});

test('duplicate account name and invalid euro preserve draft without native save', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); const calls = [];
  const ctx = { getData: desktopSnapshot, updateData: async () => { throw new Error('unexpected'); }, today: () => '2026-03-15', notify() {},
    nativeRequest: async (operation, payload) => { calls.push({ operation, payload }); return { additionalAccounts: [] }; }, subscribe: () => () => {} };
  mount(root, ctx); await tick();
  const name = inputAfter(root, 'Neuer Kontoname '), euro = inputAfter(root, 'Startwert in Euro ');
  name.value = desktopSnapshot().ledger.accounts[0].name; await name.fire('input');
  euro.value = '1,00'; await euro.fire('input');
  await button(root, 'Neues Konto anlegen').fire('click');
  assert.equal(inputAfter(root, 'Neuer Kontoname ').value, name.value);
  assert.match(all(root, 'p').map(node => node.textContent).join(' '), /Kontoname/);
  assert.equal(calls.filter(call => call.operation === 'saveAccountConfig').length, 0);
  const changed = inputAfter(root, 'Neuer Kontoname '); changed.value = 'Einzigartig'; await changed.fire('input');
  const badEuro = inputAfter(root, 'Startwert in Euro '); badEuro.value = '1,234'; await badEuro.fire('input');
  await button(root, 'Neues Konto anlegen').fire('click');
  assert.equal(inputAfter(root, 'Startwert in Euro ').value, '1,234');
  assert.match(all(root, 'p').map(node => node.textContent).join(' '), /Startwert/);
  assert.equal(calls.filter(call => call.operation === 'saveAccountConfig').length, 0);
});

test('blank config loads empty and repository draft survives status while token stays out of export', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); const calls = [];
  const ctx = { getData: desktopSnapshot, updateData: async () => {}, today: () => '2026-03-15', notify() {},
    nativeRequest: async (operation, payload) => { calls.push({ operation, payload }); return operation === 'loadAccountConfig' ? { additionalAccounts: [] } : { exported: true }; },
    getSyncStatus: async () => 'Lokale und entfernte Daten stimmen überein.', subscribe: () => () => {} };
  mount(root, ctx); await tick();
  assert.deepEqual(JSON.parse(all(root, 'textarea')[0].value), { additionalAccounts: [] });
  const repo = inputAfter(root, 'Repository '), token = inputAfter(root, 'GitHub-Token ');
  repo.value = 'synthetic/private'; await repo.fire('input'); token.value = 'synthetic-secret';
  await button(root, 'Sync-Status abrufen').fire('click'); await tick();
  assert.equal(inputAfter(root, 'Repository ').value, 'synthetic/private');
  assert.equal(inputAfter(root, 'GitHub-Token ').value, '');
  await button(root, 'Desktop-Backup als JSON exportieren').fire('click');
  assert.doesNotMatch(JSON.stringify(calls.find(call => call.operation === 'exportBackup')), /synthetic-secret|synthetic\/private/);
});

test('new account native failure keeps form draft and does not claim success', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); const notices = []; let writes = 0;
  const ctx = { getData: desktopSnapshot, updateData: async () => { writes++; }, today: () => '2026-03-15', notify: (...args) => notices.push(args),
    nativeRequest: async operation => operation === 'loadAccountConfig' ? { additionalAccounts: [] } : Promise.reject(new Error('synthetic native failure')),
    subscribe: () => () => {} };
  mount(root, ctx); await tick();
  const name = inputAfter(root, 'Neuer Kontoname '), euro = inputAfter(root, 'Startwert in Euro ');
  name.value = 'Entwurf'; await name.fire('input'); euro.value = '2,50'; await euro.fire('input');
  await button(root, 'Neues Konto anlegen').fire('click');
  assert.equal(inputAfter(root, 'Neuer Kontoname ').value, 'Entwurf');
  assert.equal(inputAfter(root, 'Startwert in Euro ').value, '2,50');
  assert.equal(writes, 0);
  assert.equal(notices.at(-1)[1], 'error');
  assert.doesNotMatch(notices.map(item => item[0]).join(' '), /angelegt und gespeichert/);
});

test('sync error replaces earlier success status and failed config retains token only in input closure', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node(); let failSync = false;
  const ctx = { getData: desktopSnapshot, updateData: async () => {}, today: () => '2026-03-15', notify() {},
    nativeRequest: async operation => operation === 'loadAccountConfig' ? { additionalAccounts: [] } : Promise.reject(new Error('synthetic auth failure')),
    syncNow: async () => failSync ? Promise.reject(new Error('partial')) : { status: 'synced' }, subscribe: () => () => {} };
  const cleanup = mount(root, ctx); await tick();
  await button(root, 'Jetzt synchronisieren').fire('click'); await tick();
  failSync = true; await button(root, 'Jetzt synchronisieren').fire('click'); await tick();
  assert.match(all(root, 'p').map(node => node.textContent).join(' '), /Sync-Status: Synchronisierung unvollständig/);
  const form = all(root, 'form')[0]; const repo = inputAfter(form, 'Repository '), token = inputAfter(form, 'GitHub-Token ');
  repo.value = 'synthetic/private'; await repo.fire('input'); token.value = 'synthetic-secret'; await token.fire('input');
  await form.fire('submit'); await tick();
  assert.equal(inputAfter(root, 'Repository ').value, 'synthetic/private');
  assert.equal(inputAfter(root, 'GitHub-Token ').value, 'synthetic-secret');
  assert.doesNotMatch(all(root, 'p').map(node => node.textContent).join(' '), /synthetic-secret/);
  cleanup(); assert.equal(root.children.length, 0);
});

test('sync status displays partial and interrupted journal descriptions instead of fallback', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node();
  const statuses = [
    'Teilabschluss: Budgetdatei ausstehend; erneute Synchronisierung möglich.',
    'Unterbrochene Synchronisierung: noch keine Datei bestätigt übertragen; erneute Synchronisierung möglich.',
    'Synchronisierung läuft; Status danach erneut abfragen.',
  ];
  let index = 0;
  const ctx = { getData: desktopSnapshot, updateData: async () => {}, today: () => '2026-03-15', notify() {},
    nativeRequest: async () => ({ additionalAccounts: [] }),
    getSyncStatus: async () => statuses[index++], subscribe: () => () => {} };
  const cleanup = mount(root, ctx); await tick();
  for (const expected of statuses) {
    await button(root, 'Sync-Status abrufen').fire('click'); await tick();
    const statusLine = all(root, 'p').map(node => node.textContent).find(text => text.startsWith('Sync-Status: '));
    assert.equal(statusLine, `Sync-Status: ${expected}`);
  }
  cleanup();
});

test('selected backup file name and inline parse error remain visible in import section', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node();
  const ctx = { getData: desktopSnapshot, updateData: async () => {}, today: () => '2026-03-15', notify() {},
    nativeRequest: async () => ({ additionalAccounts: [] }), subscribe: () => () => {} };
  const cleanup = mount(root, ctx); await tick();
  const badFile = all(root, 'input').find(node => node.type === 'file');
  badFile.files = [{ name: 'alt-export.json', size: 20, text: async () => '{"meta":{"app":"CashCount","version":1}}' }];
  await badFile.fire('change');
  const paragraphsBad = all(root, 'p').map(node => node.textContent).join(' ');
  assert.match(paragraphsBad, /Ausgewählte Datei: alt-export\.json/);
  assert.match(paragraphsBad, /Ausgewählte Datei: alt-export\.json Nicht unterstütztes Backup\. Erwartet wird CashCount v2 oder CashCount Desktop v1\./);
  const goodFile = all(root, 'input').find(node => node.type === 'file');
  const backup = { meta: { app: 'CashCountDesktop', version: 1 }, data: desktopSnapshot() };
  goodFile.files = [{ name: 'gueltig.json', size: 500, text: async () => JSON.stringify(backup) }];
  await goodFile.fire('change');
  const paragraphsGood = all(root, 'p').map(node => node.textContent).join(' ');
  assert.match(paragraphsGood, /Ausgewählte Datei: gueltig\.json/);
  assert.match(paragraphsGood, /Importvorschau \(CashCount Desktop v1\)/);
  cleanup();
});

test('help buttons appear on each setting option and toggle inline help cleanly', async () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node();
  let saves = 0;
  const ctx = { getData: desktopSnapshot, updateData: async () => { saves++; }, today: () => '2026-03-15', notify() {},
    nativeRequest: async () => ({ additionalAccounts: [] }), subscribe: () => () => {} };
  const cleanup = mount(root, ctx); await tick();
  const helpButtons = all(root, 'button').filter(node => node.textContent === '? Hilfe');
  assert.equal(helpButtons.length, 10);
  for (const btn of helpButtons) {
    assert.equal(btn['aria-expanded'], 'false');
    assert.match(btn['aria-label'], /^Hilfe zu /);
  }
  await helpButtons[0].fire('click');
  const openBoxes = all(root, 'div').filter(node => node.className === 'help-box');
  assert.equal(openBoxes.length, 1);
  assert.match(all(openBoxes[0], 'p').map(node => node.textContent).join(' '), /Kassenbuch/);
  const closeBtn = all(root, 'button').find(node => node.textContent === '? Hilfe schließen');
  assert.ok(closeBtn);
  assert.equal(closeBtn['aria-expanded'], 'true');
  await closeBtn.fire('click');
  assert.equal(all(root, 'div').filter(node => node.className === 'help-box').length, 0);
  assert.equal(saves, 0);
  cleanup();
});
