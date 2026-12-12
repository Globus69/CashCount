import { addCents, isCalendarDay, isCalendarMonth, monthOfDay } from './model.mjs';
import { nextMonth } from './budgets.mjs';
import { refundAdjustments } from './refunds.mjs';
import { summarizeDesktopGoals } from './goals.mjs';
import { forecastDesktop } from './forecast.mjs';
import { annotationForTransaction } from './expenses.mjs';
import { purposeOf, coicopName } from './coicop.mjs';
import { merchantForTransaction, storeTypeName } from './catalog.mjs';
import { isActiveContract, monthlyEquivalentCents } from './recurring-math.mjs';

const previousMonth = month => {
  if (!isCalendarMonth(month)) throw new RangeError(`Ungültiger Monat: ${month}`);
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5));
  if (month === '0001-01') return null;
  return m === 1 ? `${String(year - 1).padStart(4, '0')}-12` : `${month.slice(0, 5)}${String(m - 1).padStart(2, '0')}`;
};

const daysInMonth = month => {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
};

/** Returns up to `count` local calendar months ending at `endMonth` in ascending order. */
export function monthSeries(endMonth, count = 6) {
  if (!isCalendarMonth(endMonth)) throw new RangeError(`Ungültiger Monat: ${endMonth}`);
  if (!Number.isInteger(count) || count < 1 || count > 120) throw new RangeError('count muss 1..120 sein');
  const out = [];
  let cursor = endMonth;
  for (let i = 0; i < count && cursor; i++) {
    out.push(cursor);
    cursor = previousMonth(cursor);
  }
  return out.reverse();
}

const categoryPathName = (categoryId, byId) => {
  const cat = byId.get(categoryId);
  if (!cat) return 'Gelöschte Kategorie';
  if (cat.parentId && byId.has(cat.parentId)) return `${byId.get(cat.parentId).name} / ${cat.name}`;
  return cat.name;
};

const topCategoryOf = (categoryId, byId) => {
  let cursor = byId.get(categoryId);
  if (!cursor) return { groupId: '__deleted__', name: 'Gelöschte Kategorie' };
  const seen = new Set([cursor.id]);
  while (cursor.parentId && byId.has(cursor.parentId) && !seen.has(cursor.parentId)) {
    cursor = byId.get(cursor.parentId);
    seen.add(cursor.id);
  }
  return { groupId: cursor.id, name: cursor.name };
};

const accountBalancesAsOf = (ledger, asOfDate) => {
  const balances = new Map(ledger.accounts.map(acc => [acc.id, acc.startBalanceCents]));
  for (const tx of ledger.transactions) {
    if (tx.date > asOfDate) continue;
    const delta = tx.type === 'income' ? tx.amountCents : -tx.amountCents;
    balances.set(tx.accountId, addCents(balances.get(tx.accountId) ?? 0, delta));
  }
  for (const tr of ledger.transfers) {
    if (tr.date > asOfDate) continue;
    balances.set(tr.fromAccountId, addCents(balances.get(tr.fromAccountId) ?? 0, -tr.amountCents));
    balances.set(tr.toAccountId, addCents(balances.get(tr.toAccountId) ?? 0, tr.toAmountCents ?? tr.amountCents));
  }
  const accounts = ledger.accounts.map(acc => ({
    id: acc.id,
    name: acc.name,
    archived: acc.archived === true,
    balanceCents: balances.get(acc.id) ?? 0,
  }));
  const totalCents = accounts.reduce((sum, acc) => addCents(sum, acc.balanceCents), 0);
  return { accounts, totalCents };
};

const shareBasisPoints = (partCents, totalCents) => {
  if (totalCents <= 0 || partCents <= 0) return 0;
  return Math.round((partCents / totalCents) * 1000);
};

const shareBpsOf = (partCents, totalCents) => {
  if (totalCents <= 0 || partCents <= 0) return 0;
  return Math.round((partCents / totalCents) * 10000);
};

const COST_TYPE_DEFINITIONS = [
  { key: 'fixed', label: 'Fix' },
  { key: 'variable', label: 'Variabel' },
  { key: 'one_off', label: 'Einmalig' },
  { key: 'none', label: 'Ohne Kostenart' },
];

const SCOPE_DEFINITIONS = [
  { key: 'private', label: 'Privat' },
  { key: 'business', label: 'Beruflich' },
  { key: 'none', label: 'Ohne Bereich' },
];

