import { addCents, isCalendarDay, isCalendarMonth, monthOfDay } from './model.mjs';
import { nextMonth } from './budgets.mjs';
import { refundAdjustments } from './refunds.mjs';
import { summarizeDesktopGoals } from './goals.mjs';
import { forecastDesktop } from './forecast.mjs';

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
    balances.set(tr.toAccountId, addCents(balances.get(tr.toAccountId) ?? 0, tr.amountCents));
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

const monthlyEstimateForRule = rule => {
  if (rule.interval === 'daily') return rule.amountCents * 30;
  if (rule.interval === 'weekly') return Math.round((rule.amountCents * 52) / 12);
  if (rule.interval === 'yearly') return Math.round(rule.amountCents / 12);
  return rule.amountCents;
};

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
    if (rule.active === false) continue;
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
