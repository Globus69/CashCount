import { isCoicopCode } from './coicop.mjs';

export const BUDGET_DESKTOP_VERSION = 1;
// Verteilungsmatrix: budget.areas[] / budget.allocations[] (siehe CONTRACT.md).
export const AREA_KINDS = Object.freeze(['reserve', 'fixed', 'recurring', 'variable', 'envelope', 'oneoff']);
export const ALLOCATION_PRIORITIES = Object.freeze(['must', 'should', 'could']);
export const ALLOCATION_COST_TYPES = Object.freeze(['fixed', 'variable', 'one_off']);
// Das Ziel einer Import-Zuordnungsregel: was mit der Zeile gebucht wird.
export const RULE_TARGETS = Object.freeze(['transfer', 'expense', 'income', 'ignore']);
// Die Intervalle einer wiederkehrenden Buchung. `quarterly` und `halfyearly`
// kamen mit der Vertragserkennung dazu (Auftrag P4/P7).
export const RECURRING_INTERVALS = Object.freeze(['daily', 'weekly', 'monthly', 'quarterly', 'halfyearly', 'yearly']);
// Die Arten eines Vertrags (`recurring[].kind`).
export const CONTRACT_KINDS = Object.freeze([
  'insurance', 'subscription', 'rent', 'mooring', 'utilities',
  'telecom', 'loan', 'membership', 'tax', 'other',
]);
// Die Zustaende eines Vertrags (`recurring[].status`).
export const CONTRACT_STATUSES = Object.freeze(['active', 'paused', 'ended']);
// Die Herkunft eines Belegs (`receipts[].source`): Kamera, Bilddatei oder Handeingabe.
export const RECEIPT_SOURCES = Object.freeze(['camera', 'file', 'manual']);
// Die Buchungsart eines Belegs (`receipts[].direction`): Ausgabe (Eingangsrechnung)
// oder Einnahme (Ausgangsrechnung). Der Beleg erkennt seine Art selbst.
export const RECEIPT_DIRECTIONS = Object.freeze(['expense', 'income']);

export class ModelValidationError extends Error {
  constructor(code, path, message = code) {
    super(`${path}: ${message}`);
    this.name = 'ModelValidationError';
    this.code = code;
    this.path = path;
  }
}

const fail = (code, path, message) => { throw new ModelValidationError(code, path, message); };
const object = (v, p) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v) || Object.getPrototypeOf(v) !== Object.prototype)
    fail('OBJECT', p, 'plain object required');
  return v;
};
const array = (v, p) => Array.isArray(v) ? v : fail('ARRAY', p, 'array required');
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const fields = (o, allowed, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) fail('UNKNOWN_FIELD', `${p}.${k}`);
};
const id = (v, p) => typeof v === 'string' && v.trim() && v === v.trim() ? v : fail('ID', p);
const name = (v, p) => typeof v === 'string' && v.trim() ? v : fail('NAME', p);
const bool = (v, p) => typeof v === 'boolean' ? v : fail('BOOLEAN', p);
const enumValue = (v, values, p) => values.includes(v) ? v : fail('ENUM', p);
const trimmedText = (max) => (v, p) => (
  typeof v === 'string' && v.trim() && v === v.trim() && v.length <= max ? v : fail('STRING', p)
);
const optional = (o, k, fn, p, nullable = false) => {
  if (!own(o, k)) return;
  if (o[k] === null && nullable) return;
  fn(o[k], `${p}.${k}`);
};
const required = (o, k, fn, p) => fn(o[k], `${p}.${k}`);
const unique = (rows, key, p) => {
  const seen = new Set();
  rows.forEach((r, i) => {
    const value = r[key];
    if (seen.has(value)) fail('DUPLICATE', `${p}[${i}].${key}`);
    seen.add(value);
  });
};
const ref = (value, set, p) => { if (!set.has(value)) fail('REFERENCE', p); };

export function assertSafeCents(value, path = 'amountCents', { positive = false, nonnegative = false } = {}) {
  if (!Number.isSafeInteger(value)) fail('CENTS', path, 'safe integer cents required');
  if (positive && value <= 0) fail('CENTS', path, 'positive cents required');
  if (nonnegative && value < 0) fail('CENTS', path, 'nonnegative cents required');
  return value;
}

export function addCents(...values) {
  let total = 0;
  values.forEach((value, i) => {
    assertSafeCents(value, `values[${i}]`);
    total += value;
    if (!Number.isSafeInteger(total)) fail('CENTS_OVERFLOW', `values[${i}]`);
  });
  return total;
}

export function isCalendarDay(value) {
  if (typeof value !== 'string' || !/^(\d{4})-(\d{2})-(\d{2})$/.test(value)) return false;
  const year = +value.slice(0, 4), month = +value.slice(5, 7), day = +value.slice(8, 10);
  if (year < 1 || month < 1 || month > 12) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= days[month - 1];
}
export function isCalendarMonth(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value.slice(0, 4) !== '0000';
}
export function monthOfDay(value) {
  if (!isCalendarDay(value)) fail('DATE', 'date');
  return value.slice(0, 7);
}
const day = (v, p) => isCalendarDay(v) ? v : fail('DATE', p);
// Eine Waehrungskennung: drei bis fuenf Grossbuchstaben (EUR, USD, ...).
const currency = (v, p) => typeof v === 'string' && /^[A-Z]{3,5}$/.test(v) ? v : fail('CURRENCY', p);
const month = (v, p) => isCalendarMonth(v) ? v : fail('MONTH', p);
const cents = (v, p) => assertSafeCents(v, p);
const positive = (v, p) => assertSafeCents(v, p, { positive: true });
const nonnegative = (v, p) => assertSafeCents(v, p, { nonnegative: true });

// Copy only JSON data. Rejected values cannot be serialized or silently discarded.
function clone(value, p, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : fail('JSON', p);
  if (typeof value !== 'object' || seen.has(value)) fail('JSON', p);
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) fail('JSON', p);
  seen.add(value);
  const out = Array.isArray(value) ? [] : {};
  for (const [k, v] of Object.entries(value)) {
    if (k === '__proto__') fail('JSON', `${p}.${k}`);
    out[k] = clone(v, `${p}.${k}`, seen);
  }
  seen.delete(value);
  return out;
}