const VALID_COST_TYPES = new Set(['fixed', 'variable', 'one_off']);
const VALID_SCOPES = new Set(['private', 'business']);

const addAggregateEntry = (map, rawLabel, amountCents) => {
  const key = rawLabel.toLocaleLowerCase('de');
  const existing = map.get(key) ?? { label: rawLabel, count: 0, amountCents: 0 };
  existing.count += 1;
  existing.amountCents = addCents(existing.amountCents, amountCents);
  map.set(key, existing);
};

/**
 * Summarizes expenses of one month by COICOP purpose (inherited from parent categories).
 * Only type 'expense' counts; categories without purpose land in a `code: null` row ("Ohne Zweck").
 */
export function summarizeByPurpose(data, { month, asOfDate } = {}) {
  if (month === undefined && asOfDate !== undefined && !isCalendarDay(asOfDate)) {
    throw new RangeError(`Ungültiger Stichtag: ${asOfDate}`);
  }
  const targetMonth = month ?? asOfDate?.slice(0, 7);
  if (!isCalendarMonth(targetMonth)) throw new RangeError(`Ungültiger Monat: ${targetMonth}`);
  const transactions = Array.isArray(data?.ledger?.transactions) ? data.ledger.transactions : [];
  const categories = Array.isArray(data?.ledger?.categories) ? data.ledger.categories : [];
  const buckets = new Map();
  for (const tx of transactions) {
    if (tx.type !== 'expense' || monthOfDay(tx.date) !== targetMonth) continue;
    const code = purposeOf(tx.categoryId, categories);
    const bucket = buckets.get(code) ?? { code, name: code === null ? 'Ohne Zweck' : coicopName(code), totalCents: 0, count: 0 };
    bucket.totalCents = addCents(bucket.totalCents, tx.amountCents);
    bucket.count += 1;
    buckets.set(code, bucket);
  }
  return [...buckets.values()].sort((a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name, 'de'));
}

/**
 * Summarizes expenses of one month by store type of the merchant. The merchant comes from the
 * receipt that booked the transaction (merchantId), else from the transaction place.
 * Expenses without a known merchant or store type land in a `storeTypeId: null` row ("Unbekannt").
 */
export function summarizeByStoreType(data, { month, asOfDate } = {}) {
  if (month === undefined && asOfDate !== undefined && !isCalendarDay(asOfDate)) {
    throw new RangeError(`Ungültiger Stichtag: ${asOfDate}`);
  }
  const targetMonth = month ?? asOfDate?.slice(0, 7);
  if (!isCalendarMonth(targetMonth)) throw new RangeError(`Ungültiger Monat: ${targetMonth}`);
  const transactions = Array.isArray(data?.ledger?.transactions) ? data.ledger.transactions : [];
  const merchants = Array.isArray(data?.catalog?.merchants) ? data.catalog.merchants : [];
  const merchantById = new Map(merchants.map(m => [m.id, m]));
  const merchantByTx = new Map();
  for (const receipt of Array.isArray(data?.receipts) ? data.receipts : []) {
    const merchant = merchantById.get(receipt.merchantId);
    if (!merchant) continue;
    for (const position of Array.isArray(receipt.positions) ? receipt.positions : []) {
      if (position.transactionId) merchantByTx.set(position.transactionId, merchant);
    }
  }
  const buckets = new Map();
  for (const tx of transactions) {
    if (tx.type !== 'expense' || monthOfDay(tx.date) !== targetMonth) continue;
    const merchant = merchantByTx.get(tx.id) ?? merchantForTransaction(data, tx);
    const storeTypeId = merchant?.storeTypeId ? merchant.storeTypeId : null;
    const known = storeTypeId !== null && storeTypeName(data, storeTypeId) !== '';
    const key = known ? storeTypeId : null;
    const bucket = buckets.get(key) ?? { storeTypeId: key, name: key === null ? 'Unbekannt' : storeTypeName(data, key), totalCents: 0, count: 0 };
    bucket.totalCents = addCents(bucket.totalCents, tx.amountCents);
    bucket.count += 1;
    buckets.set(key, bucket);
  }
  return [...buckets.values()].sort((a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name, 'de'));
}

/**
 * Summarizes expense annotation breakdowns (merchants, locations, cost types, scopes, and tags)
 * for a single local calendar month using safe integer cents. `shareBps` uses basis points (0..10000).
 */
