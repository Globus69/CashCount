// Explicit refund links are planning data. None of these functions changes the ledger.

function fail(message) {
  throw new TypeError(`Refund link: ${message}`);
}

function id(value, label) {
  if (typeof value !== 'string' || value.trim() !== value || !value) fail(`${label} must be a nonempty ID`);
  return value;
}

function cents(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) fail(`${label} must be a positive safe cent integer`);
  return value;
}

function add(a, b, label) {
  const result = a + b;
  if (!Number.isSafeInteger(result)) fail(`${label} exceeds the safe cent range`);
  return result;
}

function monthOf(date, label) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(`${label} must be YYYY-MM-DD`);
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) fail(`${label} is not a calendar date`);
  return date.slice(0, 7);
}

function inputArray(value, label) {
  if (!Array.isArray(value)) fail(`${label} must be an array`);
  return value;
}

function transactionIndex(transactions) {
  const index = new Map();
  for (const transaction of inputArray(transactions, 'transactions')) {
    if (!transaction || typeof transaction !== 'object') fail('transaction must be an object');
    const key = id(transaction.id, 'transaction.id');
    if (index.has(key)) fail(`duplicate transaction ID ${key}`);
    index.set(key, transaction);
  }
  return index;
}

/**
 * Validate every explicit link, including links outside the displayed month.
 * Returns derived records; the input arrays and transactions are untouched.
 * A missing or changed transaction is an error, never a silently dropped link.
 */
export function validateRefundLinks({ transactions, refundLinks }) {
  const index = transactionIndex(transactions);
  const seen = new Set();
  const incomeUsed = new Map();
  const expenseUsed = new Map();
  const records = [];

  for (const link of inputArray(refundLinks, 'refundLinks')) {
    if (!link || typeof link !== 'object') fail('link must be an object');
    const linkId = id(link.id, 'link.id');
    if (seen.has(linkId)) fail(`duplicate link ID ${linkId}`);
    seen.add(linkId);
    const refundId = id(link.refundTransactionId, 'refundTransactionId');
    const expenseId = id(link.expenseTransactionId, 'expenseTransactionId');
    const amountCents = cents(link.amountCents, 'link.amountCents');
    const income = index.get(refundId);
    const expense = index.get(expenseId);
    if (!income) fail(`missing income transaction ${refundId} for link ${linkId}`);
    if (!expense) fail(`missing expense transaction ${expenseId} for link ${linkId}`);
    if (income.type !== 'income') fail(`transaction ${refundId} is not income`);
    if (expense.type !== 'expense') fail(`transaction ${expenseId} is not an expense`);
    const refundMonth = monthOf(income.date, `income ${refundId} date`);
    const expenseMonth = monthOf(expense.date, `expense ${expenseId} date`);
    cents(income.amountCents, `income ${refundId} amountCents`);
    cents(expense.amountCents, `expense ${expenseId} amountCents`);
    const usedIncome = add(incomeUsed.get(refundId) || 0, amountCents, `income ${refundId} linked total`);
    const usedExpense = add(expenseUsed.get(expenseId) || 0, amountCents, `expense ${expenseId} linked total`);
    if (usedIncome > income.amountCents) fail(`links exceed income ${refundId}`);
    if (usedExpense > expense.amountCents) fail(`links exceed expense ${expenseId}`);
    incomeUsed.set(refundId, usedIncome);
    expenseUsed.set(expenseId, usedExpense);
    const categoryId = expense.categoryId ?? null;
    if (categoryId !== null) id(categoryId, `expense ${expenseId} categoryId`);
    records.push({ id: linkId, refundTransactionId: refundId, expenseTransactionId: expenseId,
      amountCents, date: income.date, refundMonth, expenseMonth, categoryId });
  }
  return records;
}

function sumInto(map, key, amount, label) {
  map.set(key, add(map.get(key) || 0, amount, label));
}

/**
 * Returns a monthly, explicit-only adjustment for budget and envelope consumers.
 * resolveBudgetId(categoryId, originalExpenseMonth, expenseTransactionId) must
 * use the historical category assignment. A null result means no budget owner.
 */
export function refundAdjustments({ transactions, refundLinks, month, resolveBudgetId } = {}) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month.slice(0, 4) === '0000') fail('month must be YYYY-MM');
  if (resolveBudgetId !== undefined && typeof resolveBudgetId !== 'function') fail('resolveBudgetId must be a function');
  const records = validateRefundLinks({ transactions, refundLinks });
  const entries = [];
  const byCategoryCents = new Map();
  const byBudgetCents = new Map();
  let totalCents = 0;
  for (const record of records) {
    if (record.refundMonth !== month) continue;
    const budgetId = resolveBudgetId?.(record.categoryId, record.expenseMonth, record.expenseTransactionId) ?? null;
    if (budgetId !== null) id(budgetId, 'resolved budget ID');
    entries.push({ ...record, budgetId });
    totalCents = add(totalCents, record.amountCents, 'monthly refund total');
    if (record.categoryId !== null) sumInto(byCategoryCents, record.categoryId, record.amountCents, 'category refund total');
    if (budgetId !== null) sumInto(byBudgetCents, budgetId, record.amountCents, 'budget refund total');
  }
  return { month, totalCents, entries,
    byCategoryCents: Object.fromEntries(byCategoryCents),
    byBudgetCents: Object.fromEntries(byBudgetCents) };
}

/** Unlinked income remains ordinary income; useful to display an overpayment. */
export function unlinkedIncomeCents({ transactions, refundLinks, incomeTransactionId }) {
  const key = id(incomeTransactionId, 'incomeTransactionId');
  const index = transactionIndex(transactions);
  const income = index.get(key);
  if (!income || income.type !== 'income') fail(`income transaction ${key} does not exist`);
  cents(income.amountCents, `income ${key} amountCents`);
  const records = validateRefundLinks({ transactions, refundLinks });
  let linked = 0;
  for (const record of records) if (record.refundTransactionId === key) linked = add(linked, record.amountCents, 'linked income total');
  return income.amountCents - linked;
}

/** Gross is the ledger's monthly expense total; linked net is an optional view. */
export function linkedNetExpenses({ transactions, refundLinks, month, includeLinkedRefunds = false, resolveBudgetId } = {}) {
  if (typeof includeLinkedRefunds !== 'boolean') fail('includeLinkedRefunds must be a boolean');
  const adjustments = refundAdjustments({ transactions, refundLinks, month, resolveBudgetId });
  let grossCents = 0;
  for (const transaction of transactions) {
    if (transaction.type !== 'expense') continue;
    if (monthOf(transaction.date, `expense ${transaction.id} date`) !== month) continue;
    grossCents = add(grossCents, cents(transaction.amountCents, `expense ${transaction.id} amountCents`), 'monthly expense total');
  }
  const linkedRefundCents = includeLinkedRefunds ? adjustments.totalCents : 0;
  return { month, grossCents, linkedRefundCents, netCents: grossCents - linkedRefundCents,
    adjustments: includeLinkedRefunds ? adjustments : null };
}