const ledgerKeys = ['settings', 'accounts', 'categories', 'transactions', 'transfers', 'recurring'];
const leaf = (categoryId, categories) => {
  const c = categories.get(categoryId);
  return (c?.type === 'expense' || c?.type === 'both') && ![...categories.values()].some(x => x.parentId === categoryId);
};
const acceptsFlow = (category, type) => category.type === type || category.type === 'both';
const validateCategoryLimits = (limits, categories, p) => {
  array(limits, p); unique(limits, 'categoryId', p);
  let total = 0;
  limits.forEach((row, i) => {
    const q = `${p}[${i}]`; object(row, q); fields(row, ['categoryId', 'limitCents', 'purposeId'], q);
    id(row.categoryId, `${q}.categoryId`); nonnegative(row.limitCents, `${q}.limitCents`);
    optional(row, 'purposeId', id, q);
    if (!leaf(row.categoryId, categories)) fail('REFERENCE', `${q}.categoryId`);
    total = addCents(total, row.limitCents);
  });
  return total;
};

// Die optionalen Vertragsfelder einer wiederkehrenden Buchung. Sie sind
// additiv: fehlen sie, bleibt die Regel gueltig und lesbar (Auftrag P4/P7).
const validateContractFields = (r, p) => {
  optional(r, 'kind', (v, q) => enumValue(v, CONTRACT_KINDS, q), p);
  optional(r, 'status', (v, q) => enumValue(v, CONTRACT_STATUSES, q), p);
  optional(r, 'provider', trimmedText(120), p);
  optional(r, 'subtype', trimmedText(120), p);
  optional(r, 'expectedAmountCents', nonnegative, p);
  optional(r, 'amountToleranceCents', nonnegative, p);
  optional(r, 'toleranceDays', (v, q) => {
    if (!Number.isSafeInteger(v) || v < 0 || v > 366) fail('INTEGER', q);
  }, p);
  optional(r, 'autoBook', bool, p);
  optional(r, 'createdFrom', trimmedText(64), p);
  optional(r, 'match', (v, q) => {
    object(v, q);
    array(v.patterns, `${q}.patterns`);
    if (v.patterns.length === 0) fail('ARRAY', `${q}.patterns`);
    v.patterns.forEach((pattern, index) => trimmedText(200)(pattern, `${q}.patterns[${index}]`));
    optional(v, 'accountId', id, q);
  }, p);
  optional(r, 'attributes', (v, q) => {
    object(v, q);
    for (const [key, value] of Object.entries(v)) {
      if (!key.trim() || key.length > 40) fail('STRING', `${q}.${key}`);
      const type = typeof value;
      if (type !== 'string' && type !== 'number' && type !== 'boolean') fail('JSON', `${q}.${key}`);
      if (type === 'string' && value.length > 200) fail('STRING', `${q}.${key}`);
    }
  }, p);
  optional(r, 'amountHistory', (v, q) => {
    array(v, q);
    v.forEach((entry, index) => {
      const e = `${q}[${index}]`;
      object(entry, e);
      day(entry.date, `${e}.date`);
      nonnegative(entry.fromCents, `${e}.fromCents`);
      nonnegative(entry.toCents, `${e}.toCents`);
    });
  }, p);
};