export function summarizeAnnotationBreakdowns(data, { month, asOfDate, topLimit = 8 } = {}) {
  if (month === undefined && asOfDate !== undefined && !isCalendarDay(asOfDate)) {
    throw new RangeError(`Ungültiger Stichtag: ${asOfDate}`);
  }
  const targetMonth = month ?? asOfDate?.slice(0, 7);
  if (!isCalendarMonth(targetMonth)) throw new RangeError(`Ungültiger Monat: ${targetMonth}`);
  if (!Number.isInteger(topLimit) || topLimit < 0) {
    throw new RangeError('topLimit muss eine nichtnegative ganze Zahl sein');
  }

  const transactions = Array.isArray(data?.ledger?.transactions) ? data.ledger.transactions : [];
  const annotations = Array.isArray(data?.annotations) ? data.annotations : [];
  const annotationByTxId = new Map();
  for (const ann of annotations) {
    if (ann && typeof ann === 'object' && typeof ann.transactionId === 'string') {
      annotationByTxId.set(ann.transactionId, ann);
    }
  }

  let totalExpenseCount = 0;
  let totalExpenseCents = 0;
  let classifiedCount = 0;
  let unclassifiedCount = 0;
  let unclassifiedCents = 0;

  const merchantMap = new Map();
  const locationMap = new Map();
  const tagMap = new Map();
  const costTypeBuckets = new Map(
    COST_TYPE_DEFINITIONS.map(def => [def.key, { key: def.key, label: def.label, count: 0, amountCents: 0 }]),
  );
  const scopeBuckets = new Map(
    SCOPE_DEFINITIONS.map(def => [def.key, { key: def.key, label: def.label, count: 0, amountCents: 0 }]),
  );

  for (const tx of transactions) {
    if (tx.type !== 'expense' || monthOfDay(tx.date) !== targetMonth) continue;
    totalExpenseCount += 1;
    totalExpenseCents = addCents(totalExpenseCents, tx.amountCents);

    const ann = annotationForTransaction(tx, annotationByTxId.get(tx.id) ?? null);
    const costTypeKey = ann && VALID_COST_TYPES.has(ann.costType) ? ann.costType : 'none';
    const scopeKey = ann && VALID_SCOPES.has(ann.scope) ? ann.scope : 'none';
    const merchant = typeof ann?.merchant === 'string' ? ann.merchant.trim() : '';
    const location = typeof ann?.location === 'string' ? ann.location.trim() : '';

    const rawTags = Array.isArray(ann?.tags) ? ann.tags : [];
    const txTags = [];
    const seenTxTags = new Set();
    for (const rawTag of rawTags) {
      if (typeof rawTag !== 'string') continue;
      const trimmed = rawTag.trim();
      if (!trimmed) continue;
      const folded = trimmed.toLocaleLowerCase('de');
      if (seenTxTags.has(folded)) continue;
      seenTxTags.add(folded);
      txTags.push(trimmed);
    }

    const costBucket = costTypeBuckets.get(costTypeKey);
    costBucket.count += 1;
    costBucket.amountCents = addCents(costBucket.amountCents, tx.amountCents);

    const scopeBucket = scopeBuckets.get(scopeKey);
    scopeBucket.count += 1;
    scopeBucket.amountCents = addCents(scopeBucket.amountCents, tx.amountCents);

    if (merchant) addAggregateEntry(merchantMap, merchant, tx.amountCents);
    if (location) addAggregateEntry(locationMap, location, tx.amountCents);
    for (const tag of txTags) addAggregateEntry(tagMap, tag, tx.amountCents);

    const isClassified = costTypeKey !== 'none'
      || scopeKey !== 'none'
      || merchant !== ''
      || location !== ''
      || txTags.length > 0;
    if (isClassified) {
      classifiedCount += 1;
    } else {
      unclassifiedCount += 1;
      unclassifiedCents = addCents(unclassifiedCents, tx.amountCents);
    }
  }

  const sortRanked = (a, b) => b.amountCents - a.amountCents || a.label.localeCompare(b.label, 'de');

  const topMerchants = [...merchantMap.values()]
    .sort(sortRanked)
    .slice(0, topLimit)
    .map(entry => ({
      label: entry.label,
      count: entry.count,
      amountCents: entry.amountCents,
      shareBps: shareBpsOf(entry.amountCents, totalExpenseCents),
    }));

  const topLocations = [...locationMap.values()]
    .sort(sortRanked)
    .slice(0, topLimit)
    .map(entry => ({
      label: entry.label,
      count: entry.count,
      amountCents: entry.amountCents,
      shareBps: shareBpsOf(entry.amountCents, totalExpenseCents),
    }));

  const byCostType = COST_TYPE_DEFINITIONS.map(def => {
    const bucket = costTypeBuckets.get(def.key);
    return {
      key: bucket.key,
      label: bucket.label,
      count: bucket.count,
      amountCents: bucket.amountCents,
      shareBps: shareBpsOf(bucket.amountCents, totalExpenseCents),
    };
  });

  const byScope = SCOPE_DEFINITIONS.map(def => {
    const bucket = scopeBuckets.get(def.key);
    return {
      key: bucket.key,
      label: bucket.label,
      count: bucket.count,
      amountCents: bucket.amountCents,
      shareBps: shareBpsOf(bucket.amountCents, totalExpenseCents),
    };
  });

  const topTags = [...tagMap.values()]
    .sort(sortRanked)
    .slice(0, topLimit)
    .map(entry => ({
      label: entry.label,
      count: entry.count,
      amountCents: entry.amountCents,
    }));

  return {
    month: targetMonth,
    totalExpenseCount,
    totalExpenseCents,
    classifiedCount,
    unclassifiedCount,
    unclassifiedCents,
    topMerchants,
    topLocations,
    byCostType,
    byScope,
    topTags,
  };
}

