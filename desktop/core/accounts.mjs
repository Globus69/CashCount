import { DESKTOP_CONFIG } from '../config.mjs';
import { assertSafeCents, isCalendarDay, normalizeDesktopData } from './model.mjs';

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
      const calibration = snapshot.budget.calibrations?.find(row => row.accountId === id);
      const calibrated = calibration && calibration.originalStartBalanceCents === startBalanceCents &&
        calibration.appliedStartBalanceCents === current.startBalanceCents;
      if (normalizedName(current.name) !== key || (current.startBalanceCents !== startBalanceCents && !calibrated)) {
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

const safeBigCents = value => assertSafeCents(Number(value));

/** Booked balance at the beginning (or end) of a local calendar day. */
export function accountBalanceAt(data, accountId, date, { beginning = false } = {}) {
  if (!isCalendarDay(date)) throw new Error('Bitte einen gültigen Stichtag wählen.');
  const account = data.ledger.accounts.find(row => row.id === accountId);
  if (!account) throw new Error('Bitte ein vorhandenes Konto wählen.');
  let total = BigInt(assertSafeCents(account.startBalanceCents));
  const included = row => beginning ? row.date < date : row.date <= date;
  for (const tx of data.ledger.transactions) {
    if (tx.accountId === accountId && included(tx)) total += BigInt(tx.amountCents) * (tx.type === 'income' ? 1n : -1n);
  }
  for (const tx of data.ledger.transfers) {
    if (!included(tx)) continue;
    if (tx.fromAccountId === accountId) total -= BigInt(tx.amountCents);
    if (tx.toAccountId === accountId) total += BigInt(tx.toAmountCents ?? tx.amountCents);
  }
  return safeBigCents(total);
}

/** Explicit calibration changes only the opening offset, never historical bookings. */
export function previewAccountCalibration(data, { accountId, date, balanceCents }) {
  const next = normalizeDesktopData(data);
  assertSafeCents(balanceCents, 'balanceCents');
  const previousBalanceCents = accountBalanceAt(next, accountId, date, { beginning: true });
  const account = next.ledger.accounts.find(row => row.id === accountId);
  const old = next.budget.calibrations?.find(row => row.accountId === accountId);
  const adjustmentCents = safeBigCents(BigInt(balanceCents) - BigInt(previousBalanceCents));
  const appliedStartBalanceCents = safeBigCents(BigInt(account.startBalanceCents) + BigInt(adjustmentCents));
  const calibration = { accountId, date, balanceCents, appliedStartBalanceCents,
    originalStartBalanceCents: old?.originalStartBalanceCents ?? account.startBalanceCents };
  account.startBalanceCents = appliedStartBalanceCents;
  next.budget.calibrations = [...(next.budget.calibrations ?? []).filter(row => row.accountId !== accountId), calibration];
  return { data: normalizeDesktopData(next), calibration, previousBalanceCents, adjustmentCents };
}
