// Function 10: a pure, covered envelope calculation. No ledger or account writes.
// Every reserve (envelope or other purpose such as a goal) belongs in allocations.

const fail = (message) => { throw new RangeError(message); };
const cents = (value, label, nonnegative = false) => {
  if (!Number.isSafeInteger(value) || (nonnegative && value < 0)) fail(`${label} must be a safe ${nonnegative ? 'nonnegative ' : ''}cent integer`);
  return value;
};
const add = (a, b, label) => cents(a + b, label);
const id = (value, label) => {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${label} must be a nonempty ID`);
  return value;
};
const records = (value, label) => {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array`);
  return value;
};
const unique = (values, label) => {
  const found = new Set();
  for (const value of values) {
    id(value, label);
    if (found.has(value)) throw new RangeError(`duplicate ${label}: ${value}`);
    found.add(value);
  }
  return found;
};

/** Booked balance of explicitly selected accounts. Plans and recurring rules are ignored. */
export function fundingBalance({ accounts, transactions = [], transfers = [], selectedAccountIds, defaultAccountId, asOfDate } = {}) {
  const selected = unique(records(selectedAccountIds, 'selectedAccountIds'), 'selected account ID');
  const allAccounts = records(accounts, 'accounts');
  const known = unique(allAccounts.map((a) => a.id), 'account ID');
  for (const accountId of selected) if (!known.has(accountId)) throw new RangeError(`unknown selected account: ${accountId}`);
  if (asOfDate !== undefined) {
    if (typeof asOfDate !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(asOfDate)) throw new TypeError('asOfDate must be YYYY-MM-DD');
    const [year, month, day] = asOfDate.split('-').map(Number);
    const actual = new Date(Date.UTC(year, month - 1, day));
    if (actual.getUTCFullYear() !== year || actual.getUTCMonth() !== month - 1 || actual.getUTCDate() !== day) throw new TypeError('asOfDate is not a calendar day');
  }
  let balanceCents = 0;
  for (const account of allAccounts) {
    cents(account.startBalanceCents, 'startBalanceCents');
    if (selected.has(account.id)) balanceCents = add(balanceCents, account.startBalanceCents, 'funding balance');
  }
  for (const tx of records(transactions, 'transactions')) {
    cents(tx.amountCents, 'transaction amountCents', true);
    if (tx.type !== 'income' && tx.type !== 'expense') throw new TypeError('transaction type must be income or expense');
    const accountId = tx.accountId || defaultAccountId;
    if (!known.has(accountId)) throw new RangeError(`unknown transaction account: ${accountId}`);
    if (asOfDate && tx.date > asOfDate) continue;
    if (selected.has(accountId)) balanceCents = add(balanceCents, tx.type === 'income' ? tx.amountCents : -tx.amountCents, 'funding balance');
  }
  for (const transfer of records(transfers, 'transfers')) {
    cents(transfer.amountCents, 'transfer amountCents', true);
    if (!known.has(transfer.fromAccountId) || !known.has(transfer.toAccountId)) throw new RangeError('unknown transfer account');
    if (asOfDate && transfer.date > asOfDate) continue;
    if (selected.has(transfer.fromAccountId)) balanceCents = add(balanceCents, -transfer.amountCents, 'funding balance');
    // Mehrwaehrung: das Zielkonto traegt den umgerechneten Betrag (wie model.mjs).
    if (selected.has(transfer.toAccountId)) balanceCents = add(balanceCents, transfer.toAmountCents == null ? transfer.amountCents : cents(transfer.toAmountCents, 'transfer toAmountCents', true), 'funding balance');
  }
  return balanceCents;
}

/**
 * allocations: [{id, purposeId, amountCents}], where purposeId is an envelope ID
 * or another unique funding purpose ID. One ID cannot be reserved twice.
 * expenseAssignments: [{transactionId, envelopeId}]. Unassigned expenses still
 * reduce the real funding balance. refundAssignments: [{incomeTransactionId,
 * expenseTransactionId, amountCents}] explicitly credit the expense's envelope.
 */