/** Computes monthly cashbook statistics, category breakdowns, daily bars, and a multi-month trend. */
export function summarizeStatistics(data, { month, asOfDate, trendMonths = 6 } = {}) {
  if (!isCalendarDay(asOfDate)) throw new RangeError(`Ungültiger Stichtag: ${asOfDate}`);
  const targetMonth = month ?? asOfDate.slice(0, 7);
  if (!isCalendarMonth(targetMonth)) throw new RangeError(`Ungültiger Monat: ${targetMonth}`);

  const ledger = data.ledger;
  const catById = new Map(ledger.categories.map(cat => [cat.id, cat]));
  const monthPlan = data.budget.months.find(m => m.month === targetMonth) ?? null;
  const planLimits = new Map((monthPlan?.categoryLimits ?? []).map(row => [row.categoryId, row.limitCents]));

  let incomeCents = 0;
  let grossExpenseCents = 0;
  let transactionCount = 0;
  const byCategory = new Map();
  const byGroup = new Map();
  const totalDays = daysInMonth(targetMonth);
  const dailyExpenses = Array.from({ length: totalDays }, (_, index) => ({
    day: index + 1,
    date: `${targetMonth}-${String(index + 1).padStart(2, '0')}`,
    expenseCents: 0,
    incomeCents: 0,
  }));

  for (const tx of ledger.transactions) {
    if (monthOfDay(tx.date) !== targetMonth) continue;
    transactionCount++;
    const dayIndex = Number(tx.date.slice(8, 10)) - 1;
    if (tx.type === 'income') {
      incomeCents = addCents(incomeCents, tx.amountCents);
      dailyExpenses[dayIndex].incomeCents = addCents(dailyExpenses[dayIndex].incomeCents, tx.amountCents);
    } else {
      grossExpenseCents = addCents(grossExpenseCents, tx.amountCents);
      dailyExpenses[dayIndex].expenseCents = addCents(dailyExpenses[dayIndex].expenseCents, tx.amountCents);
      byCategory.set(tx.categoryId, addCents(byCategory.get(tx.categoryId) ?? 0, tx.amountCents));
      const group = topCategoryOf(tx.categoryId, catById);
      const existing = byGroup.get(group.groupId) ?? { groupId: group.groupId, name: group.name, amountCents: 0 };
      existing.amountCents = addCents(existing.amountCents, tx.amountCents);
      byGroup.set(group.groupId, existing);
    }
  }

  let transferVolumeCents = 0;
  let transferCount = 0;
  for (const tr of ledger.transfers) {
    if (monthOfDay(tr.date) !== targetMonth) continue;
    transferCount++;
    transferVolumeCents = addCents(transferVolumeCents, tr.amountCents);
  }

  const refunds = refundAdjustments({
    transactions: ledger.transactions,
    refundLinks: data.refunds,
    month: targetMonth,
  });
  let linkedRefundCents = 0;
  for (const entry of refunds.entries) linkedRefundCents = addCents(linkedRefundCents, entry.amountCents);
  const netExpenseCents = addCents(grossExpenseCents, -linkedRefundCents);
  const netCashflowCents = addCents(incomeCents, -grossExpenseCents);

  const topGroups = [...byGroup.values()]
    .sort((a, b) => b.amountCents - a.amountCents || a.name.localeCompare(b.name, 'de'))
    .map((group, index) => ({
      ...group,
      colorIndex: index,
      shareBasisPoints: shareBasisPoints(group.amountCents, grossExpenseCents),
    }));

  const categoryIds = new Set([...byCategory.keys(), ...planLimits.keys()]);
  const categories = [...categoryIds].map(categoryId => {
    const amountCents = byCategory.get(categoryId) ?? 0;
    const budgetLimitCents = planLimits.get(categoryId) ?? null;
    return {
      categoryId,
      name: categoryPathName(categoryId, catById),
      amountCents,
      budgetLimitCents,
      shareBasisPoints: shareBasisPoints(amountCents, grossExpenseCents),
      utilizationPercent: budgetLimitCents && budgetLimitCents > 0 ? Math.round((amountCents / budgetLimitCents) * 100) : null,
    };
  }).sort((a, b) => b.amountCents - a.amountCents || a.name.localeCompare(b.name, 'de'));

  const months = monthSeries(targetMonth, trendMonths);
  const budgetByMonth = new Map(data.budget.months.map(m => [m.month, m.limitCents]));
  const totalsByMonth = new Map(months.map(m => [m, { incomeCents: 0, expenseCents: 0 }]));
  for (const tx of ledger.transactions) {
    const m = monthOfDay(tx.date);
    const bucket = totalsByMonth.get(m);
    if (!bucket) continue;
    if (tx.type === 'income') bucket.incomeCents = addCents(bucket.incomeCents, tx.amountCents);
    else bucket.expenseCents = addCents(bucket.expenseCents, tx.amountCents);
  }
  const trend = months.map(m => {
    const bucket = totalsByMonth.get(m);
    return {
      month: m,
      incomeCents: bucket.incomeCents,
      expenseCents: bucket.expenseCents,
      netCashflowCents: addCents(bucket.incomeCents, -bucket.expenseCents),
      budgetLimitCents: budgetByMonth.get(m) ?? null,
    };
  });

  return {
    month: targetMonth,
    asOfDate,
    incomeCents,
    grossExpenseCents,
    linkedRefundCents,
    netExpenseCents,
    netCashflowCents,
    budgetLimitCents: monthPlan?.limitCents ?? null,
    transferVolumeCents,
    transferCount,
    transactionCount,
    accountBalances: accountBalancesAsOf(ledger, asOfDate),
    topGroups,
    categories,
    dailyExpenses,
    trend,
  };
}

