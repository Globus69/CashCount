// Getrennter Desktop-Root; die mobile IndexedDB `cashcount` wird nie geöffnet.
import { createEmptyDesktopData, normalizeDesktopData } from './model.mjs';

export const DESKTOP_DB_NAME = 'cashcount-budget-desktop-v1';
export const DESKTOP_BACKUP_VERSION = 1;
export const DESKTOP_SYNC_VERSION = 1;
const LEDGER_KEYS = ['accounts', 'categories', 'transactions', 'transfers', 'recurring'];
const SECRET_KEY = /(?:token|password|passwd|secret|credential|api[_-]?key|access[_-]?key|authorization|private[_-]?key)/i;
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const clone = v => JSON.parse(JSON.stringify(v));

function withoutSecrets(value, depth = 0) {
  if (depth > 40) throw new Error('Daten zu tief verschachtelt');
  if (Array.isArray(value)) return value.map(item => withoutSecrets(item, depth + 1));
  if (!plain(value)) return value;
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Ungültiger Schlüssel');
    if (!SECRET_KEY.test(key)) result[key] = withoutSecrets(item, depth + 1);
  }
  return result;
}
const normalize = data => normalizeDesktopData(withoutSecrets(data));

// Mobile v2 exports can contain v1 records that app.js resolves through the
// persisted default account. Make that implicit read rule explicit in a copy.
export function convertMobileV2Ledger(input) {
  const ledger = withoutSecrets(input);
  if (!plain(ledger)) throw new Error('Ungültiges mobiles Ledger');
  const missing = value => value === undefined || value === null || (typeof value === 'string' && !value.trim());
  const transactions = Array.isArray(ledger.transactions) ? ledger.transactions : [];
  const recurring = Array.isArray(ledger.recurring) ? ledger.recurring : [];
  const convertedTransactions = transactions.filter(row => plain(row) && missing(row.accountId)).length;
  const convertedRecurring = recurring.filter(row => plain(row) && missing(row.accountId)).length;
  if (convertedTransactions || convertedRecurring) {
    const defaultId = ledger.settings?.defaultAccountId;
    if (typeof defaultId !== 'string' || !defaultId.trim() ||
        !Array.isArray(ledger.accounts) || !ledger.accounts.some(account => account?.id === defaultId))
      throw new Error('Gültige settings.defaultAccountId für alte accountId erforderlich');
    for (const row of [...transactions, ...recurring]) if (plain(row) && missing(row.accountId)) row.accountId = defaultId;
  }
  return { ledger, report: {
    convertedTransactions, convertedRecurring,
    defaultAccountApplied: convertedTransactions + convertedRecurring > 0,
  } };
}
function record(data, revision = 0) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Ungültige Speicherrevision');
  return { revision, data: normalize(data) };
}
function checkExpected(actual, expected) {
  if (expected !== undefined && actual !== expected) throw new Error('Lokaler Revisionskonflikt');
}

export function parseLegacyBackupWithReport(input) {
  const value = typeof input === 'string' ? JSON.parse(input) : input;
  if (!plain(value) || !plain(value.meta) || value.meta.app !== 'CashCount' || value.meta.version !== 2) throw new Error('Nicht unterstützte CashCount-Backup-Version');
  const data = createEmptyDesktopData();
  const converted = convertMobileV2Ledger({ settings: value.settings, ...Object.fromEntries(LEDGER_KEYS.map(key => [key, value[key]])) });
  data.ledger = converted.ledger;
  return { data: normalize(data), report: converted.report }; // IDs und Referenzen vollständig prüfen
}

export function parseLegacyBackup(input) { return parseLegacyBackupWithReport(input).data; }

export function parseDesktopBackup(input) {
  const value = typeof input === 'string' ? JSON.parse(input) : input;
  if (!plain(value) || !plain(value.meta) || value.meta.app !== 'CashCountDesktop' || value.meta.version !== DESKTOP_BACKUP_VERSION) throw new Error('Nicht unterstützte Desktop-Backup-Version');
  return normalize(value.data);
}

