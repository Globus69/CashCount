// Pure planning calculations. All amounts are safe integer cents; no ledger writes.
import { summarizeFunding } from './funding.mjs';

function cents(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a nonnegative safe cent integer`);
  }
  return value;
}

function add(a, b) {
  const result = a + b;
  if (!Number.isSafeInteger(result)) throw new RangeError('cent sum exceeds the safe integer range');
  return result;
}

function id(value, label) {
  if (typeof value !== 'string' || value.trim() !== value || !value) {
    throw new TypeError(`${label} must be a nonempty ID`);
  }
  return value;
}

function month(value) {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value.startsWith('0000')) {
    throw new TypeError('month must be YYYY-MM');
  }
  return value;
}

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(value)) {
    throw new TypeError('date must be YYYY-MM-DD');
  }
  const [year, m, day] = value.split('-').map(Number);
  if (year === 0) throw new TypeError('date must be a real calendar day');
  const parsed = new Date(0);
  parsed.setUTCHours(0, 0, 0, 0);
  parsed.setUTCFullYear(year, m - 1, day);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== m - 1 || parsed.getUTCDate() !== day) {
    throw new TypeError('date must be a real calendar day');
  }
  return value;
}

function shiftMonth(value, offset) {
  const [year, m] = value.split('-').map(Number);
  const index = year * 12 + m - 1 + offset;
  if (index >= 10000 * 12) throw new RangeError('month exceeds supported range');
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String(index % 12 + 1).padStart(2, '0')}`;
}

function monthDistance(from, to) {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + tm - fm;
}

/** Spread a cent amount over consecutive months. The final month receives the rounding remainder. */
export function distributeMonthlyCents(totalCents, startMonth, numberOfMonths) {
  cents(totalCents, 'totalCents');
  month(startMonth);
  if (!Number.isSafeInteger(numberOfMonths) || numberOfMonths < 1) {
    throw new RangeError('numberOfMonths must be a positive safe integer');
  }
  const base = Math.floor(totalCents / numberOfMonths);
  const remainder = totalCents % numberOfMonths;
  return Array.from({ length: numberOfMonths }, (_, index) => ({
    month: shiftMonth(startMonth, index),
    plannedCents: index === numberOfMonths - 1 ? add(base, remainder) : base,
  }));
}

/** A twelve-month planned share of an annual cost, with exact cent distribution. */
export function annualCostSchedule(annualCents, startMonth) {
  return distributeMonthlyCents(annualCents, startMonth, 12);
}

/**
 * One purpose across goal, category plan and planned event. Assignments are virtual plan
 * progress. Only expense transactions with this purpose reduce the open obligation.
 * No assignment is called funded unless a separate envelope-financing result is supplied.
 */