const monthlyEstimateForRule = rule => monthlyEquivalentCents(rule);

/** Computes historical averages, recurring commitments, goal burden, and liquidity checks as planning aids. */
export function computePlanningAids(data, { asOfDate, month, horizonDays = 90 } = {}) {
  if (!isCalendarDay(asOfDate)) throw new RangeError(`Ungültiger Stichtag: ${asOfDate}`);
  const targetMonth = month ?? asOfDate.slice(0, 7);
  if (!isCalendarMonth(targetMonth)) throw new RangeError(`Ungültiger Monat: ${targetMonth}`);

  const ledger = data.ledger;
  const catById = new Map(ledger.categories.map(cat => [cat.id, cat]));
  const accById = new Map(ledger.accounts.map(acc => [acc.id, acc]));
  const parentIds = new Set(ledger.categories.map(cat => cat.parentId).filter(Boolean));
  const leafExpenseIds = new Set(
    ledger.categories
      .filter(cat => (cat.type === 'expense' || cat.type === 'both') && !parentIds.has(cat.id))
      .map(cat => cat.id),
  );

  // Average over up to the 3 latest active transaction months <= targetMonth.
  const monthTotals = new Map();
  for (const tx of ledger.transactions) {
    const m = monthOfDay(tx.date);
    if (m > targetMonth) continue;
    const entry = monthTotals.get(m) ?? { expenseCents: 0, incomeCents: 0, byCategory: new Map() };
    if (tx.type === 'income') {
      entry.incomeCents = addCents(entry.incomeCents, tx.amountCents);
    } else {
      entry.expenseCents = addCents(entry.expenseCents, tx.amountCents);
      if (leafExpenseIds.has(tx.categoryId)) {
        entry.byCategory.set(tx.categoryId, addCents(entry.byCategory.get(tx.categoryId) ?? 0, tx.amountCents));
      }
    }
    monthTotals.set(m, entry);
  }
  const activeMonths = [...monthTotals.keys()].sort().slice(-3);
  const divisor = activeMonths.length || 1;
  let totalHistExpense = 0;
  let totalHistIncome = 0;
  const histCategorySum = new Map();
  for (const m of activeMonths) {
    const entry = monthTotals.get(m);
    totalHistExpense = addCents(totalHistExpense, entry.expenseCents);
    totalHistIncome = addCents(totalHistIncome, entry.incomeCents);
    for (const [catId, cents] of entry.byCategory) {
      histCategorySum.set(catId, addCents(histCategorySum.get(catId) ?? 0, cents));
    }
  }
  const averageExpenseCents = activeMonths.length ? Math.round(totalHistExpense / divisor) : 0;
  const averageIncomeCents = activeMonths.length ? Math.round(totalHistIncome / divisor) : 0;
  const averageSavingsCents = addCents(averageIncomeCents, -averageExpenseCents);
  const monthPlan = data.budget.months.find(m => m.month === targetMonth) ?? null;
  const currentLimits = new Map((monthPlan?.categoryLimits ?? []).map(row => [row.categoryId, row.limitCents]));

  const categorySuggestions = [...histCategorySum.entries()].map(([categoryId, sumCents]) => ({
    categoryId,
    name: categoryPathName(categoryId, catById),
    averageExpenseCents: Math.round(sumCents / divisor),
    currentLimitCents: currentLimits.get(categoryId) ?? null,
  })).sort((a, b) => b.averageExpenseCents - a.averageExpenseCents || a.name.localeCompare(b.name, 'de'));
  const categorySuggestionSum = categorySuggestions.reduce((sum, item) => addCents(sum, item.averageExpenseCents), 0);
  const suggestedTotalLimitCents = Math.max(averageExpenseCents, categorySuggestionSum);

  let monthlyRecurringExpenseCents = 0;
  let monthlyRecurringIncomeCents = 0;
  const activeRules = [];
  for (const rule of ledger.recurring) {
    if (!isActiveContract(rule)) continue;
    const est = monthlyEstimateForRule(rule);
    if (rule.type === 'income') monthlyRecurringIncomeCents = addCents(monthlyRecurringIncomeCents, est);
    else monthlyRecurringExpenseCents = addCents(monthlyRecurringExpenseCents, est);
    activeRules.push({
      id: rule.id,
      type: rule.type,
      amountCents: rule.amountCents,
      interval: rule.interval,
      monthlyEquivalentCents: est,
      accountId: rule.accountId,
      accountName: accById.get(rule.accountId)?.name ?? rule.accountId,
      categoryId: rule.categoryId,
      categoryName: categoryPathName(rule.categoryId, catById),
      startDate: rule.startDate,
      endDate: rule.endDate ?? null,
    });
  }

  const goals = summarizeDesktopGoals(data, { asOfMonth: targetMonth, asOfDate });
  const forecastResult = forecastDesktop(data, { asOf: asOfDate, days: horizonDays });
  const deficitAccounts = ledger.accounts
    .map(acc => ({
      accountId: acc.id,
      name: acc.name,
      lowest: forecastResult.lowestByAccount[acc.id],
    }))
    .filter(item => item.lowest && item.lowest.balanceCents < 0);

  return {
    month: targetMonth,
    asOfDate,
    horizonDays,
    monthlyAverages: {
      activeMonths,
      averageExpenseCents,
      averageIncomeCents,
      averageSavingsCents,
      suggestedTotalLimitCents,
      categorySuggestions,
    },
    recurringCommitments: {
      activeRules,
      monthlyRecurringExpenseCents,
      monthlyRecurringIncomeCents,
      netRecurringCents: addCents(monthlyRecurringIncomeCents, -monthlyRecurringExpenseCents),
    },
    goalBurden: {
      monthlyFrameworkBurdenCents: goals.monthlyFrameworkBurdenCents,
      openObligationsCents: goals.openObligationsCents,
    },
    liquidityCheck: {
      startingTotalCents: forecastResult.rows[0]?.totalCents ?? 0,
      endingTotalCents: forecastResult.ending.totalCents,
      lowestTotal: forecastResult.lowestTotal,
      deficitAccounts,
      dailySeries: forecastResult.rows.map(row => ({ date: row.date, totalCents: row.totalCents })),
      through: forecastResult.through,
      openEventCount: forecastResult.openEvents.length,
    },
  };
}

export { nextMonth };
