import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateRetainedCancellationLoss } from './stripe-cancellation-loss';

const base = { originalCashSatang:10000,initialCashRefundSatang:5000,cumulativeCashRefundSatang:5000,
  principalDisputeLossSatang:0,retainedCashPayoutSatang:4000 };
test('initial refund is not charged again to retained entitlement', () => {
  assert.deepEqual(allocateRetainedCancellationLoss(base),{refundDebitSatang:0,disputeDebitSatang:0,totalDebitSatang:0});
});
test('additional refunds use remaining charge and retained payout as basis', () => {
  assert.deepEqual(allocateRetainedCancellationLoss({...base,cumulativeCashRefundSatang:7500}),
    {refundDebitSatang:2000,disputeDebitSatang:0,totalDebitSatang:2000});
});
test('combined extra refund and dispute loss never exceed retained cash entitlement', () => {
  const result = allocateRetainedCancellationLoss({...base,cumulativeCashRefundSatang:7500,principalDisputeLossSatang:10000});
  assert.deepEqual(result,{refundDebitSatang:2000,disputeDebitSatang:2000,totalDebitSatang:4000});
});
test('full additional refund and invalid cumulative values are handled explicitly', () => {
  assert.equal(allocateRetainedCancellationLoss({...base,cumulativeCashRefundSatang:10000}).totalDebitSatang,4000);
  assert.throws(() => allocateRetainedCancellationLoss({...base,cumulativeCashRefundSatang:4999}));
  assert.throws(() => allocateRetainedCancellationLoss({...base,principalDisputeLossSatang:NaN}));
});
