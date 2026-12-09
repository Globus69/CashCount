// Synthetische Fake-Bridge, die die nativen Sync-Journal-Regeln aus
// native/Storage.swift (validateJournal, begin/confirm/clear/discardSyncJournal)
// und die Null-Payload-Pflicht aus native/BridgeValidation.swift nachbildet.
// Nur erfundene Daten, nur im Speicher, kein Dateisystem, kein Netz.
import { fingerprint, LEDGER_FILE } from '../../core/sync.mjs';

const copy = value => value === undefined ? undefined : structuredClone(value);
const NULL_PAYLOAD = new Set(['loadState', 'importBackup', 'loadAccountConfig', 'loadSyncState', 'loadSyncJournal', 'clearSyncJournal', 'discardSyncJournal']);
const JOURNAL_REQUIRED = ['version', 'base', 'ledgerHash', 'budgetHash', 'candidate', 'writesLedger'];
const JOURNAL_OPTIONAL = ['confirmedLedgerSha', 'confirmedBudgetSha'];
const CANDIDATE_KEYS = ['budget', 'envelopes', 'goals', 'plans', 'refunds'];
const isHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const isSha = value => typeof value === 'string' && value.length > 0;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

class NativeInvalid extends Error {
  constructor(message) { super(message); this.code = 'INVALID'; }
}

// Storage.validateJournal (Struktur, writesLedger-Regeln, Kandidatenhash).
export async function validateJournal(journal) {
  const keys = Object.keys(journal ?? {});
  if (!isObject(journal) || !JOURNAL_REQUIRED.every(key => keys.includes(key)) ||
      !keys.every(key => JOURNAL_REQUIRED.includes(key) || JOURNAL_OPTIONAL.includes(key)) ||
      journal.version !== 1 || !isObject(journal.base) || !isObject(journal.candidate) ||
      !isHash(journal.ledgerHash) || !isHash(journal.budgetHash) || typeof journal.writesLedger !== 'boolean' ||
      Object.keys(journal.candidate).sort().join(',') !== CANDIDATE_KEYS.join(','))
    throw new NativeInvalid('Ungültiges Sync-Journal');
  const base = journal.base;
  if (base.version === undefined || 'repo' in base || 'pendingBudget' in base ||
      !(base.ledgerSha === null || isSha(base.ledgerSha)) || !(base.budgetSha === null || isSha(base.budgetSha)) ||
      !(base.ledgerHash === null || isHash(base.ledgerHash)) || !(base.budgetHash === null || isHash(base.budgetHash)) ||
      !Number.isSafeInteger(base.budgetRevision) ||
      !(journal.confirmedLedgerSha === undefined || isSha(journal.confirmedLedgerSha)) ||
      !(journal.confirmedBudgetSha === undefined || isSha(journal.confirmedBudgetSha)) ||
      !(journal.writesLedger || journal.confirmedLedgerSha === undefined) ||
      !(!journal.writesLedger || journal.confirmedBudgetSha === undefined || journal.confirmedLedgerSha !== undefined))
    throw new NativeInvalid('Ungültiges Sync-Journal');
  if (await fingerprint(journal.candidate) !== journal.budgetHash)
    throw new NativeInvalid('Budgethash passt nicht zum Journal-Kandidaten');
}

