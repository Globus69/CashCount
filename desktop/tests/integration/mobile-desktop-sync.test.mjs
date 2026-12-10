// Kopplung zwischen der echten mobilen Sync-Implementierung (src/js/sync.js)
// und dem echten Desktop-Core (core/sync.mjs) über eine gemeinsame Fake-GitHub.
// Nur erfundene Daten, kein Netz, kein Profil, kein Token.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mobileRuntime, sharedGitHub, seedConfig } from './mobile-runtime.mjs';
import { createSyncClient, LEDGER_FILE, BUDGET_FILE } from '../../core/sync.mjs';
import { createEmptyDesktopData } from '../../core/model.mjs';

function setup() {
  const api = sharedGitHub();
  const mobile = mobileRuntime((url, options) => api.fetch(url, options));
  const desktop = createSyncClient({
    readFile: file => api.readFile(file),
    writeFile: (file, content, expectedSha) => api.writeFile(file, content, expectedSha),
  });
  const statuses = [];
  mobile.Sync.init(seedConfig, { onStatus: (message, kind) => statuses.push(kind + ': ' + message) });
  mobile.Sync.configure('test/fixture', 'synthetic-token', true);
  return { api, mobile, desktop, statuses };
}

const seedMobile = async (mobile) => {
  await mobile.DB.ensureSeed(seedConfig);
  await mobile.DB.putAccount({ id: 'acc-2', name: 'Zweites Konto', startBalanceCents: 0, order: 20, archived: false });
  const categories = await mobile.DB.listCategories();
  const accounts = await mobile.DB.listAccounts();
  return { category: categories[0], account: accounts[0], second: accounts[1] };
};

test('Mobiler Push wird vom Desktop gelesen, ohne dass eine Datei verloren geht', async () => {
  const { api, mobile, desktop } = setup();
  const { category, account, second } = await seedMobile(mobile);
  await mobile.DB.putTransaction({
    id: 'm-1', date: '2026-12-01', type: 'expense', amountCents: 1250,
    accountId: account.id, categoryId: category.id,
    place: { id: 'place-1', name: 'Testmarkt', lat: 47.37, lon: 8.54, accuracy: 12 },
  });
  await mobile.DB.putTransfer({ id: 'tr-1', date: '2026-12-02', amountCents: 500, fromAccountId: account.id, toAccountId: second.id });
  await mobile.DB.putRecurring({
    id: 'r-1', amountCents: 300, type: 'expense', categoryId: category.id, accountId: account.id,
    interval: 'monthly', anchorDay: 31, startDate: '2026-12-31', endDate: null, active: true,
  });
  mobile.Sync.markDirty();
  await mobile.Sync.syncNow('test');

  assert.ok(api.files.has(LEDGER_FILE), 'mobiler Push schreibt die Ledgerdatei');
  assert.equal(api.files.has(BUDGET_FILE), false, 'der mobile Writer fasst die Budgetdatei nicht an');
  const inspection = await desktop.inspect(createEmptyDesktopData());
  assert.equal(inspection.status, 'ready');
  assert.equal(inspection.remote.ledger.transactions.length, 1);
  assert.equal(inspection.remote.ledger.transfers.length, 1);
  assert.equal(inspection.remote.ledger.recurring.length, 1);
  assert.deepEqual(inspection.remote.ledger.transactions[0].place, { id: 'place-1', name: 'Testmarkt', lat: 47.37, lon: 8.54, accuracy: 12 });
});

