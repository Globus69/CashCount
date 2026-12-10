import test from 'node:test';
import assert from 'node:assert/strict';
import { localSyncHashes, sameSyncHashes, pendingSyncState, SYNC_PENDING, SYNC_SYNCED, SYNC_UNKNOWN } from '../core/sync-pending.mjs';
import { createEmptyDesktopData } from '../core/model.mjs';

test('lokale Hashes folgen dem Inhalt und sind stabil', async () => {
  const empty = createEmptyDesktopData();
  const first = await localSyncHashes(empty);
  const second = await localSyncHashes(empty);
  assert.equal(first.ledgerHash, second.ledgerHash);
  assert.equal(first.budgetHash, second.budgetHash);
  const changed = createEmptyDesktopData();
  changed.ledger.accounts.push({ id: 'synthetic', name: 'Testkonto', startBalanceCents: 100 });
  const third = await localSyncHashes(changed);
  assert.notEqual(first.ledgerHash, third.ledgerHash);
  assert.equal(sameSyncHashes(first, second), true);
  assert.equal(sameSyncHashes(first, third), false);
});

test('Budgetteil und Ledger werden getrennt gehasht', async () => {
  const data = createEmptyDesktopData();
  data.budget.months.push({ month: '2026-03', limitCents: 50000, categoryLimits: [] });
  const hashes = await localSyncHashes(data);
  assert.equal(typeof hashes.ledgerHash, 'string');
  assert.equal(typeof hashes.budgetHash, 'string');
  assert.notEqual(hashes.ledgerHash, hashes.budgetHash);
});

test('Zustände: unbekannt ohne Vergleich, ausstehend bei Abweichung, synchronisiert bei Gleichheit', () => {
  const local = { ledgerHash: 'a'.repeat(64), budgetHash: 'b'.repeat(64) };
  assert.equal(pendingSyncState({ local, published: null, changed: false }), SYNC_UNKNOWN);
  assert.equal(pendingSyncState({ local, published: null, changed: true }), SYNC_PENDING);
  assert.equal(pendingSyncState({ local, published: local }), SYNC_SYNCED);
  assert.equal(pendingSyncState({ local, published: { ledgerHash: 'c'.repeat(64), budgetHash: local.budgetHash } }), SYNC_PENDING);
  assert.equal(pendingSyncState({ local: null }), SYNC_UNKNOWN);
});

test('unvollstaendiger veroeffentlichter Stand gilt als unbekannt', () => {
  const local = { ledgerHash: 'a'.repeat(64), budgetHash: 'b'.repeat(64) };
  assert.equal(pendingSyncState({ local, published: { ledgerHash: local.ledgerHash, budgetHash: null } }), SYNC_UNKNOWN);
  assert.equal(pendingSyncState({ local, published: { ledgerHash: null, budgetHash: null }, changed: true }), SYNC_PENDING);
});
