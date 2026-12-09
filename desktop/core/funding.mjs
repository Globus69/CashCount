// Read the single verified envelope pool. Goal links are references to its
// existing reserves, never additional reservations or ledger movements.
import { summarizeEnvelopes } from './envelopes.mjs';
import { isCalendarDay, normalizeDesktopData } from './model.mjs';

/**
 * Return the envelope calculation and real positive remainder linked to each
 * goal/purpose. The maps are plain objects keyed by validated IDs. A disabled
 * or overallocated pool proves no goal coverage. Plan rates and virtual goal
 * assignments have no effect on the funding balance.
 */
export function summarizeFunding(data, { asOfDate } = {}) {
  if (!isCalendarDay(asOfDate)) throw new TypeError('asOfDate must be a local calendar day');
  const root = normalizeDesktopData(data);
  const envelopeReport = summarizeEnvelopes(root, { asOfDate });
  const coveredByGoalId = Object.create(null);
  const coveredByPurposeMap = Object.create(null);
  const goalsById = new Map(root.goals.map(goal => [goal.id, goal]));
  for (const goal of root.goals) {
    coveredByGoalId[goal.id] = 0;
    coveredByPurposeMap[goal.purposeId] = 0;
  }
  if (envelopeReport.enabled && envelopeReport.covered) {
    const balances = new Map(envelopeReport.envelopes.map(row => [row.id, row]));
    for (const bucket of root.envelopes.buckets) {
      if (bucket.goalId == null || bucket.archived) continue;
      const goal = goalsById.get(bucket.goalId);
      if (goal.archived) continue;
      const covered = Math.max(0, balances.get(bucket.id).remainingCents);
      coveredByGoalId[goal.id] = covered;
      coveredByPurposeMap[goal.purposeId] = covered;
    }
  }
  return { envelopeReport, coveredByGoalId, coveredByPurposeMap };
}
