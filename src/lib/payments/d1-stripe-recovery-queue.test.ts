import test from 'node:test';
import assert from 'node:assert/strict';
import { planStripeRecoveries } from './d1-stripe-recovery-queue';

test('unpaid entitlement absorbs the refund before recovering sent funds', () => {
  assert.equal(planStripeRecoveries({ entitlementSatang: 8000, teacherDebitSatang: 4000,
    sources: [{ id: 'a', amountSatang: 4000, reservedRecoverySatang: 0 }] }).targetRecoverySatang, 0);
});
test('only overpaid amount is recovered across transfers', () => {
  const result = planStripeRecoveries({ entitlementSatang: 8000, teacherDebitSatang: 6000,
    sources: [{ id: 'a', amountSatang: 3000, reservedRecoverySatang: 0 },
      { id: 'b', amountSatang: 1000, reservedRecoverySatang: 0 }] });
  assert.equal(result.targetRecoverySatang, 2000);
  assert.deepEqual(result.jobs, [{ allocationId: 'a', amountSatang: 2000 }]);
});
test('counts queued and recovered instructions alike so duplicate refunds add nothing', () => {
  const result = planStripeRecoveries({ entitlementSatang: 8000, teacherDebitSatang: 4000,
    sources: [{ id: 'a', amountSatang: 8000, reservedRecoverySatang: 4000 }] });
  assert.equal(result.targetRecoverySatang, 4000);
  assert.deepEqual(result.jobs, []);
});
test('subsequent full refund only reserves the remaining reversal amount', () => {
  assert.deepEqual(planStripeRecoveries({ entitlementSatang: 8000, teacherDebitSatang: 8000,
    sources: [{ id: 'a', amountSatang: 8000, reservedRecoverySatang: 4000 }] }).jobs,
  [{ allocationId: 'a', amountSatang: 4000 }]);
});

test('confirmed reversals followed by reinstatement restore entitlement without another transfer', () => {
  const result = planStripeRecoveries({ entitlementSatang:8000,teacherDebitSatang:0,
    sources:[{ id:'a',amountSatang:8000,reservedRecoverySatang:8000,recoveredSatang:8000 }] });
  assert.equal(result.targetRecoverySatang,0);
  assert.equal(result.recoveredSurplusSatang,8000);
  assert.deepEqual(result.jobs,[]);
});

test('an uncertain or queued surplus reversal must stay in reconciliation', () => {
  assert.throws(() => planStripeRecoveries({ entitlementSatang:8000,teacherDebitSatang:0,
    sources:[{ id:'a',amountSatang:8000,reservedRecoverySatang:8000,recoveredSatang:4000 }] }),/reconciliation_required/);
});
test('invalid, over-allocated and duplicate sources cannot create recovery commands', () => {
  assert.throws(() => planStripeRecoveries({ entitlementSatang: 100, teacherDebitSatang: NaN, sources: [] }));
  assert.throws(() => planStripeRecoveries({ entitlementSatang: 100, teacherDebitSatang: 101, sources: [] }));
  const source = { id: 'a', amountSatang: 100, reservedRecoverySatang: 0 };
  assert.throws(() => planStripeRecoveries({ entitlementSatang: 100, teacherDebitSatang: 100, sources: [source, source] }));
  assert.throws(() => planStripeRecoveries({ entitlementSatang: 100, teacherDebitSatang: 0,
    sources: [{ ...source, reservedRecoverySatang: 1 }] }), /reconciliation_required/);
});

test('confirmed recovered principal can back later transfers without exceeding net source funding',()=>{
  const sources=[{id:'first',amountSatang:10000,reservedRecoverySatang:6000,recoveredSatang:6000},
    {id:'later',amountSatang:4000,reservedRecoverySatang:0,recoveredSatang:0}];
  const balanced=planStripeRecoveries({entitlementSatang:10000,teacherDebitSatang:2000,sources});
  assert.equal(balanced.targetRecoverySatang,6000);
  assert.deepEqual(balanced.jobs,[]);
  const loss=planStripeRecoveries({entitlementSatang:10000,teacherDebitSatang:5000,sources});
  assert.equal(loss.targetRecoverySatang,9000);
  assert.deepEqual(loss.jobs,[{allocationId:'first',amountSatang:3000}]);
  assert.throws(()=>planStripeRecoveries({entitlementSatang:10000,teacherDebitSatang:0,
    sources:[sources[0],{...sources[1],amountSatang:6001}]}),/invalid_recovery_basis/);
});