test('Desktop-Push kommt auf dem iPhone an, ohne dass lokale Daten verloren gehen', async () => {
  const { api, mobile, desktop } = setup();
  const { category, account } = await seedMobile(mobile);
  await mobile.DB.putTransaction({
    id: 'm-1', date: '2026-12-01', type: 'expense', amountCents: 1250,
    accountId: account.id, categoryId: category.id,
  });
  mobile.Sync.markDirty();
  await mobile.Sync.syncNow('test');

  const pulled = await desktop.pull(createEmptyDesktopData());
  assert.equal(pulled.status, 'pulled');
  const local = pulled.data;
  local.budget.months.push({ month: '2026-12', limitCents: 50000, categoryLimits: [] });
  local.plans.events.push({ id: 'p-1', date: '2026-12-05', type: 'expense', amountCents: 500, accountId: account.id, categoryId: category.id });
  const pushed = await desktop.push(local, pulled.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  assert.ok(api.files.has(BUDGET_FILE));

  const before = await mobile.DB.listTransactions();
  await mobile.Sync.syncNow('test');
  const after = await mobile.DB.listTransactions();
  assert.deepEqual(after.map(t => t.id), before.map(t => t.id));
  const settings = await mobile.DB.getSettings();
  assert.ok(settings.defaultAccountId, 'die Einstellungen bleiben erhalten');
});

test('Ändern beide Seiten das Ledger, fragt das iPhone nach und überschreibt nichts ungefragt', async () => {
  const { api, mobile, desktop } = setup();
  const { category, account } = await seedMobile(mobile);
  await mobile.DB.putTransaction({
    id: 'm-1', date: '2026-12-01', type: 'expense', amountCents: 1250,
    accountId: account.id, categoryId: category.id,
  });
  mobile.Sync.markDirty();
  await mobile.Sync.syncNow('test');

  // Der Desktop aendert das LEDGER und veroeffentlicht.
  const pulled = await desktop.pull(createEmptyDesktopData());
  const local = pulled.data;
  local.ledger.transactions.push({
    id: 'mac-1', date: '2026-12-02', type: 'expense', amountCents: 300,
    accountId: account.id, categoryId: category.id,
  });
  const pushed = await desktop.push(local, pulled.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');

  // Das iPhone aendert ebenfalls und stoesst auf den Konflikt.
  await mobile.DB.putTransaction({
    id: 'm-2', date: '2026-12-03', type: 'expense', amountCents: 700,
    accountId: account.id, categoryId: category.id,
  });
  mobile.Sync.markDirty();
  const remoteBefore = api.files.get(LEDGER_FILE).sha;
  mobile.confirm([false, false]); // beide Nachfragen ablehnen
  await mobile.Sync.syncNow('test');
  assert.equal(api.files.get(LEDGER_FILE).sha, remoteBefore, 'ohne Entscheidung wird nichts geschrieben');
  const transactions = await mobile.DB.listTransactions();
  assert.deepEqual(transactions.map(t => t.id).sort(), ['m-1', 'm-2'], 'lokale Buchung bleibt erhalten');
});

test('Ein veralteter Remote-Stand wird nicht ueberschrieben (CAS)', async () => {
  const { api, mobile } = setup();
  const { category, account } = await seedMobile(mobile);
  await mobile.DB.putTransaction({
    id: 'm-1', date: '2026-12-01', type: 'expense', amountCents: 1250,
    accountId: account.id, categoryId: category.id,
  });
  mobile.Sync.markDirty();
  await mobile.Sync.syncNow('test');

  // Ein drittes Geraet schreibt die Datei, ohne dass das iPhone es merkt.
  const current = api.files.get(LEDGER_FILE);
  const changed = JSON.parse(current.content);
  changed.transactions.push({
    id: 'fremd-1', date: '2026-12-04', type: 'expense', amountCents: 900,
    accountId: account.id, categoryId: category.id,
  });
  await api.writeFile(LEDGER_FILE, JSON.stringify(changed), current.sha);

  await mobile.DB.putTransaction({
    id: 'm-2', date: '2026-12-05', type: 'expense', amountCents: 800,
    accountId: account.id, categoryId: category.id,
  });
  mobile.Sync.markDirty();
  mobile.confirm([false, false]);
  await mobile.Sync.syncNow('test');
  const remote = JSON.parse(api.files.get(LEDGER_FILE).content);
  assert.ok(remote.transactions.some(t => t.id === 'fremd-1'), 'fremde Buchung bleibt erhalten');
});

test('Das Löschen einer Kategorie entfernt die abhängigen Regeln und hält das Ledger gültig', async () => {
  const { api, mobile, desktop } = setup();
  const { category, account } = await seedMobile(mobile);
  await mobile.DB.putRecurring({
    id: 'r-1', amountCents: 300, type: 'expense', categoryId: category.id, accountId: account.id,
    interval: 'monthly', anchorDay: 1, startDate: '2026-12-01', active: true,
  });
  await mobile.DB.putTransaction({
    id: 'm-1', date: '2026-12-01', type: 'expense', amountCents: 1250,
    accountId: account.id, categoryId: category.id,
  });
  // Die Kategorie loeschen: die Regel darauf zeigt sonst ins Leere.
  const removed = await mobile.DB.deleteCategoryTree(category.id);
  assert.equal(removed.removedRules, 1, 'die abhaengige Regel wird mitgeloescht');
  assert.deepEqual((await mobile.DB.listRecurring()).map(r => r.id), []);

  mobile.Sync.markDirty();
  await mobile.Sync.syncNow('test');
  const inspection = await desktop.inspect(createEmptyDesktopData());
  assert.equal(inspection.status, 'ready', 'das gemeinsame Ledger bleibt fuer die Desktop-App lesbar');
  assert.equal(inspection.remote.ledger.transactions.length, 1, 'die Buchung bleibt erhalten');
});

test('Ohne inhaltliche Änderung schreibt der mobile Push nicht (gleiche Git-SHA)', async () => {
  const { api, mobile } = setup();
  const { category, account } = await seedMobile(mobile);
  await mobile.DB.putTransaction({
    id: 'm-1', date: '2026-12-01', type: 'expense', amountCents: 1250,
    accountId: account.id, categoryId: category.id,
  });
  mobile.Sync.markDirty();
  await mobile.Sync.syncNow('test');
  const first = api.files.get(LEDGER_FILE).sha;

  // Markiert dirty, ohne dass sich Daten aendern (z. B. Umsortieren ohne Wirkung).
  mobile.Sync.markDirty();
  await mobile.Sync.syncNow('test');
  assert.equal(api.files.get(LEDGER_FILE).sha, first, 'kein Schreibvorgang ohne Aenderung');
});

test('Ungültige Remote-Daten nennen die Ursache statt eines Genericums', async () => {
  const { api, desktop } = setup();
  const broken = {
    meta: { app: 'CashCount', version: 2 },
    settings: { defaultAccountId: 'a1' },
    accounts: [{ id: 'a1', name: 'Konto', startBalanceCents: 0 }],
    categories: [],
    transactions: [],
    transfers: [],
    recurring: [{
      id: 'r-1', amountCents: 100, type: 'expense', categoryId: 'weg', accountId: 'a1',
      interval: 'monthly', anchorDay: 1, startDate: '2026-12-01',
    }],
  };
  const content = JSON.stringify(broken);
  api.files.set(LEDGER_FILE, { sha: 'a'.repeat(40), content });
  const inspection = await desktop.inspect(createEmptyDesktopData());
  assert.equal(inspection.status, 'invalid');
  assert.match(inspection.error.message, /categoryId/, 'der Pfad des Fehlers wird genannt');
});

test('Dateien über 1 MB werden im Rohinhalt derselben Adresse gelesen', async () => {
  const payload = JSON.stringify({
    meta: { app: 'CashCount', version: 2 },
    settings: { defaultAccountId: 'a1' },
    accounts: [{ id: 'a1', name: 'Konto', startBalanceCents: 0 }],
    categories: [], transactions: [], transfers: [], recurring: [],
  });
  const calls = [];
  const mobile = mobileRuntime(async (url, options = {}) => {
    calls.push({ url, accept: options.headers?.Accept });
    return {
      ok: true, status: 200,
      json: async () => ({ sha: 'b'.repeat(40), encoding: 'none', content: '' }),
      text: async () => payload,
    };
  });
  mobile.Sync.init(seedConfig, {});
  mobile.Sync.configure('test/fixture', 'synthetic-token', true);
  mobile.Sync.markDirty();
  await mobile.Sync.syncNow('test');
  assert.ok(calls.some(call => call.accept === 'application/vnd.github.raw'), 'der Rohinhalt wird angefragt');
  assert.ok(calls.every(call => call.url.endsWith('/contents/cashcount-data.json')), 'nur die bekannte Datei');
});
