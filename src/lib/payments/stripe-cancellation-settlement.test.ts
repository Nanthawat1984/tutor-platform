import test from 'node:test';
import assert from 'node:assert/strict';
import { planRetainedCancellationSettlement } from './stripe-cancellation-settlement';

test('partial cancellation retains only unrefunded teacher earnings and separates funding', () => {
  const result = planRetainedCancellationSettlement({ cashTeacherNetSatang:4800,walletTeacherNetSatang:3200,
    cashTeacherRefundDebitSatang:2400,walletTeacherRefundDebitSatang:1600 });
  assert.equal(result.retainedGrossSatang,4000);
  assert.equal(result.refundPendingNeutralizationSatang,4000);
  assert.equal(result.cashPayoutCapSatang,2400);
  assert.equal(result.walletPayoutSatang,1600);
});
test('uses existing withholding policy on retained earnings at threshold and conserves satang', () => {
  const result = planRetainedCancellationSettlement({ cashTeacherNetSatang:120000,walletTeacherNetSatang:80000,
    cashTeacherRefundDebitSatang:60000,walletTeacherRefundDebitSatang:40000 });
  assert.equal(result.retainedGrossSatang,100000);
  assert.equal(result.taxWithheldSatang,3000);
  assert.equal(result.payoutAmountSatang,97000);
  assert.equal(result.cashPayoutCapSatang+result.walletPayoutSatang,result.payoutAmountSatang);
});
test('full refund creates no retained entitlement', () => {
  const result = planRetainedCancellationSettlement({ cashTeacherNetSatang:8000,walletTeacherNetSatang:0,
    cashTeacherRefundDebitSatang:8000,walletTeacherRefundDebitSatang:0 });
  assert.equal(result.payoutAmountSatang,0);
  assert.equal(result.cashPayoutCapSatang,0);
});
test('invalid or over-debited source balances cannot produce a payout', () => {
  assert.throws(() => planRetainedCancellationSettlement({ cashTeacherNetSatang:1,walletTeacherNetSatang:0,
    cashTeacherRefundDebitSatang:2,walletTeacherRefundDebitSatang:0 }));
  assert.throws(() => planRetainedCancellationSettlement({ cashTeacherNetSatang:NaN,walletTeacherNetSatang:0,
    cashTeacherRefundDebitSatang:0,walletTeacherRefundDebitSatang:0 }));
});
