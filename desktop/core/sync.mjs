import { createEmptyDesktopData, normalizeDesktopData, validateLedger, isCalendarDay, isCalendarMonth } from './model.mjs';
import { convertMobileV2Ledger } from './persistence.mjs';
import { sha256Hex } from './hash.mjs';
import { isCoicopCode } from './coicop.mjs';

export const LEDGER_FILE = 'cashcount-data.json';
export const BUDGET_FILE = 'cashcount-budget-desktop.json';
const secretKey = /(?:token|password|passwd|secret|credential|api[_-]?key|access[_-]?key|authorization|private[_-]?key)/i;
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const copy = v => JSON.parse(JSON.stringify(v));
const fail = (code, message) => Object.assign(new Error(message), { code });

function checkSecrets(value, depth = 0) {
  if (depth > 40) throw fail('SYNC_FORMAT', 'JSON zu tief verschachtelt');
  if (Array.isArray(value)) return value.forEach(v => checkSecrets(v, depth + 1));
  if (!plain(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (secretKey.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) throw fail('SYNC_FORMAT', 'Geheimfeld oder ungültiger Schlüssel im Sync-Datensatz');
    checkSecrets(child, depth + 1);
  }
}
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (plain(value)) return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
export async function fingerprint(value) {
  return sha256Hex(stable(value));
}
// Optionale Verteilungsmatrix-Listen: leer werden sie weder geschrieben noch gehasht. So bleibt die Budgetdatei
// (und jeder bereits gespeicherte Checkpoint-Hash) eines Altstands ohne Matrix byte-identisch; ein altes
// Remote ohne die Felder erscheint nach dem Normalisieren (areas/allocations: []) nicht als lokale Änderung.
const OPTIONAL_BUDGET_LISTS = ['areas', 'allocations'];
const budgetSection = budget => {
  if (!plain(budget)) return budget;
  const out = { ...budget };
  for (const key of OPTIONAL_BUDGET_LISTS) if (Array.isArray(out[key]) && out[key].length === 0) delete out[key];
  return out;
};
// Die Regeliste wird wie die optionalen Matrix-Listen nur geschrieben, wenn sie
// Inhalt hat. Ein leerer Bestand bleibt damit byte-identisch und bestehende
// Checkpoint-Hashes bleiben gueltig.
const catalogHasContent = c => plain(c) && ['storeTypes', 'storeTypeDefaults', 'merchants', 'products'].some(k => Array.isArray(c[k]) && c[k].length > 0);
export const budgetPart = root => ({
  budget: budgetSection(root.budget),
  plans: root.plans,
  goals: root.goals,
  envelopes: root.envelopes,
  refunds: root.refunds,
  annotations: root.annotations ?? [],
  ...(Array.isArray(root.importRules) && root.importRules.length > 0 ? { importRules: root.importRules } : {}),
  ...(Array.isArray(root.receipts) && root.receipts.length > 0 ? { receipts: root.receipts } : {}),
  ...(catalogHasContent(root.catalog) ? { catalog: root.catalog } : {}),
});
const isEmpty = root => {
  const empty = createEmptyDesktopData();
  return stable(root.ledger) === stable(empty.ledger) && stable(budgetPart(root)) === stable(budgetPart(empty));
};
const emptyLedger = ledger => stable(ledger) === stable(createEmptyDesktopData().ledger);
function parseLedger(file) {
  if (!file) return null;
  const value = JSON.parse(file.content);
  if (!plain(value) || !plain(value.meta) || value.meta.app !== 'CashCount' || value.meta.version !== 2) throw fail('SYNC_FORMAT', 'Unbekanntes mobiles Ledger-Format');
  let converted;
  try { converted = convertMobileV2Ledger(value); }
  catch { throw fail('SYNC_FORMAT', 'Mobiles Ledger ohne gültiges Standardkonto'); }
  const safe = converted.ledger;
  const root = createEmptyDesktopData();
  root.ledger = validateLedger(Object.fromEntries(
    ['settings', 'accounts', 'categories', 'transactions', 'transfers', 'recurring'].map(key => [key, safe[key]])
  ));
  // Keep harmless mobile root metadata; strip secrets from records via the
  // shared converter before this raw object can become a future write base.
  for (const key of ['settings', 'accounts', 'categories', 'transactions', 'transfers', 'recurring']) safe[key] = root.ledger[key];
  return { root, raw: safe, importReport: converted.report };
}
function parseBudget(file) {
  if (!file) return null;
  const value = JSON.parse(file.content);
  if (!plain(value) || value.app !== 'CashCountBudgetDesktop' || value.version !== 1 || value.budgetDesktopVersion !== 1 || !Number.isSafeInteger(value.revision) || value.revision < 1 || typeof value.ledgerSha !== 'string' || !value.ledgerSha) throw fail('SYNC_FORMAT', 'Unbekanntes Desktop-Budgetformat');
  checkSecrets(value);
  validateBudgetStructure(value);
  return value;
}
function validateBudgetStructure(v) {
  const bad = () => { throw fail('SYNC_FORMAT', 'Ungültige Desktop-Budgetdatei'); };
  const obj = (x, keys) => { if (!plain(x) || Object.keys(x).some(k => !keys.includes(k))) bad(); };
  const arr = x => { if (!Array.isArray(x)) bad(); return x; };
  const id = x => { if (typeof x !== 'string' || !x.trim()) bad(); };
  const cents = (x, positive = false) => { if (!Number.isSafeInteger(x) || x < (positive ? 1 : 0)) bad(); };
  const day = x => { if (!isCalendarDay(x)) bad(); };
  const month = x => { if (!isCalendarMonth(x)) bad(); };
  const opt = (x, fn) => { if (x != null) fn(x); };
  const trimmed = (x, max = Infinity) => { if (typeof x !== 'string' || !x.length || x !== x.trim() || x.length > max) bad(); };
  const unique = (rows, key) => { if (new Set(rows.map(r => r[key])).size !== rows.length) bad(); };
  const limits = rows => { arr(rows); unique(rows, 'categoryId'); for (const r of rows) { obj(r, ['categoryId','limitCents','purposeId']); id(r.categoryId); cents(r.limitCents); opt(r.purposeId,id); } };
  obj(v.budget,['months','templates','carryovers','calibrations','areas','allocations']); obj(v.plans,['events','links']); obj(v.envelopes,['settings','buckets','allocations']);
  if (v.importRules !== undefined) {
    arr(v.importRules);
    const seenRuleIds = new Set();
    for (const r of v.importRules) {
      obj(r,['id','pattern','target','categoryId','accountId','counterAccountId','recurringId','createdFrom']);
      id(r.id);
      if (seenRuleIds.has(r.id)) bad();
      seenRuleIds.add(r.id);
      trimmed(r.pattern,200);
      opt(r.target,x => { if (!['transfer','expense','income','ignore'].includes(x)) bad(); });
      opt(r.categoryId,id); opt(r.accountId,id); opt(r.counterAccountId,id); opt(r.recurringId,id);
      opt(r.createdFrom,x => trimmed(x,64));
    }
  }
  if (v.catalog !== undefined) {
    const c = v.catalog;
    obj(c,['storeTypes','storeTypeDefaults','merchants','products']);
    const list = k => c[k] === undefined ? [] : arr(c[k]);
    const storeTypes = list('storeTypes'), defaults = list('storeTypeDefaults'), merchants = list('merchants'), products = list('products');
    unique(storeTypes,'id'); unique(defaults,'storeTypeId'); unique(merchants,'id'); unique(products,'id');
    if (merchants.length > 2000 || products.length > 20000) bad();
    const typeNames = new Set();
    for (const r of storeTypes) {
      obj(r,['id','name']); id(r.id); trimmed(r.name,60);
      const folded = r.name.toLowerCase();
      if (typeNames.has(folded)) bad();
      typeNames.add(folded);
    }
    for (const r of defaults) { obj(r,['storeTypeId','categoryId']); id(r.storeTypeId); id(r.categoryId); }
    const aliasStrings = (rows, max) => {
      if (rows === undefined) return;
      arr(rows);
      if (rows.length > 50) bad();
      for (const a of rows) trimmed(a,max);
      if (new Set(rows).size !== rows.length) bad();
    };
    for (const r of merchants) {
      obj(r,['id','name','storeTypeId','aliases','placeIds']); id(r.id); trimmed(r.name,120); opt(r.storeTypeId,id); aliasStrings(r.aliases,120);
      if (r.placeIds !== undefined) { arr(r.placeIds); if (r.placeIds.length > 50) bad(); for (const x of r.placeIds) id(x); }
    }
    for (const r of products) {
      obj(r,['id','name','categoryId','aliases']); id(r.id); trimmed(r.name,120); opt(r.categoryId,id);
      if (r.aliases !== undefined) {
        arr(r.aliases);
        if (r.aliases.length > 50) bad();
        for (const a of r.aliases) { obj(a,['merchantId','originalName']); id(a.merchantId); trimmed(a.originalName,200); }
      }
    }
  }
  if (v.receipts !== undefined) {
    arr(v.receipts); unique(v.receipts,'id');
    for (const r of v.receipts) {
      obj(r,['id','date','store','currency','totalCents','source','direction','photoFileName','fingerprint','bookedAt','accountId','time','address','paymentMethod','receiptNumber','vatCents','discountCents','depositCents','merchantId','storeTypeId','positions']);
      id(r.id); day(r.date); trimmed(r.store,120); cents(r.totalCents);
      if (!['camera','file','manual'].includes(r.source)) bad();
      opt(r.direction,x => { if (!['expense','income'].includes(x)) bad(); });
      opt(r.time,x => { if (typeof x !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(x)) bad(); });
      opt(r.address,x => trimmed(x,200)); opt(r.receiptNumber,x => trimmed(x,60));
      opt(r.paymentMethod,x => { if (!['cash','card','other'].includes(x)) bad(); });
      opt(r.vatCents,x => cents(x)); opt(r.discountCents,x => cents(x)); opt(r.depositCents,x => cents(x));
      opt(r.merchantId,id); opt(r.storeTypeId,id);
      arr(r.positions);
      for (const p of r.positions) {
        obj(p,['id','product','originalName','language','qty','unitPriceCents','amountCents','categoryId','categoryIds','confidence','transactionId','unit','vatRatePercent','discountCents','isDeposit','coicop']);
        id(p.id); trimmed(p.product,120); cents(p.amountCents, true);
        opt(p.unit,x => { if (!['piece','kg','g','l','ml'].includes(x)) bad(); });
        opt(p.vatRatePercent,x => { if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x > 100) bad(); });
        opt(p.discountCents,x => cents(x));
        opt(p.isDeposit,x => { if (x !== true) bad(); });
        opt(p.coicop,x => { if (!isCoicopCode(x)) bad(); });
      }
    }
  }
  if (v.budget.calibrations !== undefined) {
    arr(v.budget.calibrations); unique(v.budget.calibrations,'accountId');
    for (const row of v.budget.calibrations) {
      obj(row,['accountId','date','balanceCents','appliedStartBalanceCents','originalStartBalanceCents']);
      id(row.accountId); day(row.date);
      for (const key of ['balanceCents','appliedStartBalanceCents','originalStartBalanceCents']) if (!Number.isSafeInteger(row[key])) bad();
    }
  }
  for (const key of ['months','templates','carryovers']) arr(v.budget[key]);
  const areaKinds = ['reserve', 'fixed', 'recurring', 'variable', 'envelope', 'oneoff'];
  const costTypes = ['fixed', 'variable', 'one_off'];
  const areaIds = new Set();
  if (v.budget.areas !== undefined) {
    arr(v.budget.areas); unique(v.budget.areas,'id');
    const names = new Set();
    for (const r of v.budget.areas) {
      obj(r,['id','name','kind','order']); id(r.id); trimmed(r.name,60);
      const folded = r.name.toLowerCase();
      if (names.has(folded) || !areaKinds.includes(r.kind)) bad();
      names.add(folded); areaIds.add(r.id);
      if (r.order !== undefined) cents(r.order);
    }
  }
  if (v.budget.allocations !== undefined) {
    arr(v.budget.allocations); unique(v.budget.allocations,'id');
    for (const r of v.budget.allocations) {
      obj(r,['id','month','areaId','label','amountCents','priority','costType','categoryId','bucketId','goalId','recurringId']);
      id(r.id); month(r.month); id(r.areaId); if (!areaIds.has(r.areaId)) bad();
      trimmed(r.label,80); cents(r.amountCents);
      opt(r.priority,x => { if (!['must','should','could'].includes(x)) bad(); });
      opt(r.costType,x => { if (!costTypes.includes(x)) bad(); });
      const refs = ['categoryId','bucketId','goalId','recurringId'].filter(k => r[k] != null);
      if (refs.length > 1) bad();
      for (const k of refs) id(r[k]);
    }
  }
  for (const key of ['events','links']) arr(v.plans[key]);
  for (const key of ['buckets','allocations']) arr(v.envelopes[key]);
  arr(v.goals); arr(v.refunds);
  unique(v.budget.months,'month'); unique(v.budget.templates,'id'); unique(v.budget.carryovers,'month');
  for (const r of v.budget.months) { obj(r,['month','limitCents','categoryLimits','templateId']); month(r.month); opt(r.limitCents,cents); limits(r.categoryLimits); opt(r.templateId,id); }
  for (const r of v.budget.templates) { obj(r,['id','name','limitCents','categoryLimits']); id(r.id); id(r.name); opt(r.limitCents,cents); limits(r.categoryLimits); }
  for (const r of v.budget.carryovers) { obj(r,['month','mode']); month(r.month); if (!['off','positive','signed'].includes(r.mode)) bad(); }
  unique(v.goals,'id');
  for (const r of v.goals) { obj(r,['id','name','targetCents','monthlyContributionCents','dueDate','startMonth','categoryId','archived','purposeId','assignments']); id(r.id); id(r.name); cents(r.targetCents); cents(r.monthlyContributionCents); opt(r.dueDate,day); opt(r.startMonth,month); opt(r.categoryId,id); opt(r.purposeId,id); if (r.archived !== undefined && typeof r.archived !== 'boolean') bad(); if (r.assignments !== undefined) { arr(r.assignments); unique(r.assignments,'id'); for (const a of r.assignments) { obj(a,['id','month','assignedCents']); id(a.id); month(a.month); cents(a.assignedCents); } } }
  unique(v.plans.events,'id'); unique(v.plans.links,'id');
  for (const r of v.plans.events) { obj(r,['id','date','amountCents','type','accountId','fromAccountId','toAccountId','categoryId','goalId','purposeId','recurringId','occurrenceDate','note']); id(r.id); day(r.date); cents(r.amountCents,true); if (!['expense','income','transfer'].includes(r.type)) bad(); if (r.type === 'transfer') { id(r.fromAccountId); id(r.toAccountId); if (r.fromAccountId === r.toAccountId || r.accountId != null || r.categoryId != null) bad(); } else { id(r.accountId); id(r.categoryId); if (r.fromAccountId != null || r.toAccountId != null) bad(); } for (const k of ['goalId','purposeId','recurringId']) opt(r[k],id); opt(r.occurrenceDate,day); if (r.note !== undefined && typeof r.note !== 'string') bad(); }
  for (const r of v.plans.links) { obj(r,['id','eventId','transactionId','transferId','amountCents','occurrenceDate']); id(r.id); id(r.eventId); if ((r.transactionId != null) === (r.transferId != null)) bad(); opt(r.transactionId,id); opt(r.transferId,id); opt(r.amountCents,x=>cents(x,true)); opt(r.occurrenceDate,day); }
  unique(v.envelopes.buckets,'id'); unique(v.envelopes.allocations,'id');
  for (const r of v.envelopes.buckets) { obj(r,['id','name','categoryIds','goalId','archived']); id(r.id); id(r.name); arr(r.categoryIds); r.categoryIds.forEach(id); opt(r.goalId,id); if (new Set(r.categoryIds).size !== r.categoryIds.length || r.archived !== undefined && typeof r.archived !== 'boolean') bad(); }
  if (v.envelopes.settings !== null) { obj(v.envelopes.settings,['fundingAccountIds','overdraft']); arr(v.envelopes.settings.fundingAccountIds); if (!v.envelopes.settings.fundingAccountIds.length) bad(); v.envelopes.settings.fundingAccountIds.forEach(id); if (new Set(v.envelopes.settings.fundingAccountIds).size !== v.envelopes.settings.fundingAccountIds.length || !['reject','allowNegative'].includes(v.envelopes.settings.overdraft)) bad(); }
  for (const r of v.envelopes.allocations) { obj(r,['id','month','bucketId','amountCents']); id(r.id); month(r.month); id(r.bucketId); cents(r.amountCents); }
  unique(v.refunds,'id'); for (const r of v.refunds) { obj(r,['id','expenseTransactionId','refundTransactionId','amountCents']); id(r.id); id(r.expenseTransactionId); id(r.refundTransactionId); cents(r.amountCents,true); }
  if (v.annotations !== undefined) {
    arr(v.annotations);
    const seenTransactions = new Set();
    for (const r of v.annotations) {
      obj(r, ['transactionId', 'costType', 'scope', 'merchant', 'location', 'tags', 'note']);
      trimmed(r.transactionId);
      if (seenTransactions.has(r.transactionId)) bad();
      seenTransactions.add(r.transactionId);
      opt(r.costType, x => { if (!['fixed', 'variable', 'one_off'].includes(x)) bad(); });
      opt(r.scope, x => { if (!['private', 'business'].includes(x)) bad(); });
      opt(r.merchant, x => trimmed(x, 120));
      opt(r.location, x => trimmed(x, 120));
      opt(r.note, x => trimmed(x, 500));
      if (r.tags !== undefined) {
        arr(r.tags);
        if (r.tags.length > 20) bad();
        const seenTags = new Set();
        for (const tag of r.tags) {
          trimmed(tag, 40);
          const folded = tag.toLowerCase();
          if (seenTags.has(folded)) bad();
          seenTags.add(folded);
        }
      }
    }
  }
}
function conflict(reason, localChanged, remoteChanged, files) {
  return { reason, localChanged, remoteChanged, files: copy(files), choices: ['useRemote', 'useLocal', 'cancel'] };
}
// Ursache statt Genericum: der Pfad benennt nur Schema und Index, keine Nutzdaten.
const REMOTE_HINTS = {
  REFERENCE: 'Verweis auf einen nicht vorhandenen Eintrag',
  DUPLICATE: 'doppelte ID im Bestand',
  UNKNOWN_FIELD: 'unbekanntes Feld',
  DATE: 'ungültiges Datum', MONTH: 'ungültiger Monat', DATE_RANGE: 'ungültiger Zeitraum',
  CENTS: 'ungültiger Betrag', CENTS_OVERFLOW: 'Betrag zu groß',
  ID: 'ungültige ID', NAME: 'ungültiger Name', ENUM: 'ungültiger Wert',
  INTEGER: 'ungültiger Zahlenwert', BOOLEAN: 'ungültiger Wahrheitswert',
  ARRAY: 'unerwartete Liste', OBJECT: 'unerwarteter Datensatz',
  CATEGORY_CYCLE: 'zyklische Kategoriehierarchie', JSON: 'ungültiger JSON-Wert',
};
const invalidRemote = (error) => ({
  status: 'invalid',
  error: {
    code: 'SYNC_FORMAT',
    message: 'Remote-Daten sind ungültig' + (error?.code && REMOTE_HINTS[error.code]
      ? ': ' + REMOTE_HINTS[error.code] + (error.path ? ' (' + error.path + ')' : '')
      : ''),
  },
});
async function remoteState(transport) {
  const [ledgerRead, budgetRead] = await Promise.all([transport.readFile(LEDGER_FILE), transport.readFile(BUDGET_FILE)]);
  const ledgerFile = ledgerRead?.missing ? null : ledgerRead;
  const budgetFile = budgetRead?.missing ? null : budgetRead;
  const files = { ledgerSha: ledgerFile?.sha ?? null, budgetSha: budgetFile?.sha ?? null };
  if (budgetFile && !ledgerFile) throw fail('SYNC_FORMAT', 'Budgetdatei ohne Ledgerdatei');
  if (!ledgerFile) return { data: null, files, rawLedger: null, budgetRevision: 0, budgetLedgerSha: null };
  const parsed = parseLedger(ledgerFile);
  const budget = parseBudget(budgetFile);
  if (budget) {
    for (const key of ['budget', 'plans', 'goals', 'envelopes', 'refunds']) parsed.root[key] = budget[key];
    parsed.root.annotations = budget.annotations ?? [];
    parsed.root.importRules = budget.importRules ?? [];
    // Belege liegen in der Budgetdatei; ohne diese Zeile leerte ein Pull sie.
    parsed.root.receipts = budget.receipts ?? [];
    parsed.root.catalog = budget.catalog ?? createEmptyDesktopData().catalog;
  }
  // The ledger is validated on its own in parseLedger. During a partial write,
  // every old budget section can still refer to removed ledger IDs.
  let data, combinationError;
  try { data = normalizeDesktopData(parsed.root); }
  catch (error) { combinationError = error; }
  return { data, combinationError, files, rawLedger: parsed.raw, ledger: parsed.root.ledger, importReport: parsed.importReport,
    budgetRevision: budget?.revision ?? 0, budgetLedgerSha: budget?.ledgerSha ?? null };
}
async function baseCheckpoint(remote) {
  return {
    version: 1,
    ...remote.files,
    ledgerHash: remote.data ? await fingerprint(remote.data.ledger) : null,
    budgetHash: remote.data ? await fingerprint(budgetPart(remote.data)) : null,
    budgetRevision: remote.budgetRevision,
  };
}
function checkPoint(value) {
  if (!plain(value) || value.version !== 1 ||
      ![null, 'string'].includes(value.ledgerSha === null ? null : typeof value.ledgerSha) ||
      ![null, 'string'].includes(value.budgetSha === null ? null : typeof value.budgetSha) ||
      ![null, 'string'].includes(value.ledgerHash === null ? null : typeof value.ledgerHash) ||
      ![null, 'string'].includes(value.budgetHash === null ? null : typeof value.budgetHash) ||
      !Number.isSafeInteger(value.budgetRevision) || value.budgetRevision < 0) throw fail('SYNC_CHECKPOINT', 'Ungültiger Sync-Checkpoint');
  return value;
}
async function changes(local, remote, checkpoint) {
  const localLedgerHash = await fingerprint(local.ledger);
  const localBudgetHash = await fingerprint(budgetPart(local));
  const localChanged = checkpoint.ledgerHash !== localLedgerHash || checkpoint.budgetHash !== localBudgetHash;
  const remoteChanged = checkpoint.ledgerSha !== remote.files.ledgerSha || checkpoint.budgetSha !== remote.files.budgetSha;
  return { localChanged, remoteChanged, localLedgerHash, localBudgetHash };
}

