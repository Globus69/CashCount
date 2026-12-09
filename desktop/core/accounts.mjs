import { DESKTOP_CONFIG } from '../config.mjs';
import { normalizeDesktopData } from './model.mjs';

const whitespace = /[\p{White_Space}\s]+/gu;
const invisible = /[\p{Cc}\p{Cf}]/u;

function normalizedName(name) {
  return name.normalize('NFKC').replace(whitespace, ' ').trim().toLocaleLowerCase('de');
}

function checkedName(name) {
  if (typeof name !== 'string' || invisible.test(name)) {
    throw new TypeError('Account name must be visible text');
  }
  const clean = name.replace(whitespace, ' ').trim();
  if (!clean) throw new TypeError('Account name must not be empty');
  return clean;
}

function checkedId(id) {
  if (typeof id !== 'string' || !id || id.trim() !== id || invisible.test(id)) {
    throw new TypeError('Account id must be an explicit, nonempty string');
  }
  return id;
}

function checkedCents(value) {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError('startBalanceCents must be a safe integer');
  }
  return value;
}

/**
 * Return a new desktop snapshot with only missing configured accounts appended.
 * All validation finishes before a result is built; input and existing records
 * remain untouched. Persistence of the returned snapshot is the caller's job.
 *
 * Config entry: { id, name, startBalanceCents }.
 */
export function reconcileAdditionalAccounts(data, config = DESKTOP_CONFIG) {
  if (!config || !Array.isArray(config.additionalAccounts)) {
    throw new TypeError('additionalAccounts must be an array');
  }
  // Validate the imported snapshot before considering additions. A dangling
  // reference must not become silently valid because its ID appears in config.
  const snapshot = normalizeDesktopData(data);
  const importedAccounts = snapshot.ledger.accounts;

  const existingById = new Map();
  const existingByName = new Map();
  let maxOrder = 0;
  for (const account of importedAccounts) {
    if (!account || typeof account !== 'object') throw new TypeError('Invalid account');
    const id = checkedId(account.id);
    const name = normalizedName(checkedName(account.name));
    checkedCents(account.startBalanceCents);
    if (existingById.has(id)) throw new Error(`Duplicate account id: ${id}`);
    if (existingByName.has(name)) throw new Error(`Duplicate account name: ${account.name}`);
    if (account.order !== undefined && !Number.isSafeInteger(account.order)) {
      throw new TypeError('Account order must be a safe integer');
    }
    maxOrder = Math.max(maxOrder, account.order ?? 0);
    existingById.set(id, account);
    existingByName.set(name, id);
  }

  const configIds = new Set();
  const configNames = new Set();
  const additions = [];
  for (const entry of config.additionalAccounts) {
    if (!entry || typeof entry !== 'object') throw new TypeError('Invalid additional account');
    const id = checkedId(entry.id);
    const name = checkedName(entry.name);
    const key = normalizedName(name);
    const startBalanceCents = checkedCents(entry.startBalanceCents);
    if (configIds.has(id)) throw new Error(`Duplicate config account id: ${id}`);
    if (configNames.has(key)) throw new Error(`Duplicate config account name: ${name}`);
    configIds.add(id);
    configNames.add(key);

    const current = existingById.get(id);
    if (current) {
      if (normalizedName(current.name) !== key || current.startBalanceCents !== startBalanceCents) {
        throw new Error(`Config would overwrite existing account: ${id}`);
      }
      continue;
    }
    if (existingByName.has(key)) throw new Error(`Account name already exists: ${name}`);
    additions.push({ id, name, startBalanceCents });
  }

  const accounts = [...importedAccounts];
  for (const entry of additions) {
    if (maxOrder > Number.MAX_SAFE_INTEGER - 10) throw new RangeError('Account order overflow');
    maxOrder += 10;
    accounts.push({ ...entry, order: maxOrder, archived: false });
  }
  return normalizeDesktopData({ ...snapshot, ledger: { ...snapshot.ledger, accounts } });
}

export default reconcileAdditionalAccounts;
