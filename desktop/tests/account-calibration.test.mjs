import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { accountBalanceAt, previewAccountCalibration, reconcileAdditionalAccounts } from '../core/accounts.mjs';

function fixture() {
  const root = createEmptyDesktopData();
  root.ledger.accounts = [{id:'bank',name:'Test Bank',startBalanceCents:10000}, {id:'cash',name:'Test Bar',startBalanceCents:1000}];
  root.ledger.categories = [{id:'both',name:'Test Kategorie',type:'both'}];
  root.ledger.transactions = [
    {id:'in',date:'2026-03-01',type:'income',amountCents:2000,accountId:'bank',categoryId:'both'},
    {id:'out',date:'2026-03-02',type:'expense',amountCents:1500,accountId:'bank',categoryId:'both'},
    {id:'same-day',date:'2026-03-10',type:'expense',amountCents:700,accountId:'bank',categoryId:'both'},
    {id:'later',date:'2026-03-12',type:'income',amountCents:300,accountId:'bank',categoryId:'both'},
  ];
  root.ledger.transfers = [{id:'transfer',date:'2026-03-03',amountCents:500,fromAccountId:'cash',toAccountId:'bank'}];
  return root;
}

test('calibration fixes the opening-day balance, offsets earlier flows, and preserves every booking', () => {
  const root = fixture(); const original = structuredClone(root);
  const result = previewAccountCalibration(root, {accountId:'bank',date:'2026-03-10',balanceCents:25000});
  assert.deepEqual(root, original);
  assert.equal(result.previousBalanceCents, 11000);
  assert.equal(result.adjustmentCents, 14000);
  assert.equal(result.data.ledger.accounts[0].startBalanceCents, 24000);
  assert.equal(accountBalanceAt(result.data,'bank','2026-03-10',{beginning:true}),25000);
  assert.equal(accountBalanceAt(result.data,'bank','2026-03-10'),24300);
  assert.equal(accountBalanceAt(result.data,'bank','2026-03-12'),24600);
  assert.equal(accountBalanceAt(result.data,'cash','2026-03-12'),500);
  for (const key of ['transactions','transfers','categories']) assert.deepEqual(result.data.ledger[key], original.ledger[key]);
  assert.deepEqual(result.data.ledger.accounts[1], original.ledger.accounts[1]);
  assert.deepEqual(result.data.budget.calibrations[0], {accountId:'bank',date:'2026-03-10',balanceCents:25000,appliedStartBalanceCents:24000,originalStartBalanceCents:10000});
});

test('recalibration is idempotent and accepts zero and negative real balances', () => {
  let root = fixture();
  for (const balanceCents of [0,-1234,10000]) {
    root = previewAccountCalibration(root,{accountId:'bank',date:'2026-03-10',balanceCents}).data;
    const repeated = previewAccountCalibration(root,{accountId:'bank',date:'2026-03-10',balanceCents});
    assert.equal(repeated.adjustmentCents,0);
    assert.deepEqual(repeated.data,root);
    assert.equal(accountBalanceAt(root,'bank','2026-03-10',{beginning:true}),balanceCents);
    assert.equal(root.budget.calibrations.length,1);
    assert.equal(root.budget.calibrations[0].originalStartBalanceCents,10000);
  }
});

test('configured additional accounts restart after calibration without silently overwriting their start', () => {
  const root = previewAccountCalibration(fixture(),{accountId:'bank',date:'2026-03-10',balanceCents:25000}).data;
  const config = {additionalAccounts:[{id:'bank',name:'Test Bank',startBalanceCents:10000}]};
  assert.deepEqual(reconcileAdditionalAccounts(root,config),root);
  assert.throws(() => reconcileAdditionalAccounts(root,{additionalAccounts:[{id:'bank',name:'Test Bank',startBalanceCents:9999}]}));
  const moved = structuredClone(root); moved.ledger.accounts[0].startBalanceCents++;
  assert.throws(() => reconcileAdditionalAccounts(moved,config));
});

test('calibration rejects invalid dates, unknown accounts, unsafe cents and offset overflow atomically', () => {
  const root = fixture(); const before = JSON.stringify(root);
  for (const patch of [{date:'2026-02-30'},{accountId:'unknown'},{balanceCents:0.1},{balanceCents:Number.MAX_SAFE_INTEGER+1}]) {
    assert.throws(() => previewAccountCalibration(root,{accountId:'bank',date:'2026-03-10',balanceCents:1000,...patch}));
  }
  const large = fixture(); large.ledger.accounts[0].startBalanceCents = -Number.MAX_SAFE_INTEGER;
  assert.throws(() => previewAccountCalibration(large,{accountId:'bank',date:'2026-03-10',balanceCents:Number.MAX_SAFE_INTEGER}));
  assert.equal(JSON.stringify(root),before);
});

test('optional calibration metadata is strict and older roots keep their exact budget shape', () => {
  const old = fixture(); assert.deepEqual(normalizeDesktopData(old).budget,old.budget);
  const root = previewAccountCalibration(old,{accountId:'bank',date:'2026-03-10',balanceCents:0}).data;
  for (const modify of [r=>r.date='2026-02-30',r=>r.accountId='missing',r=>r.extra=true,r=>r.balanceCents=true,r=>delete r.originalStartBalanceCents]) {
    const bad=structuredClone(root); modify(bad.budget.calibrations[0]); assert.throws(()=>normalizeDesktopData(bad));
  }
  const duplicate=structuredClone(root); duplicate.budget.calibrations.push(duplicate.budget.calibrations[0]);
  assert.throws(()=>normalizeDesktopData(duplicate));
});