export function summarizeGoal({ goal, asOfMonth, asOfDate, assignments = [], transactions = [], categoryPlans = [], plannedEvents = [], links = [] }) {
  if (!goal || typeof goal !== 'object') throw new TypeError('goal is required');
  id(goal.id, 'goal.id');
  const purposeId = id(goal.purposeId ?? goal.id, 'goal.purposeId');
  const targetCents = cents(goal.targetCents, 'goal.targetCents');
  // `dueDate` is the desktop contract field; `targetDate` is accepted for
  // callers of the goal-specific planning API.
  const targetDate = goal.dueDate ?? goal.targetDate ?? null;
  if (targetDate !== null) date(targetDate);
  month(asOfMonth);
  if (asOfDate !== undefined) date(asOfDate);
  for (const [label, rows] of Object.entries({ assignments, transactions, categoryPlans, plannedEvents, links })) {
    if (!Array.isArray(rows)) throw new TypeError(`${label} must be an array`);
  }
  const matchingEvents = plannedEvents.filter(row => row.purposeId === purposeId || row.goalId === goal.id);
  const eventIds = new Set(matchingEvents.map(row => row.id).filter(Boolean));
  const linkedAmounts = new Map();
  for (const link of links) {
    if (!eventIds.has(link.eventId) || !link.transactionId) continue;
    if (linkedAmounts.has(link.transactionId)) throw new Error(`duplicate linked transaction ID: ${link.transactionId}`);
    linkedAmounts.set(link.transactionId, link.amountCents ?? null);
  }

  let assignedCents = 0;
  const assignmentIds = new Set();
  for (const row of assignments) {
    if (row.goalId !== goal.id && row.purposeId !== purposeId) continue;
    const rowId = id(row.id, 'assignment.id');
    if (assignmentIds.has(rowId)) throw new Error(`duplicate assignment ID: ${rowId}`);
    assignmentIds.add(rowId);
    month(row.month);
    const assigned = cents(row.assignedCents ?? row.amountCents, 'assignedCents');
    if (row.month <= asOfMonth) assignedCents = add(assignedCents, assigned);
  }

  let paidCents = 0;
  const transactionIds = new Set();
  for (const row of transactions) {
    if (row.purposeId !== purposeId && !linkedAmounts.has(row.id)) continue;
    const rowId = id(row.id, 'transaction.id');
    if (transactionIds.has(rowId)) throw new Error(`duplicate transaction ID: ${rowId}`);
    transactionIds.add(rowId);
    const bookedDate = date(row.date);
    const amountCents = cents(linkedAmounts.get(row.id) ?? row.amountCents, 'amountCents');
    if (amountCents === 0 || !['expense', 'income'].includes(row.type)) {
      throw new TypeError('linked transaction must be a positive expense or income');
    }
    if (row.type === 'expense' && bookedDate.slice(0, 7) <= asOfMonth &&
        (asOfDate === undefined || bookedDate <= asOfDate)) {
      paidCents = add(paidCents, amountCents);
    }
  }

  const matchingCategoryPlans = categoryPlans.filter(row => row.purposeId === purposeId);
  for (const row of matchingCategoryPlans) {
    month(row.month);
    cents(row.plannedCents, 'category plan plannedCents');
  }
  for (const row of matchingEvents) {
    date(row.date);
    cents(row.amountCents, 'planned event amountCents');
  }

  const openCents = Math.max(0, targetCents - paidCents);
  // A payment may consume an earlier virtual assignment. Taking the larger progress
  // avoids counting that same cent as both an assignment and a payment.
  const plannedProgressCents = Math.min(targetCents, Math.max(assignedCents, paidCents));
  const toPlanCents = targetCents - plannedProgressCents;
  const remainingMonths = targetDate === null ? null : Math.max(0, monthDistance(asOfMonth, targetDate.slice(0, 7)) + 1);
  const monthlyPlan = remainingMonths
    ? distributeMonthlyCents(toPlanCents, asOfMonth, remainingMonths)
    : [];

  return {
    goalId: goal.id, purposeId, targetCents, targetDate, asOfMonth,
    assignedCents, paidCents, openCents, plannedProgressCents, toPlanCents,
    remainingMonths, overdue: remainingMonths === 0 && openCents > 0,
    monthlyPlan, monthlyRateCents: monthlyPlan[0]?.plannedCents ?? (targetDate === null ? goal.monthlyContributionCents ?? null : null),
    // Same purpose in a category plan or event is a reference, never another charge.
    linkedCategoryPlanCount: matchingCategoryPlans.length,
    linkedPlannedEventCount: matchingEvents.length,
    monthlyFrameworkBurdenCents: monthlyPlan[0]?.plannedCents ?? (targetDate === null ? goal.monthlyContributionCents ?? 0 : 0),
    freeUseDeductionCents: openCents,
    fundingStatus: 'ungedeckt',
    financedCents: null,
  };
}

/** Reject two independent goals for one purpose before aggregating framework burdens. */
export function assertUniqueGoalPurposes(goals) {
  if (!Array.isArray(goals)) throw new TypeError('goals must be an array');
  const seen = new Set();
  for (const goal of goals) {
    const purposeId = id(goal.purposeId ?? goal.id, 'goal.purposeId');
    if (seen.has(purposeId)) throw new Error(`duplicate goal purposeId: ${purposeId}`);
    seen.add(purposeId);
  }
  return true;
}

/** Aggregate goals once per purpose; linked category plans and events add no second charge. */
export function summarizeGoals({ goals, ...shared }) {
  assertUniqueGoalPurposes(goals);
  const items = goals.map(goal => summarizeGoal({ ...shared, goal }));
  return {
    items,
    monthlyFrameworkBurdenCents: items.reduce((sum, item) => add(sum, item.monthlyFrameworkBurdenCents), 0),
    openObligationsCents: items.reduce((sum, item) => add(sum, item.openCents), 0),
    fundingStatus: 'ungedeckt',
  };
}

