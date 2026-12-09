import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseLegacyBackup } from '../../core/persistence.mjs';
import { createSyncClient, LEDGER_FILE } from '../../core/sync.mjs';
import { createEmptyDesktopData } from '../../core/model.mjs';

const copy = value => structuredClone(value);
const mobileV2 = ledger => ({
  meta: { app: 'CashCount', version: 2, exportedAt: '2026-03-31T23:30:00.000Z' },
  ...copy(ledger),
});

// db.js exportAll() exports these six stores verbatim. app.js txAccountId()
// resolves an old transaction without accountId through settings.defaultAccountId.
function ledger() {
  return {
    settings: { defaultAccountId: 'bar-id', currency: 'EUR', locale: 'de-DE' },
    accounts: [
      { id: 'bar-id', name: 'Bar', startBalanceCents: -12345, order: 10, archived: false },
      { id: 'bank-id', name: 'Bank', startBalanceCents: 50000, order: 20, archived: true },
    ],
    categories: [
      { id: 'both-parent', name: 'Gemischt', type: 'both', parentId: null, group: 'Alltag', order: 1 },
      { id: 'both-leaf', name: 'Crème brûlée 🍮', type: 'both', parentId: 'both-parent', group: 'Alltag', order: 2 },
      { id: 'old-parent', name: 'Alt', type: 'expense', parentId: null, archived: true, order: 3 },
      { id: 'old-leaf', name: 'Historisch', type: 'expense', parentId: 'old-parent', archived: true, order: 4 },
      { id: 'income-parent', name: 'Einnahmen', type: 'income', parentId: null, order: 5 },
      { id: 'income-leaf', name: 'Zuschuss', type: 'income', parentId: 'income-parent', order: 6 },
      { id: 'mixed-under-income', name: 'Gemischter Untertyp', type: 'both', parentId: 'income-parent', order: 7 },
    ],
    transactions: [
      { id: 'old-expense', date: '2026-03-31', type: 'expense', amountCents: 125, categoryId: 'old-leaf', recurringId: 'deleted-rule' },
      { id: 'both-expense', date: '2026-03-31', type: 'expense', amountCents: 999, accountId: 'bar-id', categoryId: 'both-leaf', note: 'Öl & Café' },
      { id: 'both-income', date: '2026-04-01', type: 'income', amountCents: 250, accountId: 'bank-id', categoryId: 'both-leaf' },
      { id: 'income-only', date: '2026-04-01', type: 'income', amountCents: 777, accountId: 'bank-id', categoryId: 'income-leaf' },
      { id: 'mixed-income', date: '2026-04-01', type: 'income', amountCents: 35, accountId: 'bar-id', categoryId: 'mixed-under-income' },
    ],
    transfers: [{ id: 'transfer-id', date: '2026-04-01', amountCents: 300, fromAccountId: 'bank-id', toAccountId: 'bar-id' }],
    recurring: [{ id: 'active-rule', type: 'income', amountCents: 100, accountId: 'bank-id', categoryId: 'income-leaf', interval: 'monthly', anchorDay: 31, startDate: '2026-01-31', active: true }],
  };
}

function balances(source, defaultId) {
  const amounts = new Map(source.accounts.map(a => [a.id, BigInt(a.startBalanceCents)]));
  for (const t of source.transactions) {
    const accountId = t.accountId ?? defaultId;
    assert.ok(amounts.has(accountId), `unbekanntes Konto ${accountId}`);
    amounts.set(accountId, amounts.get(accountId) + BigInt(t.type === 'income' ? t.amountCents : -t.amountCents));
  }
  for (const t of source.transfers) {
    amounts.set(t.fromAccountId, amounts.get(t.fromAccountId) - BigInt(t.amountCents));
    amounts.set(t.toAccountId, amounts.get(t.toAccountId) + BigInt(t.amountCents));
  }
  return Object.fromEntries([...amounts].map(([id, cents]) => [id, Number(cents)]));
}