function evaluateEnvelopes({ accounts, transactions = [], transfers = [], selectedAccountIds,
  defaultAccountId, asOfDate, envelopes = [], allocations = [], expenseAssignments = [], refundAssignments = [] } = {}) {
  const balanceCents = fundingBalance({ accounts, transactions, transfers, selectedAccountIds, defaultAccountId, asOfDate });
  const envelopeList = records(envelopes, 'envelopes');
  const envelopeIds = unique(envelopeList.map((e) => e.id), 'envelope ID');
  const txList = records(transactions, 'transactions');
  unique(txList.map((t) => t.id), 'transaction ID');
  const txById = new Map(txList.map((t) => [t.id, t]));
  const assignedExpense = new Map();
  for (const assignment of records(expenseAssignments, 'expenseAssignments')) {
    id(assignment.transactionId, 'transactionId');
    if (!envelopeIds.has(assignment.envelopeId)) throw new RangeError('unknown envelope reference');
    const tx = txById.get(assignment.transactionId);
    if (!tx || tx.type !== 'expense') throw new RangeError('expense assignment needs a booked expense');
    if (assignedExpense.has(tx.id)) throw new RangeError('expense assigned to multiple envelopes');
    assignedExpense.set(tx.id, assignment.envelopeId);
  }
  const refunded = new Map();
  const incomeUsed = new Map();
  for (const refund of records(refundAssignments, 'refundAssignments')) {
    const income = txById.get(refund.incomeTransactionId);
    const expense = txById.get(refund.expenseTransactionId);
    if (!income || income.type !== 'income' || !expense || expense.type !== 'expense' || !assignedExpense.has(expense.id)) {
      throw new RangeError('refund needs booked income and an assigned expense');
    }
    cents(refund.amountCents, 'refund amountCents', true);
    const expenseTotal = add(refunded.get(expense.id) || 0, refund.amountCents, 'expense refund total');
    const incomeTotal = add(incomeUsed.get(income.id) || 0, refund.amountCents, 'income refund total');
    if (expenseTotal > expense.amountCents || incomeTotal > income.amountCents) throw new RangeError('refund exceeds booked amount');
    refunded.set(expense.id, expenseTotal);
    incomeUsed.set(income.id, incomeTotal);
  }
  const assignedByPurpose = new Map();
  const allocationIds = new Set();
  for (const allocation of records(allocations, 'allocations')) {
    id(allocation.id, 'allocation ID');
    id(allocation.purposeId, 'purpose ID');
    cents(allocation.amountCents, 'allocation amountCents', true);
    if (allocationIds.has(allocation.id)) throw new RangeError('duplicate allocation ID');
    allocationIds.add(allocation.id);
    assignedByPurpose.set(allocation.purposeId, add(assignedByPurpose.get(allocation.purposeId) || 0, allocation.amountCents, 'purpose allocation'));
  }
  const spentByEnvelope = new Map();
  const warnings = [];
  for (const [transactionId, envelopeId] of assignedExpense) {
    const tx = txById.get(transactionId);
    if (asOfDate && tx.date > asOfDate) continue;
    // Spending outside the selected funding accounts cannot consume this pool.
    const accountId = tx.accountId || defaultAccountId;
    if (!selectedAccountIds.includes(accountId)) {
      warnings.push({ code: 'expense-outside-funding', transactionId, envelopeId, accountId });
      continue;
    }
    let net = tx.amountCents;
    if (refunded.has(transactionId)) for (const link of refundAssignments) {
      if (link.expenseTransactionId !== transactionId) continue;
      const income = txById.get(link.incomeTransactionId);
      if (!asOfDate || income.date <= asOfDate) {
        if (!selectedAccountIds.includes(income.accountId || defaultAccountId)) {
          warnings.push({ code: 'refund-outside-funding', transactionId: income.id, expenseTransactionId: transactionId, envelopeId });
          continue;
        }
        net -= link.amountCents;
      }
    }
    spentByEnvelope.set(envelopeId, add(spentByEnvelope.get(envelopeId) || 0, net, 'envelope net spending'));
  }
  const envelopeResults = envelopeList.map((envelope) => {
    const allocatedCents = assignedByPurpose.get(envelope.id) || 0;
    const spentCents = spentByEnvelope.get(envelope.id) || 0;
    const remainingCents = add(allocatedCents, -spentCents, 'envelope remainder');
    return { id: envelope.id, archived: envelope.archived === true, allocatedCents, spentCents,
      remainingCents, deficitCents: Math.max(0, -remainingCents) };
  });
  let reservedCents = 0;
  let deficitCents = 0;
  for (const envelope of envelopeResults) {
    reservedCents = add(reservedCents, Math.max(0, envelope.remainingCents), 'reserved total');
    deficitCents = add(deficitCents, envelope.deficitCents, 'deficit total');
  }
  for (const [purposeId, amount] of assignedByPurpose) if (!envelopeIds.has(purposeId)) {
    reservedCents = add(reservedCents, amount, 'reserved total');
  }
  const unassignedCents = add(balanceCents, -reservedCents, 'unassigned cash');
  return { selectedAccountIds: [...selectedAccountIds], balanceCents, reservedCents,
    unassignedCents, deficitCents, fundingShortfallCents: Math.max(0, -unassignedCents),
    covered: balanceCents >= 0 && unassignedCents >= 0,
    // Control equality: actual cash = free cash + all positive reserves.
    controlCents: add(unassignedCents, reservedCents, 'control balance'), envelopes: envelopeResults, warnings };
}

/** Evaluate the v1 desktop contract. `otherReservations` are funded claims from
 * other modules and therefore consume the same pool, never a second money base. */