export function createSyncClient(transport) {
  if (!transport || typeof transport.readFile !== 'function' || typeof transport.writeFile !== 'function') throw fail('SYNC_TRANSPORT', 'Sync-Transport fehlt');
  let lastInspection = null;
  async function inspect(localInput, checkpoint = null) {
    const local = normalizeDesktopData(localInput);
    checkSecrets(local);
    let remote;
    try { remote = await remoteState(transport); }
    catch (error) {
      if (error.code === 'SYNC_FORMAT' || error instanceof SyntaxError || error.name === 'ModelValidationError') return invalidRemote(error);
      throw error;
    }
    const base = checkpoint ? checkPoint(checkpoint) : remote.combinationError ? null : await baseCheckpoint(remote);
    if (remote.combinationError && base?.pendingBudget && (base.ledgerSha !== remote.files.ledgerSha || base.budgetSha !== remote.files.budgetSha || base.budgetRevision !== remote.budgetRevision))
      return { status: 'conflict', checkpoint: base, conflict: conflict('remoteChanged', true, true, remote.files) };
    if (remote.combinationError && !base?.pendingBudget)
      return invalidRemote(remote.combinationError);
    if (base?.pendingBudget && base.ledgerSha === remote.files.ledgerSha && base.budgetSha === remote.files.budgetSha && base.budgetRevision === remote.budgetRevision) {
      lastInspection = copy(remote.files);
      return { status: 'ready', remote: remote.data ?? null, checkpoint: base, remoteCheckpoint: base, pendingBudget: true, localChanged: true, remoteChanged: false, importReport: remote.importReport };
    }
    const remoteCheckpoint = await baseCheckpoint(remote);
    lastInspection = copy(remote.files);
    const delta = await changes(local, remote, base);
    const initialDivergence = !checkpoint && remote.data && !isEmpty(local) && delta.localChanged;
    if (initialDivergence || (delta.localChanged && delta.remoteChanged)) return {
      status: 'conflict', remote: remote.data, checkpoint: { ...base, conflicted: true, selectedRemote: copy(remote.files) }, remoteCheckpoint,
      ledgerAdvancedSinceBudget: !!remote.budgetLedgerSha && remote.budgetLedgerSha !== remote.files.ledgerSha,
      conflict: conflict('bothChanged', delta.localChanged, delta.remoteChanged, remote.files),
    };
    return { status: 'ready', remote: remote.data, checkpoint: base, remoteCheckpoint, localChanged: delta.localChanged, remoteChanged: delta.remoteChanged,
      ledgerAdvancedSinceBudget: !!remote.budgetLedgerSha && remote.budgetLedgerSha !== remote.files.ledgerSha, importReport: remote.importReport };
  }
  async function pull(localInput, checkpoint = null, { resolution } = {}) {
    const selected = lastInspection;
    const result = await inspect(localInput, checkpoint);
    if (result.status === 'invalid') return result;
    if (resolution === 'useRemote' && (!selected || selected.ledgerSha !== result.remoteCheckpoint.ledgerSha || selected.budgetSha !== result.remoteCheckpoint.budgetSha)) {
      return { status: 'conflict', remote: result.remote, checkpoint: result.checkpoint,
        conflict: conflict('remoteChangedAfterChoice', true, true, { ledgerSha: result.remoteCheckpoint.ledgerSha, budgetSha: result.remoteCheckpoint.budgetSha }) };
    }
    if (result.status === 'conflict' && resolution !== 'useRemote') return result;
    if (result.status === 'ready' && result.localChanged && !isEmpty(normalizeDesktopData(localInput)) && resolution !== 'useRemote') {
      return { status: 'conflict', remote: result.remote, checkpoint: result.checkpoint, conflict: conflict('localChanges', true, result.remoteChanged, { ledgerSha: result.checkpoint.ledgerSha, budgetSha: result.checkpoint.budgetSha }) };
    }
    if (!result.remote) return { status: 'invalid', error: { code: 'SYNC_EMPTY_REMOTE', message: 'Remote-Ledger fehlt' } };
    return { status: 'pulled', data: copy(result.remote), checkpoint: result.remoteCheckpoint, importReport: result.importReport,
      ledgerAdvancedSinceBudget: result.ledgerAdvancedSinceBudget };
  }
  async function push(localInput, checkpointInput, { confirmed = false, resolution, expectedRemote } = {}) {
    if (!confirmed) throw fail('SYNC_CONFIRMATION_REQUIRED', 'Sync benötigt eine ausdrückliche Bestätigung');
    const local = normalizeDesktopData(localInput);
    checkSecrets(local);
    const checkpoint = checkPoint(checkpointInput);
    let remote;
    try { remote = await remoteState(transport); }
    catch (error) {
      if (error.code === 'SYNC_FORMAT' || error instanceof SyntaxError || error.name === 'ModelValidationError') return { ...invalidRemote(error), checkpoint };
      throw error;
    }
    if (emptyLedger(local.ledger) && remote.rawLedger && !emptyLedger(remote.rawLedger))
      return { status: 'invalid', checkpoint, error: { code: 'SYNC_EMPTY_LEDGER', message: 'Leeres lokales Ledger darf vorhandenen Remote-Bestand nicht ersetzen' } };
    if (checkpoint.pendingBudget) {
      if (checkpoint.ledgerSha !== remote.files.ledgerSha || checkpoint.budgetSha !== remote.files.budgetSha || checkpoint.budgetRevision !== remote.budgetRevision)
        return { status: 'conflict', checkpoint, conflict: conflict('remoteChanged', true, true, remote.files) };
      if (checkpoint.ledgerHash !== await fingerprint(local.ledger))
        return { status: 'conflict', checkpoint, conflict: conflict('localLedgerChangedDuringRetry', true, false, remote.files) };
      // Validate the final cross-file candidate before the retry write.
      try { normalizeDesktopData({ ...local, ledger: remote.ledger }); }
      catch { return { status: 'invalid', checkpoint, error: { code: 'SYNC_FORMAT', message: 'Retry-Kandidat ist ungültig' } }; }
      const content = { app: 'CashCountBudgetDesktop', version: 1, revision: remote.budgetRevision + 1, ledgerSha: checkpoint.ledgerSha, budgetDesktopVersion: 1, ...copy(budgetPart(local)) };
      try {
        const saved = await transport.writeFile(BUDGET_FILE, JSON.stringify(content), checkpoint.budgetSha);
        const next = { ...checkpoint, budgetSha: saved.sha, budgetHash: await fingerprint(budgetPart(local)), budgetRevision: content.revision };
        delete next.pendingBudget;
        const verified = await remoteState(transport);
        if (verified.combinationError || verified.files.ledgerSha !== next.ledgerSha || verified.files.budgetSha !== next.budgetSha)
          return { status: 'partial', checkpoint: next, error: { code: 'SYNC_RACE', message: 'Remote-Dateien änderten sich während des Syncs' } };
        return { status: 'synced', checkpoint: next };
      } catch (error) {
        if (error.code === 'GITHUB_CONFLICT') return { status: 'conflict', checkpoint, conflict: conflict('shaConflict', true, true, remote.files) };
        return { status: 'partial', checkpoint, error: { code: error.code ?? 'SYNC_WRITE', message: 'Budget-Sync unbestätigt; Remote erneut prüfen' } };
      }
    }
    if (remote.combinationError) return { ...invalidRemote(remote.combinationError), checkpoint };
    const delta = await changes(local, remote, checkpoint);
    const selectedRemote = expectedRemote ?? checkpoint.selectedRemote;
    const explicitLocal = resolution === 'useLocal' && plain(selectedRemote) &&
      selectedRemote.ledgerSha === remote.files.ledgerSha && selectedRemote.budgetSha === remote.files.budgetSha;
    if (checkpoint.conflicted && !explicitLocal || delta.remoteChanged && !explicitLocal || checkpoint.ledgerSha === null && remote.data && !explicitLocal) {
      return { status: 'conflict', checkpoint, remote: remote.data, conflict: conflict('remoteChanged', delta.localChanged, true, remote.files) };
    }
    const base = explicitLocal ? await baseCheckpoint(remote) : checkpoint;
    if (isEmpty(local) && !remote.data) return { status: 'invalid', checkpoint, error: { code: 'SYNC_EMPTY_LEDGER', message: 'Leeres Ledger wird nicht automatisch veröffentlicht' } };
    const ledgerChanged = base.ledgerHash !== delta.localLedgerHash || !remote.data;
    const budgetChanged = base.budgetHash !== delta.localBudgetHash || !remote.data;
    if (remote.data && !ledgerChanged && !budgetChanged && !base.pendingBudget) return { status: 'synced', checkpoint: base };
    let next = { ...base };
    let wroteLedger = false;
    let wroteBudget = false;
    try {
      if (ledgerChanged) {
        const ledger = { ...(remote.rawLedger ?? {}), meta: remote.rawLedger?.meta ?? { app: 'CashCount', version: 2 }, ...copy(local.ledger) };
        const saved = await transport.writeFile(LEDGER_FILE, JSON.stringify(ledger), base.ledgerSha);
        next.ledgerSha = saved.sha;
        next.ledgerHash = delta.localLedgerHash;
        next.pendingBudget = true;
        wroteLedger = true;
      }
      if (budgetChanged || ledgerChanged || base.pendingBudget || !remote.files.budgetSha) {
        const content = { app: 'CashCountBudgetDesktop', version: 1, revision: remote.budgetRevision + 1, ledgerSha: next.ledgerSha, budgetDesktopVersion: 1, ...copy(budgetPart(local)) };
        const saved = await transport.writeFile(BUDGET_FILE, JSON.stringify(content), base.budgetSha);
        next.budgetSha = saved.sha;
        next.budgetHash = delta.localBudgetHash;
        next.budgetRevision = content.revision;
        delete next.pendingBudget;
        wroteBudget = true;
      }
      const verified = await remoteState(transport);
      if (verified.files.ledgerSha !== next.ledgerSha || verified.files.budgetSha !== next.budgetSha) {
        return { status: 'partial', checkpoint: next, remote: verified.data, conflict: conflict('postWriteRace', true, true, verified.files), error: { code: 'SYNC_RACE', message: 'Remote-Dateien änderten sich während des Syncs' } };
      }
      return { status: 'synced', checkpoint: next };
    } catch (error) {
      if (wroteLedger || wroteBudget) return { status: 'partial', checkpoint: next, error: { code: error.code ?? 'SYNC_WRITE', message: 'Sync-Abschluss unbestätigt; Remote erneut prüfen' } };
      if (error.code === 'GITHUB_CONFLICT') return { status: 'conflict', checkpoint, conflict: conflict('shaConflict', delta.localChanged, true, remote.files) };
      throw error;
    }
  }
  return { inspect, pull, push };
}