export function validateLedger(input) {
  const raw = object(input, 'ledger'); fields(raw, ledgerKeys, 'ledger');
  const l = clone(raw, 'ledger');
  if (l.settings === undefined) l.settings = {};
  object(l.settings, 'ledger.settings');
  for (const key of ledgerKeys.slice(1)) if (l[key] === undefined) l[key] = [];
  for (const key of ledgerKeys.slice(1)) {
    array(l[key], `ledger.${key}`);
    l[key].forEach((row, i) => { object(row, `ledger.${key}[${i}]`); id(row.id, `ledger.${key}[${i}].id`); });
    unique(l[key], 'id', `ledger.${key}`);
  }
  const accounts = new Map(l.accounts.map(x => [x.id, x]));
  const categories = new Map(l.categories.map(x => [x.id, x]));
  optional(l.settings, 'defaultAccountId', (v,p) => ref(id(v,p), accounts,p), 'ledger.settings', true);
  const names = new Set();
  l.accounts.forEach((a,i) => {
    const p = `ledger.accounts[${i}]`; name(a.name, `${p}.name`); cents(a.startBalanceCents, `${p}.startBalanceCents`);
    if (names.has(a.name)) fail('DUPLICATE', `${p}.name`); names.add(a.name);
    optional(a, 'order', (v,q) => Number.isSafeInteger(v) || fail('INTEGER', q), p);
    optional(a, 'archived', bool, p);
  });
  l.categories.forEach((c,i) => {
    const p = `ledger.categories[${i}]`; name(c.name, `${p}.name`);
    enumValue(c.type, ['expense','income','both'], `${p}.type`);
    if (c.parentId != null) {
      ref(id(c.parentId, `${p}.parentId`), categories, `${p}.parentId`);
    }
    optional(c, 'archived', bool, p);
    // Zweck (COICOP-Abteilung "01"-"13"), optional.
    optional(c, 'coicop', (v, q) => isCoicopCode(v) || fail('ENUM', q), p);
  });
  l.categories.forEach((c,i) => {
    const seen = new Set([c.id]); let parent = c.parentId;
    while (parent != null) {
      if (seen.has(parent)) fail('CATEGORY_CYCLE', `ledger.categories[${i}].parentId`);
      seen.add(parent); parent = categories.get(parent).parentId;
    }
  });
  const checkFlow = (t,p,requireCategory=true) => {
    enumValue(t.type, ['expense','income'], `${p}.type`);
    positive(t.amountCents, `${p}.amountCents`);
    ref(id(t.accountId, `${p}.accountId`), accounts, `${p}.accountId`);
    const categoryId = id(t.categoryId, `${p}.categoryId`);
    const category = categories.get(categoryId);
    if (category) {
      if (!acceptsFlow(category, t.type)) fail('REFERENCE', `${p}.categoryId`);
    } else if (requireCategory) {
      fail('REFERENCE', `${p}.categoryId`);
    }
  };
  l.recurring.forEach((r,i) => {
    const p = `ledger.recurring[${i}]`; checkFlow(r,p,true);
    enumValue(r.interval, RECURRING_INTERVALS, `${p}.interval`);
    day(r.startDate, `${p}.startDate`);
    optional(r, 'endDate', day, p, true); optional(r, 'lastRun', day, p, true); optional(r, 'active', bool, p);
    if (r.endDate && r.endDate < r.startDate) fail('DATE_RANGE', `${p}.endDate`);
    if (r.anchorDay != null) {
      const anchor = r.anchorDay;
      const valid = Number.isSafeInteger(anchor) && (
        (r.interval === 'daily' && anchor === 1) ||
        (r.interval === 'weekly' && anchor >= 0 && anchor <= 6) ||
        (r.interval === 'monthly' && anchor >= 1 && anchor <= 31) ||
        (r.interval === 'quarterly' && anchor >= 1 && anchor <= 31) ||
        (r.interval === 'halfyearly' && anchor >= 1 && anchor <= 31) ||
        (r.interval === 'yearly' && anchor === Number(r.startDate.slice(8, 10)))
      );
      if (!valid) fail('INTEGER', `${p}.anchorDay`);
    }
    validateContractFields(r, p);
  });
  l.transactions.forEach((t,i) => {
    const p = `ledger.transactions[${i}]`; checkFlow(t,p,false); day(t.date, `${p}.date`);
    // Historical provenance survives deletion of a recurring rule or category in the mobile app.
    if (t.recurringId != null) id(t.recurringId, `${p}.recurringId`);
    // Flags: zusaetzliche Kategorien derselben Buchung (z. B. ein Einkauf im
    // Laden, der Lebensmittel und Urlaub betrifft). Unbekanntes Zusatzfeld fuer
    // das mobile Ledger v2 - dort wird es unveraendert mitgefuehrt.
    // Schlagworte: optional, hoechstens 12, je 1-40 Zeichen getrimmt, ohne Dubletten.
    if (own(t, 'tags') && t.tags != null) {
      array(t.tags, `${p}.tags`);
      if (t.tags.length > 12) fail('ARRAY', `${p}.tags`, 'at most 12 tags allowed');
      const seenTags = new Set();
      t.tags.forEach((tag, index) => {
        const q = `${p}.tags[${index}]`;
        trimmedText(40)(tag, q);
        const key = tag.toLocaleLowerCase('de-DE');
        if (seenTags.has(key)) fail('DUPLICATE', q);
        seenTags.add(key);
      });
    }
    if (own(t, 'categoryIds') && t.categoryIds != null) {
      array(t.categoryIds, `${p}.categoryIds`);
      if (t.categoryIds.length > 12) fail('ARRAY', `${p}.categoryIds`, 'at most 12 flags allowed');
      const flags = new Set();
      t.categoryIds.forEach((categoryId, index) => {
        const q = `${p}.categoryIds[${index}]`;
        id(categoryId, q);
        if (flags.has(categoryId)) fail('DUPLICATE', q);
        flags.add(categoryId);
        const category = categories.get(categoryId);
        if (category && !acceptsFlow(category, t.type)) fail('REFERENCE', q);
      });
    }
  });
  const transactionIds = new Set(l.transactions.map(x => x.id));
  l.transfers.forEach((t,i) => {
    const p = `ledger.transfers[${i}]`;
    if (transactionIds.has(t.id)) fail('DUPLICATE', `${p}.id`);
    day(t.date, `${p}.date`); positive(t.amountCents, `${p}.amountCents`);
    ref(id(t.fromAccountId, `${p}.fromAccountId`), accounts, `${p}.fromAccountId`);
    ref(id(t.toAccountId, `${p}.toAccountId`), accounts, `${p}.toAccountId`);
    if (t.fromAccountId === t.toAccountId) fail('REFERENCE', `${p}.toAccountId`);
    // Mehrwaehrungs-Umbuchung: der Betrag im Zielkonto kann sich vom Betrag im
    // Quellkonto unterscheiden (Waehrungstausch). Beide Betraege bleiben
    // Cent-Integer; die Waehrungen stehen als Kennung an der Umbuchung.
    optional(t, 'fromCurrency', currency, p);
    optional(t, 'toCurrency', currency, p);
    optional(t, 'toAmountCents', positive, p);
    if (t.toAmountCents != null && t.toCurrency == null) fail('REFERENCE', `${p}.toCurrency`);
  });
  // Sum exactly and check the final balance independent of array order.
  const balances = new Map(l.accounts.map(a => [a.id, BigInt(a.startBalanceCents)]));
  for (const t of l.transactions) balances.set(t.accountId,
    balances.get(t.accountId) + BigInt(t.type === 'income' ? t.amountCents : -t.amountCents));
  for (const t of l.transfers) {
    balances.set(t.fromAccountId, balances.get(t.fromAccountId) - BigInt(t.amountCents));
    // Bei einer Mehrwaehrungs-Umbuchung traegt das Zielkonto den umgerechneten
    // Betrag; sonst ist es derselbe Betrag.
    balances.set(t.toAccountId, balances.get(t.toAccountId) + BigInt(t.toAmountCents ?? t.amountCents));
  }
  for (const [accountId, balance] of balances)
    if (balance > BigInt(Number.MAX_SAFE_INTEGER) || balance < BigInt(Number.MIN_SAFE_INTEGER))
      fail('CENTS_OVERFLOW', `ledger.accounts.${accountId}.balance`);
  return l;
}

