// Pure Soll/Ist budget calculations for the desktop data contract.
// A missing limit is null; zero is a real, enforceable limit.

import { refundAdjustments as resolveRefundAdjustments } from './refunds.mjs';

export function assertCents(value, name = 'amountCents') {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a nonnegative safe integer in cents`);
  }
  return value;
}

function safeAdd(a, b, name) {
  const result = a + b;
  if (!Number.isSafeInteger(result)) throw new RangeError(`${name} exceeds safe integer cents`);
  return result;
}

function safeSubtract(a, b, name) {
  const result = a - b;
  if (!Number.isSafeInteger(result)) throw new RangeError(`${name} exceeds safe integer cents`);
  return result;
}

export function assertMonth(month) {
  if (typeof month !== 'string' || !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month) || month.startsWith('0000')) {
    throw new RangeError('month must be YYYY-MM');
  }
  return month;
}

export function assertDate(date) {
  if (typeof date !== 'string' || !/^[0-9]{4}-(0[1-9]|1[0-2])-([0-2][0-9]|3[01])$/.test(date)) {
    throw new RangeError('date must be a valid YYYY-MM-DD');
  }
  const [year, month, day] = date.split('-').map(Number);
  if (year === 0) throw new RangeError('date must be a valid YYYY-MM-DD');
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > days[month - 1]) {
    throw new RangeError('date must be a valid YYYY-MM-DD');
  }
  return date;
}

export function nextMonth(month) {
  assertMonth(month);
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(5));
  if (month === '9999-12') throw new RangeError('month exceeds supported range');
  return number === 12 ? `${String(year + 1).padStart(4, '0')}-01` : `${month.slice(0, 5)}${String(number + 1).padStart(2, '0')}`;
}

function mode(value) {
  const selected = value ?? 'off';
  if (!new Set(['off', 'positive', 'signed']).has(selected)) throw new RangeError('carryover mode must be off, positive, or signed');
  return selected;
}

function carried(rest, selectedMode) {
  if (rest === null || selectedMode === 'off') return 0;
  return selectedMode === 'positive' ? Math.max(0, rest) : rest;
}

function entriesOfLimits(limits) {
  if (limits === undefined) return [];
  if (!Array.isArray(limits)) throw new TypeError('categoryLimits must be an array');
  return limits.map((item) => {
    if (!item || typeof item !== 'object') throw new TypeError('category limit must be an object');
    return [item.categoryId, item.limitCents];
  });
}

export function validateBudgetPlan(plan) {
  if (plan === null || typeof plan !== 'object' || Array.isArray(plan)) throw new TypeError('plan must be an object');
  assertMonth(plan.month);
  const limitCents = plan.limitCents ?? null;
  if (limitCents !== null) assertCents(limitCents, 'limitCents');
  const categoryLimits = Object.create(null);
  for (const [id, limit] of entriesOfLimits(plan.categoryLimits)) {
    if (typeof id !== 'string' || !id) throw new RangeError('invalid category id');
    if (Object.hasOwn(categoryLimits, id)) throw new RangeError('duplicate category limit');
    assertCents(limit, `categoryLimits.${id}`);
    categoryLimits[id] = limit;
  }
  return { month: plan.month, limitCents, categoryLimits };
}

// Copying is explicit. Carryover is a separate choice for the target month.
export function copyBudgetPlan(source, targetMonth) {
  const old = validateBudgetPlan(source);
  assertMonth(targetMonth);
  if (old.month === targetMonth) throw new RangeError('target month must differ from source month');
  return { month: targetMonth, limitCents: old.limitCents, categoryLimits: Object.entries(old.categoryLimits).map(([categoryId, limitCents]) => ({ categoryId, limitCents })) };
}

export function copyBudgetTemplate(template, targetMonth) {
  if (!template || typeof template !== 'object') throw new TypeError('template must be an object');
  if (typeof template.id !== 'string' || !template.id) throw new RangeError('template id must be nonempty');
  const copy = validateBudgetPlan({ ...template, month: targetMonth });
  const categoryLimits = Object.entries(copy.categoryLimits).map(([categoryId, limitCents]) => ({ categoryId, limitCents }));
  return { month: targetMonth, limitCents: copy.limitCents, categoryLimits, templateId: template.id };
}

function readTransactions(transactions, month) {
  if (!Array.isArray(transactions)) throw new TypeError('transactions must be an array');
  let actualCents = 0;
  const byCategory = Object.create(null);
  const seenIds = new Set();
  for (const tx of transactions) {
    if (tx === null || typeof tx !== 'object') throw new TypeError('transaction must be an object');
    assertDate(tx.date);
    if (tx.type !== 'expense' && tx.type !== 'income') throw new RangeError('transaction type must be expense or income');
    assertCents(tx.amountCents);
    if (tx.amountCents === 0) throw new RangeError('transaction amountCents must be positive');
    if (tx.id !== undefined) {
      if (typeof tx.id !== 'string' || !tx.id || seenIds.has(tx.id)) throw new RangeError('transaction ids must be unique nonempty strings');
      seenIds.add(tx.id);
    }
    if (typeof tx.categoryId !== 'string' || !tx.categoryId) {
      throw new RangeError('invalid transaction category id');
    }
    if (tx.type !== 'expense' || tx.date.slice(0, 7) !== month) continue;
    actualCents = safeAdd(actualCents, tx.amountCents, 'monthly actual');
    if (tx.categoryId) byCategory[tx.categoryId] = safeAdd(byCategory[tx.categoryId] ?? 0, tx.amountCents, 'category actual');
  }
  return { actualCents, byCategory };
}

// Adjustments come only from the refunds core's explicit-link validation.
function readRefundAdjustments(refundLinks, transactions, month, includeLinkedRefunds) {
  if (!includeLinkedRefunds) return { total: 0, byCategory: Object.create(null) };
  const resolved = resolveRefundAdjustments({ transactions, refundLinks, month });
  let total = 0;
  const byCategory = Object.create(null);
  for (const adjustment of resolved.entries) {
    total = safeAdd(total, adjustment.amountCents, 'monthly refunds');
    if (adjustment.categoryId !== null) byCategory[adjustment.categoryId] = safeAdd(byCategory[adjustment.categoryId] ?? 0, adjustment.amountCents, 'category refunds');
  }
  return { total, byCategory };
}

export function calculateBudgetMonth({ month, plan = null, transactions = [], carryover = null, previous = null, refundLinks = [], includeLinkedRefunds = false } = {}) {
  assertMonth(month);
  const normalized = plan === null ? { month, limitCents: null, categoryLimits: {} } : validateBudgetPlan(plan);
  if (normalized.month !== month) throw new RangeError('plan month does not match requested month');
  if (typeof includeLinkedRefunds !== 'boolean') throw new TypeError('includeLinkedRefunds must be boolean');
  if (carryover !== null && (typeof carryover !== 'object' || carryover.month !== month)) throw new RangeError('carryover month does not match requested month');
  const selectedMode = mode(carryover?.mode);
  const { actualCents: grossActualCents, byCategory: grossByCategory } = readTransactions(transactions, month);
  const refunds = readRefundAdjustments(refundLinks, transactions, month, includeLinkedRefunds);
  const actualCents = safeSubtract(grossActualCents, refunds.total, 'monthly net actual');
  const previousIsAdjacent = previous !== null && nextMonth(previous.month) === month;
  const carryInCents = normalized.limitCents === null || !previousIsAdjacent ? 0 : carried(previous.restCents, selectedMode);
  const effectiveLimitCents = normalized.limitCents === null ? null : safeAdd(normalized.limitCents, carryInCents, 'effective monthly limit');
  const restCents = effectiveLimitCents === null ? null : safeSubtract(effectiveLimitCents, actualCents, 'monthly rest');
  const categoryIds = new Set([...Object.keys(grossByCategory), ...Object.keys(refunds.byCategory), ...Object.keys(normalized.categoryLimits)]);
  const categories = Object.create(null);
  for (const id of categoryIds) {
    const categoryActual = safeSubtract(grossByCategory[id] ?? 0, refunds.byCategory[id] ?? 0, 'category net actual');
    const categoryLimit = normalized.categoryLimits[id] ?? null;
    const previousCategory = previousIsAdjacent ? previous.categories[id] : undefined;
    const categoryCarry = categoryLimit === null ? 0 : carried(previousCategory?.restCents ?? null, selectedMode);
    const effectiveCategoryLimit = categoryLimit === null ? null : safeAdd(categoryLimit, categoryCarry, 'effective category limit');
    const categoryRest = effectiveCategoryLimit === null ? null : safeSubtract(effectiveCategoryLimit, categoryActual, 'category rest');
    categories[id] = { limitCents: categoryLimit, actualCents: categoryActual, grossActualCents: grossByCategory[id] ?? 0, refundCents: refunds.byCategory[id] ?? 0, carryInCents: categoryCarry, effectiveLimitCents: effectiveCategoryLimit, restCents: categoryRest, exceededCents: categoryRest === null ? null : Math.max(0, -categoryRest) };
  }
  return { month, limitCents: normalized.limitCents, actualCents, grossActualCents, refundCents: refunds.total, carryInCents, effectiveLimitCents, restCents, exceededCents: restCents === null ? null : Math.max(0, -restCents), carryoverMode: selectedMode, categories };
}

// Recalculate from source records on every call. This makes edits, deletion and
// backdating automatically propagate through the whole rollover chain.
export function calculateBudgetHistory({ months = [], carryovers = [], transactions = [], refundLinks = [], includeLinkedRefunds = false, throughMonth = null } = {}) {
  if (!Array.isArray(months) || !Array.isArray(carryovers)) throw new TypeError('months and carryovers must be arrays');
  const byMonth = new Map();
  for (const plan of months) {
    const normalized = validateBudgetPlan(plan);
    if (byMonth.has(normalized.month)) throw new RangeError('duplicate monthly plan');
    byMonth.set(normalized.month, plan);
  }
  const byCarryoverMonth = new Map();
  for (const entry of carryovers) {
    if (!entry || typeof entry !== 'object') throw new TypeError('carryover must be an object');
    assertMonth(entry.month);
    mode(entry.mode);
    if (byCarryoverMonth.has(entry.month)) throw new RangeError('duplicate monthly carryover');
    byCarryoverMonth.set(entry.month, entry);
  }
  if (throughMonth !== null) assertMonth(throughMonth);
  const sorted = [...byMonth.keys()].filter((month) => throughMonth === null || month <= throughMonth).sort();
  const result = [];
  let previous = null;
  for (const month of sorted) {
    const value = calculateBudgetMonth({ month, plan: byMonth.get(month), transactions, carryover: byCarryoverMonth.get(month), refundLinks, includeLinkedRefunds, previous });
    result.push(value);
    previous = value;
  }
  return result;
}
