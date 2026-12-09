import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { summarizeFunding } from '../core/funding.mjs';

function fixture() {
  const root = createEmptyDesktopData();
  root.ledger.accounts.push({ id: 'bank', name: 'Synthetische Bank', startBalanceCents: 100_000 });
  root.ledger.categories.push({ id: 'cost', name: 'Jahreskosten', type: 'expense' });
  root.goals.push({ id: 'goal', purposeId: 'purpose', name: 'Jahreskosten', targetCents: 60_000,
    monthlyContributionCents: 3_000 });
  root.envelopes.settings = { fundingAccountIds: ['bank'], overdraft: 'reject' };
  root.envelopes.buckets.push({ id: 'bucket', name: 'Rücklage', categoryIds: ['cost'], goalId: 'goal' });
  root.envelopes.allocations.push({ id: 'allocation', month: '2027-01', bucketId: 'bucket', amountCents: 60_000 });
  return root;
}

test('one actual cash base funds explicit envelope once; plan rate creates no reserve', () => {
  const root = normalizeDesktopData(fixture());
  const before = structuredClone(root);
  const result = summarizeFunding(root, { asOfDate: '2027-01-31' });
  assert.equal(result.envelopeReport.balanceCents, 100_000);
  assert.equal(result.envelopeReport.reservedCents, 60_000);
  assert.equal(result.envelopeReport.unassignedCents, 40_000);
  assert.equal(result.envelopeReport.controlCents, 100_000);
  assert.equal(result.coveredByGoalId.goal, 60_000);
  assert.equal(result.coveredByPurposeMap.purpose, 60_000);
  assert.deepEqual(root, before);
  root.envelopes.buckets[0].goalId = undefined;
  delete root.envelopes.buckets[0].goalId;
  const unlinked = summarizeFunding(root, { asOfDate: '2027-01-31' });
  assert.equal(unlinked.coveredByGoalId.goal, 0);
  assert.equal(unlinked.envelopeReport.reservedCents, 60_000);
});

test('planned goal contribution of 30 has no real reserve without allocation', () => {
  const root = fixture();
  root.goals[0].monthlyContributionCents = 3_000;
  root.envelopes.allocations = [];
  const result = summarizeFunding(root, { asOfDate: '2027-01-31' });
  assert.equal(result.coveredByGoalId.goal, 0);
  assert.equal(result.envelopeReport.reservedCents, 0);
  assert.equal(result.envelopeReport.unassignedCents, 100_000);
});

test('partial actual payment consumes the linked envelope and account once', () => {
  const root = fixture();
  root.ledger.transactions.push({ id: 'payment', date: '2027-01-20', type: 'expense', amountCents: 20_000,
    accountId: 'bank', categoryId: 'cost' });
  const result = summarizeFunding(root, { asOfDate: '2027-01-31' });
  assert.equal(result.envelopeReport.balanceCents, 80_000);
  assert.equal(result.envelopeReport.reservedCents, 40_000);
  assert.equal(result.envelopeReport.unassignedCents, 40_000);
  assert.equal(result.coveredByGoalId.goal, 40_000);
  assert.equal(result.envelopeReport.controlCents, 80_000);
});