export function createEmptyDesktopData() {
  return {
    budgetDesktopVersion: BUDGET_DESKTOP_VERSION,
    ledger: { settings: {}, accounts: [], categories: [], transactions: [], transfers: [], recurring: [] },
    budget: { months: [], templates: [], carryovers: [], areas: [], allocations: [] },
    plans: { events: [], links: [] }, goals: [],
    envelopes: { settings: null, buckets: [], allocations: [] }, refunds: [],
    annotations: [],
    importRules: [],
    receipts: [],
    catalog: { storeTypes: [], storeTypeDefaults: [], merchants: [], products: [] }
  };
}

export function normalizeDesktopData(input) {
  const raw = object(input, 'root');
  fields(raw, ['budgetDesktopVersion','ledger','budget','plans','goals','envelopes','refunds','annotations','importRules','receipts','catalog'], 'root');
  if (raw.budgetDesktopVersion !== BUDGET_DESKTOP_VERSION) fail('VERSION', 'budgetDesktopVersion');
  const d = createEmptyDesktopData();
  d.ledger = validateLedger(raw.ledger);
  const cats = new Map(d.ledger.categories.map(x => [x.id,x]));
  const accounts = new Set(d.ledger.accounts.map(x => x.id));
  const tx = new Map(d.ledger.transactions.map(x => [x.id,x]));
  const tr = new Map(d.ledger.transfers.map(x => [x.id,x]));
  const rules = new Set(d.ledger.recurring.map(x => x.id));
  const copyArea = (value, fallback, p, allowed) => {
    if (value === undefined) return fallback;
    const out = clone(object(value,p),p); fields(out,allowed,p);
    for (const k of Object.keys(fallback)) if (!own(out,k)) out[k] = clone(fallback[k],`${p}.${k}`);
    return out;
  };
  d.budget = copyArea(raw.budget, d.budget, 'budget', ['months','templates','carryovers','calibrations','areas','allocations']);
  d.plans = copyArea(raw.plans, d.plans, 'plans', ['events','links']);
  d.envelopes = copyArea(raw.envelopes, d.envelopes, 'envelopes', ['settings','buckets','allocations']);
  d.goals = raw.goals === undefined ? [] : clone(array(raw.goals,'goals'),'goals');
  d.refunds = raw.refunds === undefined ? [] : clone(array(raw.refunds,'refunds'),'refunds');
  d.annotations = raw.annotations === undefined ? [] : clone(array(raw.annotations,'annotations'),'annotations');
  d.importRules = raw.importRules === undefined ? [] : clone(array(raw.importRules,'importRules'),'importRules');
  d.receipts = raw.receipts === undefined ? [] : clone(array(raw.receipts,'receipts'),'receipts');
  if (raw.catalog !== undefined) d.catalog = clone(object(raw.catalog,'catalog'),'catalog');
  const rows = (items,p,key,allowed,fn) => {
    array(items,p);
    items.forEach((row,i) => { object(row,`${p}[${i}]`); });
    unique(items,key,p);
    items.forEach((row,i) => { const q = `${p}[${i}]`; fields(row,allowed,q); fn(row,q); });
  };
  if (d.budget.calibrations !== undefined) {
    rows(d.budget.calibrations,'budget.calibrations','accountId',
      ['accountId','date','balanceCents','appliedStartBalanceCents','originalStartBalanceCents'], (r,p) => {
        ref(id(r.accountId,`${p}.accountId`),accounts,`${p}.accountId`);
        day(r.date,`${p}.date`);
        for (const key of ['balanceCents','appliedStartBalanceCents','originalStartBalanceCents']) cents(r[key],`${p}.${key}`);
      });
  }
  rows(d.budget.templates,'budget.templates','id',['id','name','limitCents','categoryLimits'],(t,p) => {
    id(t.id,`${p}.id`); name(t.name,`${p}.name`);
    if (t.limitCents !== null) nonnegative(t.limitCents,`${p}.limitCents`);
    const assigned = validateCategoryLimits(t.categoryLimits,cats,`${p}.categoryLimits`);
    if (t.limitCents !== null && assigned > t.limitCents) fail('PLAN_OVERALLOCATION',`${p}.categoryLimits`);
  });
  const templates = new Set(d.budget.templates.map(x => x.id));
  rows(d.budget.months,'budget.months','month',['month','limitCents','categoryLimits','templateId'],(m,p) => {
    month(m.month,`${p}.month`);
    if (m.limitCents !== null) nonnegative(m.limitCents,`${p}.limitCents`);
    const assigned = validateCategoryLimits(m.categoryLimits,cats,`${p}.categoryLimits`);
    if (m.limitCents !== null && assigned > m.limitCents) fail('PLAN_OVERALLOCATION',`${p}.categoryLimits`);
    if (m.templateId != null) ref(id(m.templateId,`${p}.templateId`),templates,`${p}.templateId`);
  });
  rows(d.budget.carryovers,'budget.carryovers','month',['month','mode'],(c,p) => {
    month(c.month,`${p}.month`); enumValue(c.mode,['off','positive','signed'],`${p}.mode`);
  });
  rows(d.goals,'goals','id',['id','name','targetCents','monthlyContributionCents','dueDate','startMonth','categoryId','archived','purposeId','assignments'],(g,p) => {
    id(g.id,`${p}.id`); name(g.name,`${p}.name`);
    nonnegative(g.targetCents,`${p}.targetCents`); nonnegative(g.monthlyContributionCents,`${p}.monthlyContributionCents`);
    optional(g,'dueDate',day,p,true); optional(g,'startMonth',month,p); optional(g,'archived',bool,p);
    if (g.categoryId != null && !leaf(g.categoryId,cats)) fail('REFERENCE',`${p}.categoryId`);
    if (!own(g,'purposeId')) g.purposeId = g.id;
    id(g.purposeId,`${p}.purposeId`);
    if (!own(g,'assignments')) g.assignments = [];
    rows(g.assignments,`${p}.assignments`,'id',['id','month','assignedCents'],(a,q) => {
      id(a.id,`${q}.id`); month(a.month,`${q}.month`); nonnegative(a.assignedCents,`${q}.assignedCents`);
    });
    let assignedTotal = 0;
    for (const a of g.assignments) assignedTotal = addCents(assignedTotal,a.assignedCents);
  });
  unique(d.goals,'purposeId','goals');
  const goals = new Set(d.goals.map(x => x.id));
  const goalsById = new Map(d.goals.map(x => [x.id,x]));
  rows(d.plans.events,'plans.events','id',['id','date','amountCents','type','accountId','fromAccountId','toAccountId','categoryId','goalId','purposeId','recurringId','occurrenceDate','note'],(e,p) => {
    id(e.id,`${p}.id`); day(e.date,`${p}.date`); positive(e.amountCents,`${p}.amountCents`);
    enumValue(e.type,['expense','income','transfer'],`${p}.type`);
    if (e.type === 'transfer') {
      ref(id(e.fromAccountId,`${p}.fromAccountId`),accounts,`${p}.fromAccountId`);
      ref(id(e.toAccountId,`${p}.toAccountId`),accounts,`${p}.toAccountId`);
      if (e.fromAccountId === e.toAccountId || e.accountId != null || e.categoryId != null) fail('REFERENCE',p);
    } else {
      ref(id(e.accountId,`${p}.accountId`),accounts,`${p}.accountId`);
      ref(id(e.categoryId,`${p}.categoryId`),cats,`${p}.categoryId`);
      if (!acceptsFlow(cats.get(e.categoryId), e.type) || e.fromAccountId != null || e.toAccountId != null) fail('REFERENCE',p);
    }
    if (e.goalId != null) ref(id(e.goalId,`${p}.goalId`),goals,`${p}.goalId`);
    if (e.goalId != null && !own(e,'purposeId')) e.purposeId = goalsById.get(e.goalId).purposeId;
    optional(e,'purposeId',id,p);
    if (e.goalId != null && e.purposeId != null && goalsById.get(e.goalId).purposeId !== e.purposeId)
      fail('REFERENCE',`${p}.purposeId`);
    if (e.recurringId != null) ref(id(e.recurringId,`${p}.recurringId`),rules,`${p}.recurringId`);
    optional(e,'occurrenceDate',day,p);
    if (e.occurrenceDate != null && e.recurringId == null) fail('REFERENCE',`${p}.occurrenceDate`);
    optional(e,'note',(v,q) => typeof v === 'string' || fail('STRING',q),p);
  });
  const events = new Map(d.plans.events.map(x => [x.id,x]));
  rows(d.plans.links,'plans.links','id',['id','eventId','transactionId','transferId','amountCents','occurrenceDate'],(link,p) => {
    id(link.id,`${p}.id`); ref(id(link.eventId,`${p}.eventId`),events,`${p}.eventId`);
    const hasTx = link.transactionId != null, hasTr = link.transferId != null;
    if (hasTx === hasTr) fail('REFERENCE',p);
    if (hasTx) {
      ref(id(link.transactionId,`${p}.transactionId`),tx,`${p}.transactionId`);
      if (events.get(link.eventId).type !== tx.get(link.transactionId).type) fail('REFERENCE',p);
    } else {
      ref(id(link.transferId,`${p}.transferId`),tr,`${p}.transferId`);
      if (events.get(link.eventId).type !== 'transfer') fail('REFERENCE',p);
    }
    optional(link,'amountCents',positive,p);
    if (link.amountCents != null) {
      const booked = hasTx ? tx.get(link.transactionId) : tr.get(link.transferId);
      if (link.amountCents > events.get(link.eventId).amountCents || link.amountCents > booked.amountCents)
        fail('PLAN_OVERALLOCATION',`${p}.amountCents`);
    }
    optional(link,'occurrenceDate',day,p);
    if (link.occurrenceDate != null && events.get(link.eventId).recurringId == null)
      fail('REFERENCE',`${p}.occurrenceDate`);
  });
  unique(d.plans.links,'eventId','plans.links');
  const linkedTransactions = new Set(), linkedTransfers = new Set();
  d.plans.links.forEach((link,i) => {
    const key = link.transactionId != null ? 'transactionId' : 'transferId';
    const seen = key === 'transactionId' ? linkedTransactions : linkedTransfers;
    if (seen.has(link[key])) fail('DUPLICATE',`plans.links[${i}].${key}`);
    seen.add(link[key]);
  });
  rows(d.envelopes.buckets,'envelopes.buckets','id',['id','name','categoryIds','archived','goalId'],(b,p) => {
    id(b.id,`${p}.id`); name(b.name,`${p}.name`); optional(b,'archived',bool,p);
    if (b.goalId != null) ref(id(b.goalId,`${p}.goalId`),goals,`${p}.goalId`);
    array(b.categoryIds,`${p}.categoryIds`);
    const seen = new Set(); b.categoryIds.forEach((c,i) => {
      const q = `${p}.categoryIds[${i}]`; id(c,q);
      if (!leaf(c,cats)) fail('REFERENCE',q);
      if (seen.has(c)) fail('DUPLICATE',q); seen.add(c);
    });
  });
  const linkedGoals = new Set();
  d.envelopes.buckets.forEach((b,i) => {
    if (b.goalId == null) return;
    if (linkedGoals.has(b.goalId)) fail('DUPLICATE',`envelopes.buckets[${i}].goalId`);
    linkedGoals.add(b.goalId);
  });
  const bucketIds = new Set(d.envelopes.buckets.map(x => x.id));
  const usedCategories = new Set();
  for (const b of d.envelopes.buckets) for (const c of b.categoryIds) {
    if (usedCategories.has(c)) fail('DUPLICATE','envelopes.buckets.categoryIds');
    usedCategories.add(c);
  }
  if (d.envelopes.settings !== null) {
    const s = object(d.envelopes.settings,'envelopes.settings');
    fields(s,['fundingAccountIds','overdraft'],'envelopes.settings');
    array(s.fundingAccountIds,'envelopes.settings.fundingAccountIds');
    if (s.fundingAccountIds.length === 0) fail('REFERENCE','envelopes.settings.fundingAccountIds');
    if (new Set(s.fundingAccountIds).size !== s.fundingAccountIds.length) fail('DUPLICATE','envelopes.settings.fundingAccountIds');
    s.fundingAccountIds.forEach((a,i) => ref(id(a,`envelopes.settings.fundingAccountIds[${i}]`),accounts,`envelopes.settings.fundingAccountIds[${i}]`));
    enumValue(s.overdraft,['reject','allowNegative'],'envelopes.settings.overdraft');
  }
  rows(d.envelopes.allocations,'envelopes.allocations','id',['id','month','bucketId','amountCents'],(a,p) => {
    id(a.id,`${p}.id`); month(a.month,`${p}.month`);
    ref(id(a.bucketId,`${p}.bucketId`),bucketIds,`${p}.bucketId`);
    nonnegative(a.amountCents,`${p}.amountCents`);
    if (d.envelopes.settings === null) fail('REFERENCE','envelopes.settings');
  });
  const allocationTotals = new Map();
  for (const a of d.envelopes.allocations)
    allocationTotals.set(a.month, addCents(allocationTotals.get(a.month) ?? 0, a.amountCents));
  // Verteilungsmatrix: reine Planmarkierungen, nie Buchungen, Konten, Umschläge oder Ziele.
  // Eigene deutsche Meldungen; Codes wie im übrigen Modell (UNKNOWN_FIELD, ID, STRING, ENUM, ...).
  const de = {
    array: (v,p) => Array.isArray(v) ? v : fail('ARRAY',p,'Liste erforderlich'),
    object: (v,p) => (v !== null && typeof v === 'object' && !Array.isArray(v)) ? v : fail('OBJECT',p,'Objekt erforderlich'),
    fields: (o,allowed,p) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) fail('UNKNOWN_FIELD',`${p}.${k}`,'unbekanntes Feld'); },
    id: (v,p) => typeof v === 'string' && v.trim() && v === v.trim() ? v : fail('ID',p,'gültige ID erforderlich'),
    text: (max) => (v,p) => (typeof v === 'string' && v.trim() && v === v.trim() && v.length <= max
      ? v : fail('STRING',p,`getrimmter Text mit 1–${max} Zeichen erforderlich`)),
    cents: (v,p) => Number.isSafeInteger(v) && v >= 0 ? v : fail('CENTS',p,'nichtnegativer ganzer Centbetrag erforderlich'),
    enumOf: (v,values,p) => values.includes(v) ? v : fail('ENUM',p,`erlaubt sind: ${values.join(', ')}`),
    ref: (v,set,p,what) => set.has(v) ? v : fail('REFERENCE',p,`${what} existiert nicht`),
  };
  const deRows = (items,p,allowed,fn) => {
    de.array(items,p);
    const seen = new Set();
    items.forEach((row,i) => {
      const q = `${p}[${i}]`; de.object(row,q); de.fields(row,allowed,q);
      if (seen.has(row.id)) fail('DUPLICATE',`${q}.id`,'ID doppelt vergeben');
      de.id(row.id,`${q}.id`); seen.add(row.id); fn(row,q);
    });
  };
  const areaNames = new Set();
  deRows(d.budget.areas,'budget.areas',['id','name','kind','order'],(a,p) => {
    de.text(60)(a.name,`${p}.name`);
    de.enumOf(a.kind,AREA_KINDS,`${p}.kind`);
    if (own(a,'order') && !(Number.isSafeInteger(a.order) && a.order >= 0))
      fail('INTEGER',`${p}.order`,'nichtnegative ganze Zahl erforderlich');
    const folded = a.name.toLowerCase();
    if (areaNames.has(folded)) fail('DUPLICATE',`${p}.name`,'Bereichsname doppelt (Groß-/Kleinschreibung zählt nicht)');
    areaNames.add(folded);
  });
  const areaIds = new Set(d.budget.areas.map(x => x.id));
  const monthLimits = new Map(d.budget.months.map(m => [m.month,m.limitCents]));
  const refKeys = ['categoryId','bucketId','goalId','recurringId'];
  const refSets = { categoryId: null, bucketId: bucketIds, goalId: goals, recurringId: rules };
  const refNames = { categoryId: 'Kategorie', bucketId: 'Umschlag', goalId: 'Ziel', recurringId: 'Wiederkehrende Buchung' };
  const planCategoryUsed = new Set();
  const planTotals = new Map();
  deRows(d.budget.allocations,'budget.allocations',
    ['id','month','areaId','label','amountCents','priority','costType',...refKeys],(a,p) => {
      if (!isCalendarMonth(a.month)) fail('MONTH',`${p}.month`,'Kalendermonat JJJJ-MM erforderlich');
      de.ref(de.id(a.areaId,`${p}.areaId`),areaIds,`${p}.areaId`,'Bereich');
      de.text(80)(a.label,`${p}.label`);
      de.cents(a.amountCents,`${p}.amountCents`);
      if (own(a,'priority') && a.priority !== null) de.enumOf(a.priority,ALLOCATION_PRIORITIES,`${p}.priority`);
      if (own(a,'costType') && a.costType !== null) de.enumOf(a.costType,ALLOCATION_COST_TYPES,`${p}.costType`);
      const given = refKeys.filter(k => own(a,k) && a[k] !== null);
      for (const k of given) de.id(a[k],`${p}.${k}`);
      if (given.length > 1) fail('REFERENCE',`${p}.${given[1]}`,'höchstens eine Referenz (Kategorie, Umschlag, Ziel oder Wiederkehrende) je Allokation');
      if (given.includes('categoryId')) {
        const c = cats.get(a.categoryId);
        if (!c || c.archived === true || !(c.type === 'expense' || c.type === 'both'))
          fail('REFERENCE',`${p}.categoryId`,'aktive Ausgabe-Kategorie erforderlich');
        const key = `${a.month}\u0000${a.categoryId}`;
        if (planCategoryUsed.has(key)) fail('DUPLICATE',`${p}.categoryId`,'Kategorie ist in diesem Monat schon einer anderen Allokation zugeordnet');
        planCategoryUsed.add(key);
      }
      for (const k of given) if (k !== 'categoryId') de.ref(a[k],refSets[k],`${p}.${k}`,refNames[k]);
      const limit = monthLimits.get(a.month);
      if (limit === undefined || limit === null)
        fail('REFERENCE',`${p}.month`,'Allokationen brauchen einen Monatsplan mit Gesamtlimit (zur Verfügung)');
      const total = addCents(planTotals.get(a.month) ?? 0,a.amountCents);
      if (total > limit) fail('PLAN_OVERALLOCATION',`${p}.amountCents`,'Summe der Allokationen übersteigt den Betrag zur Verfügung');
      planTotals.set(a.month,total);
    });
  rows(d.refunds,'refunds','id',['id','expenseTransactionId','refundTransactionId','amountCents'],(r,p) => {
    id(r.id,`${p}.id`); positive(r.amountCents,`${p}.amountCents`);
    ref(id(r.expenseTransactionId,`${p}.expenseTransactionId`),tx,`${p}.expenseTransactionId`);
    ref(id(r.refundTransactionId,`${p}.refundTransactionId`),tx,`${p}.refundTransactionId`);
    if (tx.get(r.expenseTransactionId).type !== 'expense' || tx.get(r.refundTransactionId).type !== 'income') fail('REFERENCE',p);
  });
  const expenseTotals = new Map(), refundTotals = new Map();
  for (const r of d.refunds) {
    expenseTotals.set(r.expenseTransactionId,addCents(expenseTotals.get(r.expenseTransactionId) ?? 0,r.amountCents));
    refundTotals.set(r.refundTransactionId,addCents(refundTotals.get(r.refundTransactionId) ?? 0,r.amountCents));
  }
  for (const [key,total] of expenseTotals) if (total > tx.get(key).amountCents) fail('REFUND_OVERPAYMENT','refunds');
  for (const [key,total] of refundTotals) if (total > tx.get(key).amountCents) fail('REFUND_OVERPAYMENT','refunds');
  // Zuordnungsregeln aus dem Import. Kategorie, Konto und Vertrag werden
  // bewusst NICHT auf Existenz geprueft: eine geloeschte Kategorie darf die
  // Regel nicht entwerten, sondern nur wirkungslos machen.
  rows(d.importRules,'importRules','id',['id','pattern','target','categoryId','categoryIds','accountId','counterAccountId','recurringId','createdFrom'],(r,p) => {
    id(r.id,`${p}.id`);
    trimmedText(200)(r.pattern,`${p}.pattern`);
    optional(r,'target',(v,q)=>enumValue(v,RULE_TARGETS,q),p,true);
    optional(r,'categoryId',(v,q)=>id(v,q),p,true);
    optional(r,'categoryIds',(v,q)=>{ array(v,q); v.forEach((flag,index)=>id(flag,`${q}[${index}]`)); },p,true);
    optional(r,'accountId',(v,q)=>id(v,q),p,true);
    optional(r,'counterAccountId',(v,q)=>id(v,q),p,true);
    optional(r,'recurringId',(v,q)=>id(v,q),p,true);
    optional(r,'createdFrom',trimmedText(64),p,true);
  });
  // Belege: ein Beleg mit Positionen, die einzeln gebucht werden koennen.
  // Kategorie und Buchung einer Position sind Provenienz und werden bewusst
  // NICHT auf Existenz geprueft: eine geloeschte Kategorie oder Buchung macht
  // den Beleg wirkungslos, aber nicht ungueltig (Muster importRules).
  rows(d.receipts,'receipts','id',['id','date','store','currency','totalCents','source','direction','photoFileName','fingerprint','bookedAt','accountId','time','address','paymentMethod','receiptNumber','vatCents','discountCents','depositCents','merchantId','storeTypeId','positions'],(r,p) => {
    id(r.id,`${p}.id`);
    day(r.date,`${p}.date`);
    trimmedText(120)(r.store,`${p}.store`);
    if (!own(r,'currency')) r.currency = 'EUR';
    currency(r.currency,`${p}.currency`);
    // Die Buchungsart: eine Eingangsrechnung ist eine Ausgabe, eine Ausgangsrechnung
    // eine Einnahme. Fehlt sie, ist es eine Ausgabe (der Normalfall).
    if (!own(r,'direction')) r.direction = 'expense';
    enumValue(r.direction,RECEIPT_DIRECTIONS,`${p}.direction`);
    nonnegative(r.totalCents,`${p}.totalCents`);
    enumValue(r.source,RECEIPT_SOURCES,`${p}.source`);
    optional(r,'photoFileName',trimmedText(200),p);
    optional(r,'fingerprint',trimmedText(64),p);
    optional(r,'bookedAt',(v,q)=>{ if (typeof v !== 'string' || !Number.isFinite(Date.parse(v))) fail('STRING',q); },p);
    optional(r,'accountId',id,p);
    optional(r,'time',(v,q)=>{ if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) fail('STRING',q); },p);
    optional(r,'address',trimmedText(200),p);
    optional(r,'paymentMethod',(v,q)=>enumValue(v,['cash','card','other'],q),p);
    optional(r,'receiptNumber',trimmedText(60),p);
    optional(r,'vatCents',nonnegative,p);
    optional(r,'discountCents',nonnegative,p);
    optional(r,'depositCents',nonnegative,p);
    optional(r,'merchantId',id,p);
    optional(r,'storeTypeId',id,p);
    array(r.positions,`${p}.positions`);
    if (r.positions.length === 0) fail('ARRAY',`${p}.positions`,'at least one position required');
    if (r.positions.length > 200) fail('ARRAY',`${p}.positions`,'at most 200 positions allowed');
    const positionIds = new Set();
    r.positions.forEach((position,index) => {
      const q = `${p}.positions[${index}]`;
      object(position,q);
      fields(position,['id','product','originalName','language','qty','unitPriceCents','amountCents','categoryId','categoryIds','confidence','transactionId','unit','vatRatePercent','discountCents','isDeposit','coicop'],q);
      id(position.id,`${q}.id`);
      if (positionIds.has(position.id)) fail('DUPLICATE',`${q}.id`);
      positionIds.add(position.id);
      trimmedText(120)(position.product,`${q}.product`);
      optional(position,'originalName',trimmedText(200),q);
      optional(position,'language',(v,z)=>{ if (typeof v !== 'string' || !/^[a-z]{2,5}$/.test(v)) fail('ENUM',z); },q);
      optional(position,'qty',(v,z)=>{
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 10000) fail('INTEGER',z);
        if (Math.abs(v * 1000 - Math.round(v * 1000)) > 1e-6) fail('INTEGER',z);
      },q);
      optional(position,'unitPriceCents',nonnegative,q);
      positive(position.amountCents,`${q}.amountCents`);
      optional(position,'categoryId',id,q);
      optional(position,'categoryIds',(v,z)=>{
        array(v,z);
        if (v.length > 12) fail('ARRAY',z,'at most 12 flags allowed');
        const seen = new Set();
        v.forEach((flag,index)=>{ id(flag,`${z}[${index}]`); if (seen.has(flag)) fail('DUPLICATE',`${z}[${index}]`); seen.add(flag); });
      },q);
      optional(position,'confidence',(v,z)=>{ if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) fail('INTEGER',z); },q);
      optional(position,'transactionId',id,q);
      optional(position,'unit',(v,z)=>enumValue(v,['piece','kg','g','l','ml'],z),q);
      optional(position,'vatRatePercent',(v,z)=>{
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100 || Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) fail('INTEGER',z);
      },q);
      optional(position,'discountCents',nonnegative,q);
      optional(position,'isDeposit',(v,z)=>{ if (v !== true) fail('BOOLEAN',z); },q);
      optional(position,'coicop',(v,z)=>isCoicopCode(v) || fail('ENUM',z),q);
    });
  });
  // Katalog: Haendler, eigene Geschaeftsarten, Vorgabe-Kategorien und Produkte.
  // categoryId/storeTypeId/merchantId sind Provenienz und werden bewusst NICHT
  // auf Existenz geprueft (Muster receipts), nur auf die Form.
  {
    const c = d.catalog;
    fields(c,['storeTypes','storeTypeDefaults','merchants','products'],'catalog');
    for (const k of ['storeTypes','storeTypeDefaults','merchants','products']) if (!own(c,k)) c[k] = [];
    const seenText = (set,v,q) => { if (set.has(v)) fail('DUPLICATE',q); set.add(v); };
    const names = new Set();
    rows(c.storeTypes,'catalog.storeTypes','id',['id','name'],(r,p) => {
      id(r.id,`${p}.id`);
      trimmedText(60)(r.name,`${p}.name`);
      seenText(names,r.name.toLowerCase(),`${p}.name`);
    });
    rows(c.storeTypeDefaults,'catalog.storeTypeDefaults','storeTypeId',['storeTypeId','categoryId'],(r,p) => {
      id(r.storeTypeId,`${p}.storeTypeId`);
      id(r.categoryId,`${p}.categoryId`);
    });
    if (c.merchants.length > 2000) fail('ARRAY','catalog.merchants','at most 2000 merchants allowed');
    if (c.products.length > 20000) fail('ARRAY','catalog.products','at most 20000 products allowed');
    const aliasList = (v,q) => {
      array(v,q);
      if (v.length > 50) fail('ARRAY',q,'at most 50 aliases allowed');
      const seen = new Set();
      v.forEach((a,index) => { trimmedText(120)(a,`${q}[${index}]`); seenText(seen,a,`${q}[${index}]`); });
    };
    rows(c.merchants,'catalog.merchants','id',['id','name','storeTypeId','aliases','placeIds'],(r,p) => {
      id(r.id,`${p}.id`);
      trimmedText(120)(r.name,`${p}.name`);
      optional(r,'storeTypeId',id,p);
      if (!own(r,'aliases')) r.aliases = [];
      aliasList(r.aliases,`${p}.aliases`);
      if (own(r,'placeIds')) {
        array(r.placeIds,`${p}.placeIds`);
        if (r.placeIds.length > 50) fail('ARRAY',`${p}.placeIds`,'at most 50 places allowed');
        r.placeIds.forEach((x,index) => id(x,`${p}.placeIds[${index}]`));
      }
    });
    rows(c.products,'catalog.products','id',['id','name','categoryId','aliases'],(r,p) => {
      id(r.id,`${p}.id`);
      trimmedText(120)(r.name,`${p}.name`);
      optional(r,'categoryId',id,p);
      if (!own(r,'aliases')) r.aliases = [];
      array(r.aliases,`${p}.aliases`);
      if (r.aliases.length > 50) fail('ARRAY',`${p}.aliases`,'at most 50 aliases allowed');
      r.aliases.forEach((a,index) => {
        const q = `${p}.aliases[${index}]`;
        object(a,q); fields(a,['merchantId','originalName'],q);
        id(a.merchantId,`${q}.merchantId`);
        trimmedText(200)(a.originalName,`${q}.originalName`);
      });
    });
  }
  rows(d.annotations,'annotations','transactionId',['transactionId','costType','scope','merchant','location','tags','note'],(a,p) => {
    ref(id(a.transactionId,`${p}.transactionId`),tx,`${p}.transactionId`);
    optional(a,'costType',(v,q) => enumValue(v,['fixed','variable','one_off'],q),p,true);
    optional(a,'scope',(v,q) => enumValue(v,['private','business'],q),p,true);
    optional(a,'merchant',trimmedText(120),p,true);
    optional(a,'location',trimmedText(120),p,true);
    if (!own(a,'tags')) a.tags = [];
    array(a.tags,`${p}.tags`);
    if (a.tags.length > 20) fail('ARRAY',`${p}.tags`,'at most 20 tags allowed');
    const seenTags = new Set();
    a.tags.forEach((tag,i) => {
      const q = `${p}.tags[${i}]`;
      trimmedText(40)(tag,q);
      const folded = tag.toLowerCase();
      if (seenTags.has(folded)) fail('DUPLICATE',q);
      seenTags.add(folded);
    });
    optional(a,'note',trimmedText(500),p,true);
  });
  return d;
}

export const validateDesktopData = normalizeDesktopData;
