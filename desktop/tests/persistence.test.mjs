import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import {
  DESKTOP_DB_NAME, createDesktopRepository, createMemoryStorageAdapter,
  parseLegacyBackup, parseDesktopBackup, parseSyncEnvelope, prepareSyncEnvelope,
  convertMobileV2Ledger,
} from '../core/persistence.mjs';

function fixture() {
  const d = createEmptyDesktopData();
  d.ledger.settings = { defaultAccountId: 'bar' };
  d.ledger.accounts = [
    { id: 'bar', name: 'Bar', startBalanceCents: -120, order: 10, archived: false },
    { id: 'bank', name: 'Bank', startBalanceCents: 50000, order: 20, archived: true },
  ];
  d.ledger.categories = [
    { id: 'food', name: 'Essen', type: 'expense', parentId: null },
    { id: 'wage', name: 'Lohn', type: 'income', parentId: null },
  ];
  d.ledger.recurring = [{ id: 'rule', type: 'expense', amountCents: 100, accountId: 'bar', categoryId: 'food', interval: 'monthly', startDate: '2026-01-01' }];
  d.ledger.transactions = [
    { id: 'expense', date: '2026-01-05', type: 'expense', amountCents: 1000, accountId: 'bar', categoryId: 'food', recurringId: 'rule' },
    { id: 'income', date: '2026-01-08', type: 'income', amountCents: 200, accountId: 'bank', categoryId: 'wage' },
  ];
  d.ledger.transfers = [{ id: 'transfer', date: '2026-01-09', amountCents: 50, fromAccountId: 'bank', toAccountId: 'bar' }];
  d.budget.templates = [{ id: 'template', name: 'Standard', limitCents: 3000, categoryLimits: [{ categoryId: 'food', limitCents: 2000 }] }];
  d.budget.months = [{ month: '2026-01', limitCents: 3000, categoryLimits: [{ categoryId: 'food', limitCents: 2000 }], templateId: 'template' }];
  d.budget.carryovers = [{ month: '2026-02', mode: 'signed' }];
  d.goals = [{ id: 'goal', name: 'Vorrat', targetCents: 1200, monthlyContributionCents: 100, categoryId: 'food' }];
  d.plans.events = [{ id: 'event', date: '2026-01-05', amountCents: 1000, type: 'expense', accountId: 'bar', categoryId: 'food', goalId: 'goal' }];
  d.plans.links = [{ id: 'link', eventId: 'event', transactionId: 'expense' }];
  d.envelopes.settings = { fundingAccountIds: ['bank'], overdraft: 'reject' };
  d.envelopes.buckets = [{ id: 'bucket', name: 'Lebensmittel', categoryIds: ['food'] }];
  d.envelopes.allocations = [{ id: 'allocation', month: '2026-01', bucketId: 'bucket', amountCents: 100 }];
  d.refunds = [{ id: 'refund', expenseTransactionId: 'expense', refundTransactionId: 'income', amountCents: 150 }];
  return d;
}

test('eigener Datenbankname und vollständiger Backup-Rundlauf aller Stores/IDs', async () => {
  assert.equal(DESKTOP_DB_NAME, 'cashcount-budget-desktop-v1');
  const repo = createDesktopRepository(createMemoryStorageAdapter());
  const data = fixture();
  const expected = normalizeDesktopData(data);
  await repo.replaceData(data, 0);
  assert.equal(await repo.readRevision(), 1);
  const backup = await repo.exportDesktopBackup();
  assert.deepEqual(parseDesktopBackup(JSON.stringify(backup)), expected);
  const restored = createDesktopRepository(createMemoryStorageAdapter());
  await restored.importDesktopBackup(JSON.stringify(backup));
  assert.deepEqual(await restored.readData(), expected);
  assert.deepEqual(backup.data.ledger, data.ledger, 'Ledger IDs, Referenzen und Anfangswerte bleiben exakt erhalten');
  assert.deepEqual((await restored.readData()).ledger.accounts.map(a => a.id), ['bar', 'bank']);
});

test('fehlerhafter Import und unbekannte Version hinterlassen ganzen Root unverändert', async () => {
  const repo = createDesktopRepository(createMemoryStorageAdapter(fixture()));
  const before = await repo.readData();
  const backup = await repo.exportDesktopBackup();
  backup.data.plans.links[0].transactionId = 'missing';
  await assert.rejects(repo.importDesktopBackup(backup));
  assert.deepEqual(await repo.readData(), before);
  assert.equal(await repo.readRevision(), 0);
  backup.meta.version = 2;
  await assert.rejects(repo.importDesktopBackup(backup), /Version/);
  assert.deepEqual(await repo.readData(), before);
});