export function summarizeEnvelopes(data, { asOfDate, otherReservations = [] } = {}) {
  if (!data || !data.ledger || !data.envelopes) throw new TypeError('desktop ledger and envelopes required');
  const { ledger, envelopes, refunds = [] } = data;
  if (envelopes.settings === null) return { enabled: false, envelopes: [] };
  const { fundingAccountIds, overdraft } = envelopes.settings;
  if (overdraft !== 'reject' && overdraft !== 'allowNegative') throw new TypeError('invalid overdraft policy');
  const buckets = records(envelopes.buckets, 'buckets');
  const categoryOwner = new Map();
  for (const bucket of buckets) {
    for (const categoryId of records(bucket.categoryIds, 'categoryIds')) {
      id(categoryId, 'category ID');
      if (categoryOwner.has(categoryId)) throw new RangeError('category belongs to multiple envelopes');
      categoryOwner.set(categoryId, bucket.id);
    }
  }
  const expenseAssignments = ledger.transactions.filter((t) => t.type === 'expense' && categoryOwner.has(t.categoryId))
    .map((t) => ({ transactionId: t.id, envelopeId: categoryOwner.get(t.categoryId) }));
  const refundAssignments = records(refunds, 'refunds').filter((r) => categoryOwner.has(
    ledger.transactions.find((t) => t.id === r.expenseTransactionId)?.categoryId,
  )).map((r) => ({ incomeTransactionId: r.refundTransactionId,
    expenseTransactionId: r.expenseTransactionId, amountCents: r.amountCents }));
  const month = asOfDate?.slice(0, 7);
  const allocations = records(envelopes.allocations, 'allocations').filter((a) => !month || a.month <= month)
    .map((a) => ({ id: a.id, purposeId: a.bucketId, amountCents: a.amountCents }));
  const bucketIds = unique(buckets.map((b) => b.id), 'bucket ID');
  for (const allocation of allocations) if (!bucketIds.has(allocation.purposeId)) throw new RangeError('allocation refers to unknown bucket');
  const externalIds = unique(records(otherReservations, 'otherReservations').map((r) => r.purposeId), 'external purpose ID');
  for (const purposeId of externalIds) if (bucketIds.has(purposeId)) throw new RangeError('purpose reserved twice');
  for (const reserve of otherReservations) {
    cents(reserve.amountCents, 'other reservation amountCents', true);
    allocations.push({ id: reserve.id, purposeId: reserve.purposeId, amountCents: reserve.amountCents });
  }
  const result = evaluateEnvelopes({ accounts: ledger.accounts, transactions: ledger.transactions,
    transfers: ledger.transfers, selectedAccountIds: fundingAccountIds,
    defaultAccountId: ledger.settings?.defaultAccountId, asOfDate,
    envelopes: buckets, allocations, expenseAssignments, refundAssignments });
  return { ...result, enabled: true, overdraft,
    overdraftViolations: overdraft === 'reject' ? result.envelopes.filter((e) => e.deficitCents > 0).map((e) => e.id) : [] };
}

/** Immutable, validated allocation in the desktop v1 shape. */
export function allocateToEnvelope(data, allocation, options = {}) {
  if (!data.envelopes?.settings) throw new RangeError('envelope system is disabled');
  id(allocation.id, 'allocation ID');
  id(allocation.bucketId, 'bucket ID');
  cents(allocation.amountCents, 'allocation amountCents', true);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(allocation.month)) throw new TypeError('month must be YYYY-MM');
  if (options.asOfDate && allocation.month > options.asOfDate.slice(0, 7)) {
    throw new RangeError('future allocation cannot use a past funding balance');
  }
  const next = { ...data, envelopes: { ...data.envelopes,
    allocations: [...data.envelopes.allocations, { ...allocation }] } };
  if (!summarizeEnvelopes(next, options).covered) throw new RangeError('allocation exceeds covered funding balance');
  return next;
}

/** Immutable transfer of a virtual allocation. Ledger balances stay untouched. */
export function moveEnvelopeFunds(data, sourceAllocationId, destinationBucketId, amountCents, newAllocationId, options = {}) {
  cents(amountCents, 'move amountCents', true);
  id(newAllocationId, 'new allocation ID');
  const source = data.envelopes?.allocations.find((a) => a.id === sourceAllocationId);
  if (!source || amountCents > source.amountCents) throw new RangeError('insufficient source allocation');
  if (options.asOfDate && source.month > options.asOfDate.slice(0, 7)) {
    throw new RangeError('future allocation cannot use a past funding balance');
  }
  const next = { ...data, envelopes: { ...data.envelopes,
    allocations: data.envelopes.allocations.map((a) => a.id === sourceAllocationId
      ? { ...a, amountCents: a.amountCents - amountCents } : { ...a }) } };
  next.envelopes.allocations.push({ id: newAllocationId, month: source.month,
    bucketId: destinationBucketId, amountCents });
  if (!summarizeEnvelopes(next, options).covered) throw new RangeError('move exceeds covered funding balance');
  return next;
}
