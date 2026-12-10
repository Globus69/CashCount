// Ermittelt lokal, ob der Desktop-Stand vom zuletzt veröffentlichten Stand abweicht.
// Grundlage sind dieselben Fingerprints, die der Sync-Core fuer den Checkpoint nutzt
// (SHA-256 ueber die kanonische Darstellung), damit Anzeige und Sync nicht
// unterschiedliche Wahrheiten zeigen.
import { fingerprint, budgetPart } from './sync.mjs';

export const SYNC_PENDING = 'pending';
export const SYNC_SYNCED = 'synced';
export const SYNC_UNKNOWN = 'unknown';

// Hashes des lokalen Standes: Ledger und Budgetteil getrennt, wie im Checkpoint.
export async function localSyncHashes(data) {
  return {
    ledgerHash: await fingerprint(data.ledger),
    budgetHash: await fingerprint(budgetPart(data)),
  };
}

export function sameSyncHashes(left, right) {
  if (!left || !right) return false;
  return left.ledgerHash === right.ledgerHash && left.budgetHash === right.budgetHash;
}

// published: der zuletzt bekannte veroeffentlichte Stand (Checkpoint) oder null, wenn unbekannt.
// changed: lokale Inhaltsaenderung seit dem letzten bekannten Stand (nur relevant, wenn published fehlt).
export function pendingSyncState({ local, published, changed = false } = {}) {
  if (!local) return SYNC_UNKNOWN;
  if (published && typeof published.ledgerHash === 'string' && typeof published.budgetHash === 'string')
    return sameSyncHashes(local, published) ? SYNC_SYNCED : SYNC_PENDING;
  return changed ? SYNC_PENDING : SYNC_UNKNOWN;
}