function assertLossless(source, imported) {
  assert.deepEqual(imported.ledger.settings, source.settings);
  assert.deepEqual(imported.ledger.accounts, source.accounts);
  assert.deepEqual(imported.ledger.categories, source.categories);
  assert.deepEqual(imported.ledger.transfers, source.transfers);
  assert.deepEqual(imported.ledger.recurring, source.recurring);
  const expected = copy(source.transactions);
  for (const t of expected) if (!t.accountId) t.accountId = source.settings.defaultAccountId;
  assert.deepEqual(imported.ledger.transactions, expected);
  assert.deepEqual(balances(imported.ledger), balances(source, source.settings.defaultAccountId));
  assert.deepEqual(balances(imported.ledger), { 'bar-id': -13134, 'bank-id': 50727 });
  assert.deepEqual(imported.budget, createEmptyDesktopData().budget);
}

function transport(content) {
  const sha = createHash('sha1').update(content).digest('hex');
  let writes = 0;
  return {
    get writes() { return writes; },
    async readFile(file) { return file === LEDGER_FILE ? { sha, content } : { missing: true }; },
    async writeFile() { writes++; throw new Error('Lesetest darf nicht schreiben'); },
  };
}

test('legitimer mobiler v2-Altbestand: Backup erhält IDs, Kategorien, Provenienz und Salden', () => {
  const source = ledger();
  const wire = JSON.stringify(mobileV2(source));
  const before = copy(source);
  assertLossless(source, parseLegacyBackup(wire));
  assert.deepEqual(source, before, 'Import darf den mobilen Export nicht verändern');
});

test('derselbe v2-Altbestand: Sync-Inspect/Pull übernimmt ohne Write', async () => {
  const source = ledger();
  const remote = transport(JSON.stringify(mobileV2(source)));
  const client = createSyncClient(remote);
  const empty = createEmptyDesktopData();
  const inspection = await client.inspect(empty);
  assert.equal(inspection.status, 'ready');
  assertLossless(source, inspection.remote);
  const pulled = await client.pull(empty, inspection.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assertLossless(source, pulled.data);
  assert.equal(remote.writes, 0);
});

test('fehlendes oder ungültiges gespeichertes Default-Konto blockiert statt ID zu raten', async () => {
  for (const defaultAccountId of [undefined, 'does-not-exist']) {
    const source = ledger();
    if (defaultAccountId === undefined) delete source.settings.defaultAccountId;
    else source.settings.defaultAccountId = defaultAccountId;
    const wire = JSON.stringify(mobileV2(source));
    assert.throws(() => parseLegacyBackup(wire), /accountId|defaultAccountId/);
    const remote = transport(wire);
    const result = await createSyncClient(remote).inspect(createEmptyDesktopData());
    assert.equal(result.status, 'invalid');
    assert.equal(remote.writes, 0);
  }
});

test('unbekannte harmlose Ledger-Metadaten blockieren keinen gültigen Bestand', async () => {
  const source = ledger();
  source.transactions[0].accountId = 'bar-id';
  source.accounts[0].displayHint = 'é Δ';
  source.transactions[1].sourceLabel = 'Gerät A';
  source.categories[1].icon = '🍮';
  const wire = JSON.stringify(mobileV2(source));
  assertLossless(source, parseLegacyBackup(wire));
  const remote = transport(wire);
  const result = await createSyncClient(remote).inspect(createEmptyDesktopData());
  assert.equal(result.status, 'ready');
  assertLossless(source, result.remote);
  assert.equal(remote.writes, 0);
});

test('Geheimfeld in sonst gültigen Ledger-Metadaten wird gezielt entfernt', async () => {
  const source = ledger();
  source.transactions[0].accountId = 'bar-id';
  source.accounts[0].privateKey = 'synthetic-only';
  const safe = copy(source);
  delete safe.accounts[0].privateKey;
  const wire = JSON.stringify(mobileV2(source));
  assertLossless(safe, parseLegacyBackup(wire));
  const remote = transport(wire);
  const result = await createSyncClient(remote).inspect(createEmptyDesktopData());
  assert.equal(result.status, 'ready');
  assertLossless(safe, result.remote);
  assert.equal(remote.writes, 0);
});