export function nativeJournalBridge({ local, remote = null, checkpoint = null, mobile, budgetContent }) {
  const files = new Map();
  const disk = { root: copy(local), checkpoint: copy(checkpoint), journal: null };
  const calls = [];
  const nativeErrors = [];
  let serial = 0;
  let failCheckpoint = false;
  let failNextWrite = null;
  const nextSha = () => (++serial).toString(16).padStart(40, '0');
  const putRemote = (root, file = LEDGER_FILE) => {
    const content = file === LEDGER_FILE ? mobile(root) : budgetContent(root, files.get(LEDGER_FILE)?.sha ?? null);
    files.set(file, { sha: nextSha(), content });
  };
  if (remote) putRemote(remote);

  async function native(operation, payload) {
    if (NULL_PAYLOAD.has(operation) && payload !== null) throw new NativeInvalid('Ungültige Bridge-Nutzlast');
    if (operation === 'loadState') return copy(disk.root);
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    if (operation === 'replaceState' || operation === 'saveState') { disk.root = copy(payload.data); return { saved: true }; }
    if (operation === 'loadSyncState') return copy(disk.checkpoint);
    if (operation === 'saveSyncState') {
      if (failCheckpoint && payload.state.ledgerHash !== null)
        throw Object.assign(new Error('synthetic checkpoint storage failure'), { code: 'IO' });
      disk.checkpoint = copy(payload.state);
      return { saved: true };
    }
    if (operation === 'loadSyncJournal') return copy(disk.journal);
    if (operation === 'beginSyncJournal') {
      await validateJournal(payload.journal);
      if (disk.journal) throw new NativeInvalid('Offenes Sync-Journal vorhanden');
      disk.journal = copy(payload.journal);
      return { saved: true };
    }
    if (operation === 'confirmSyncJournal') {
      if (!['ledger', 'budget'].includes(payload?.file) || !isSha(payload?.sha)) throw new NativeInvalid('Ungültige Journal-Bestätigung');
      if (!disk.journal) throw new NativeInvalid('Sync-Journal fehlt');
      const key = payload.file === 'ledger' ? 'confirmedLedgerSha' : 'confirmedBudgetSha';
      if (disk.journal[key] !== undefined) throw new NativeInvalid('Journal-Schreibvorgang bereits bestätigt');
      if (payload.file === 'budget' && disk.journal.confirmedLedgerSha === undefined && disk.journal.writesLedger === true)
        throw new NativeInvalid('Ledger-Bestätigung fehlt');
      const entry = { ...copy(disk.journal), [key]: payload.sha };
      await validateJournal(entry);
      disk.journal = entry;
      return { saved: true };
    }
    if (operation === 'clearSyncJournal') {
      const journal = disk.journal;
      const point = disk.checkpoint;
      if (!journal || !point || point.pendingBudget === true || typeof journal.confirmedBudgetSha !== 'string' ||
          point.budgetSha !== journal.confirmedBudgetSha || point.budgetHash !== journal.budgetHash ||
          point.ledgerHash !== journal.ledgerHash || !Number.isInteger(journal.base?.budgetRevision) ||
          point.budgetRevision !== journal.base.budgetRevision + 1)
        throw new NativeInvalid('Finaler Sync-Checkpoint für Journalabschluss fehlt');
      const expectedLedger = journal.confirmedLedgerSha ?? journal.base.ledgerSha ?? null;
      if (!((point.ledgerSha === null && expectedLedger === null) || (typeof point.ledgerSha === 'string' && point.ledgerSha === expectedLedger)) ||
          (journal.writesLedger === true && journal.confirmedLedgerSha === undefined))
        throw new NativeInvalid('Ledger-Bestätigung passt nicht zum finalen Checkpoint');
      disk.journal = null;
      return { saved: true };
    }
    if (operation === 'discardSyncJournal') {
      if (!disk.journal) throw new NativeInvalid('Sync-Journal fehlt');
      if (disk.journal.confirmedLedgerSha !== undefined || disk.journal.confirmedBudgetSha !== undefined)
        throw new NativeInvalid('Sync-Journal mit bestätigtem Remote-Write darf nicht verworfen werden');
      disk.journal = null;
      return { saved: true };
    }
    if (operation === 'github' && payload.action === 'getConfig') return { configured: true, repo: 'synthetic/private' };
    if (operation === 'github' && payload.action === 'read') return copy(files.get(payload.file) ?? { missing: true });
    if (operation === 'github' && payload.action === 'write') {
      if (failNextWrite) { const error = failNextWrite; failNextWrite = null; throw error; }
      if ((files.get(payload.file)?.sha ?? null) !== payload.expectedSha)
        throw Object.assign(new Error('synthetic SHA conflict'), { code: 'GITHUB_CONFLICT' });
      const sha = nextSha();
      files.set(payload.file, { sha, content: payload.content });
      return { sha };
    }
    throw new Error(`Unexpected synthetic bridge call: ${operation}`);
  }

  const bridge = {
    disk, files, calls, nativeErrors, putRemote,
    request: async (operation, payload) => {
      calls.push({ operation, payload: copy(payload) });
      try { return await native(operation, payload); }
      catch (error) { if (error instanceof NativeInvalid) nativeErrors.push({ operation, message: error.message }); throw error; }
    },
    failCheckpoint(value) { failCheckpoint = value; },
    failNextWrite(code, message = `synthetic ${code}`) { failNextWrite = Object.assign(new Error(message), { code }); },
    writes() { return calls.filter(call => call.operation === 'github' && call.payload.action === 'write'); },
    count(operation) { return calls.filter(call => call.operation === operation).length; },
  };
  return bridge;
}