/** Adapt the validated desktop root to the goal calculator without creating an
 * additional expense. Actual payments require an explicit goal purpose or a
 * plan-event link; matching a category alone would misattribute spending. */
export function summarizeDesktopGoals(data, { asOfMonth, asOfDate } = {}) {
  if (!data || !Array.isArray(data.goals) || !data.ledger || !data.plans || !data.budget) {
    throw new TypeError('canonical desktop snapshot required');
  }
  month(asOfMonth);
  assertUniqueGoalPurposes(data.goals);
  const [year, monthNumber] = asOfMonth.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const lastDay = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][monthNumber - 1];
  // A month-only caller keeps the historical month-end view. A day caller uses
  // that local day for real money and payments, while plans stay monthly.
  const fundingDate = asOfDate === undefined ? `${asOfMonth}-${String(lastDay).padStart(2, '0')}` : date(asOfDate);
  const { coveredByGoalId } = summarizeFunding(data, { asOfDate: fundingDate });
  const goalById = new Map(data.goals.map(goal => [goal.id, goal]));
  const eventById = new Map(data.plans.events.map(event => [event.id, event]));
  const transactionsById = new Map(data.ledger.transactions.map(tx => [tx.id, tx]));
  const purposeByTransaction = new Map();
  for (const tx of data.ledger.transactions) {
    if (tx.purposeId != null) purposeByTransaction.set(tx.id, { purposeId: tx.purposeId, amountCents: tx.amountCents });
  }
  for (const link of data.plans.links) {
    if (!link.transactionId) continue;
    const event = eventById.get(link.eventId);
    if (!event?.goalId || event.type !== 'expense') continue;
    const goal = goalById.get(event.goalId);
    const tx = transactionsById.get(link.transactionId);
    if (!goal || !tx || tx.type !== 'expense') continue;
    const purposeId = goal.purposeId ?? goal.id;
    const previous = purposeByTransaction.get(tx.id);
    if (previous != null && previous.purposeId !== purposeId) throw new RangeError(`transaction ${tx.id} belongs to conflicting purposes`);
    purposeByTransaction.set(tx.id, { purposeId, amountCents: link.amountCents ?? tx.amountCents });
  }
  const transactions = data.ledger.transactions.filter(tx => purposeByTransaction.has(tx.id))
    .map(tx => ({ ...tx, ...purposeByTransaction.get(tx.id) }));
  const categoryPlans = data.budget.months.flatMap(plan => plan.categoryLimits
    .filter(row => row.purposeId != null).map(row => ({ ...row, month: plan.month, plannedCents: row.limitCents })));
  const items = data.goals.map(goal => {
    const purposeId = goal.purposeId ?? goal.id;
    const assignments = (goal.assignments ?? []).map(row => ({ ...row, goalId: goal.id }));
    const plannedEvents = data.plans.events.filter(event => event.goalId === goal.id || event.purposeId === purposeId)
      .map(event => ({ ...event, purposeId }));
    const summary = summarizeGoal({ goal, asOfMonth, asOfDate: fundingDate, assignments, transactions, categoryPlans, plannedEvents });
    const financedCents = Math.min(summary.openCents, coveredByGoalId[goal.id] ?? 0);
    return { ...summary, financedCents,
      freeUseDeductionCents: summary.openCents - financedCents,
      unfundedPlannedCents: Math.max(0, summary.plannedProgressCents - financedCents),
      fundingStatus: financedCents > 0 ? (financedCents >= summary.openCents ? 'gedeckt' : 'teilweise gedeckt') : 'ungedeckt',
      archived: goal.archived === true, name: goal.name, categoryId: goal.categoryId ?? null };
  });
  return { items,
    monthlyFrameworkBurdenCents: items.filter(item => !item.archived).reduce((sum, item) => add(sum, item.monthlyFrameworkBurdenCents), 0),
    openObligationsCents: items.filter(item => !item.archived).reduce((sum, item) => add(sum, item.openCents), 0),
    fundingStatus: items.some(item => !item.archived && item.financedCents < item.openCents) ? 'ungedeckt' : 'gedeckt' };
}