export function createMemoryStorageAdapter(initialData = createEmptyDesktopData()) {
  let state = record(initialData);
  let queue = Promise.resolve();
  return {
    async read() { await queue; return clone(state); },
    transact(fn) {
      const current = queue.then(() => {
        const draft = clone(state);
        const result = fn(draft);
        if (result && typeof result.then === 'function') throw new Error('Transaktionsfunktion muss synchron sein');
        state = record(draft.data, draft.revision);
        return result;
      });
      queue = current.then(() => undefined, () => undefined);
      return current;
    },
  };
}

export function createIndexedDBStorageAdapter(indexedDB = globalThis.indexedDB) {
  if (!indexedDB) throw new Error('IndexedDB nicht verfügbar');
  let connection;
  async function open() {
    if (connection) return connection;
    connection = await new Promise((resolve, reject) => {
      const request = indexedDB.open(DESKTOP_DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('root');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Desktop-Datenbank blockiert'));
    });
    connection.onversionchange = () => { connection.close(); connection = undefined; };
    return connection;
  }
  const requestResult = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return {
    async read() {
      const db = await open();
      const tx = db.transaction('root', 'readonly');
      const saved = await requestResult(tx.objectStore('root').get('desktop'));
      return saved ? record(saved.data, saved.revision) : record(createEmptyDesktopData());
    },
    async transact(fn) {
      const db = await open();
      const tx = db.transaction('root', 'readwrite');
      const done = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error ?? new Error('Transaktion abgebrochen'));
        tx.onerror = () => reject(tx.error ?? new Error('Transaktionsfehler'));
      });
      try {
        const draft = (await requestResult(tx.objectStore('root').get('desktop'))) ?? record(createEmptyDesktopData());
        const result = fn(draft);
        if (result && typeof result.then === 'function') throw new Error('IndexedDB-Transaktionsfunktion muss synchron sein');
        tx.objectStore('root').put(record(draft.data, draft.revision), 'desktop');
        await done;
        return result;
      } catch (error) {
        try { tx.abort(); } catch { /* bereits beendet */ }
        await done.catch(() => undefined);
        throw error;
      }
    },
    async close() { if (connection) { connection.close(); connection = undefined; } },
  };
}

export function createDesktopRepository(adapter = createIndexedDBStorageAdapter()) {
  return {
    async readData() { return (await adapter.read()).data; },
    async readRevision() { return (await adapter.read()).revision; },
    async replaceData(input, expectedRevision) {
      const data = normalize(input); // gesamte Wurzel vor Schreibbeginn prüfen
      return adapter.transact(draft => {
        checkExpected(draft.revision, expectedRevision);
        draft.data = data;
        draft.revision++;
      });
    },
    async importLegacyBackup(input, expectedRevision) {
      const { data, report } = parseLegacyBackupWithReport(input);
      await this.replaceData(data, expectedRevision);
      return report;
    },
    async importDesktopBackup(input, expectedRevision) { return this.replaceData(parseDesktopBackup(input), expectedRevision); },
    async exportDesktopBackup() {
      return { meta: { app: 'CashCountDesktop', version: DESKTOP_BACKUP_VERSION, exportedAt: new Date().toISOString() }, data: normalize((await adapter.read()).data) };
    },
  };
}

export function parseSyncEnvelope(input) {
  const value = typeof input === 'string' ? JSON.parse(input) : input;
  if (!plain(value) || value.app !== 'CashCountDesktopSync' || value.version !== DESKTOP_SYNC_VERSION || !Number.isSafeInteger(value.revision) || value.revision < 1) throw new Error('Remote-Format nicht unterstützt');
  return { app: value.app, version: value.version, revision: value.revision, data: normalize(value.data) };
}

// Vorbereitung, kein Netzwerkzugriff. Netzaufrufer müssen zusätzlich ETag/If-Match nutzen.
export function prepareSyncEnvelope(data, remote = null, expectedRemoteRevision = null) {
  const normalized = normalize(data);
  const current = remote === null ? null : parseSyncEnvelope(remote);
  if ((current?.revision ?? null) !== expectedRemoteRevision) throw new Error('Remote-Revisionskonflikt');
  return { app: 'CashCountDesktopSync', version: DESKTOP_SYNC_VERSION, revision: (current?.revision ?? 0) + 1, data: normalized };
}