test('fehlgeschlagene atomare Transaktion und Revisionskonflikt rollen zurück', async () => {
  const adapter = createMemoryStorageAdapter(fixture());
  const before = await adapter.read();
  await assert.rejects(adapter.transact(draft => {
    draft.data.ledger.accounts[0].startBalanceCents = 9999;
    throw new Error('simulierter Speicherfehler');
  }), /Speicherfehler/);
  assert.deepEqual(await adapter.read(), before);
  const repo = createDesktopRepository(adapter);
  await assert.rejects(repo.replaceData(fixture(), 8), /Revisionskonflikt/);
  assert.deepEqual(await adapter.read(), before);
});

test('manuell gewähltes altes v2-Backup kopiert Ledger und startet Budget leer', async () => {
  const data = fixture();
  const old = { meta: { app: 'CashCount', version: 2 }, ...data.ledger };
  const repo = createDesktopRepository(createMemoryStorageAdapter(fixture()));
  await repo.importLegacyBackup(old);
  const result = await repo.readData();
  assert.deepEqual(result.ledger, data.ledger);
  assert.deepEqual(result.budget, { months: [], templates: [], carryovers: [], areas: [], allocations: [] });
  assert.deepEqual(result.refunds, []);
  const broken = structuredClone(old);
  broken.transactions[0].accountId = 'missing';
  assert.throws(() => parseLegacyBackup(broken));
  await assert.rejects(repo.importLegacyBackup(broken));
  assert.deepEqual(await repo.readData(), result);
  assert.throws(() => parseLegacyBackup({ ...old, meta: { app: 'CashCount', version: 1 } }), /Version/);
});

test('alte Buchung und Regel bekommen nur das gespeicherte Defaultkonto; Bericht enthält keine Finanzdaten', async () => {
  const source = fixture().ledger;
  delete source.transactions[0].accountId;
  source.recurring[0].accountId = '';
  const before = structuredClone(source);
  const { ledger, report } = convertMobileV2Ledger(source);
  assert.deepEqual(source, before);
  assert.equal(ledger.transactions[0].accountId, 'bar');
  assert.equal(ledger.recurring[0].accountId, 'bar');
  assert.equal(ledger.transactions[1].accountId, 'bank');
  assert.deepEqual(report, { convertedTransactions: 1, convertedRecurring: 1, defaultAccountApplied: true });
  assert.ok(!JSON.stringify(report).includes('bar'));
  assert.ok(!JSON.stringify(report).includes('1000'));
  assert.deepEqual(parseLegacyBackup({ meta: { app: 'CashCount', version: 2 }, ...source }).ledger, ledger);
  const repo = createDesktopRepository(createMemoryStorageAdapter());
  const savedReport = await repo.importLegacyBackup({ meta: { app: 'CashCount', version: 2 }, ...source });
  assert.deepEqual(savedReport, report);
});

test('geheime Felder gelangen nicht in Desktop-Backup oder Sync-Envelope', async () => {
  const data = fixture();
  data.ledger.settings.apiToken = 'synthetic-secret';
  data.ledger.accounts[0].password = 'synthetic-password';
  const repo = createDesktopRepository(createMemoryStorageAdapter());
  await repo.replaceData(data);
  const backup = await repo.exportDesktopBackup();
  const encoded = JSON.stringify(backup);
  assert.ok(!encoded.includes('synthetic-secret'));
  assert.ok(!encoded.includes('synthetic-password'));
  assert.ok(!JSON.stringify(prepareSyncEnvelope(await repo.readData())).includes('synthetic-secret'));
});

test('Sync-Envelope sperrt alte Version und Remote-Konflikt', () => {
  const data = fixture();
  const first = prepareSyncEnvelope(data);
  assert.equal(parseSyncEnvelope(first).revision, 1);
  assert.throws(() => prepareSyncEnvelope(data, first, 0), /Revisionskonflikt/);
  assert.equal(prepareSyncEnvelope(data, first, 1).revision, 2);
  assert.throws(() => prepareSyncEnvelope(data, { ...first, version: 0 }, 1), /Remote-Format/);
});
