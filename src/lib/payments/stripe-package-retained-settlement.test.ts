import test from 'node:test';
import assert from 'node:assert/strict';
import {planRetainedPackageSettlement} from './stripe-package-retained-settlement';

const base={cashTeacherNetSatang:8640,totalTeacherNetSatang:14400,releasedGrossSatang:0,
  cashPendingDebitSatang:4320,walletPendingDebitSatang:2880};
test('retained package snapshot keeps cash and wallet sources and neutralizes pending refund once',()=>{
  const plan=planRetainedPackageSettlement(base);
  assert.equal(plan.originalNetSatang,14400);
  assert.equal(plan.retainedGrossSatang,7200);
  assert.equal(plan.refundPendingNeutralizationSatang,7200);
  assert.equal(plan.payoutAmountSatang,7200);
  assert.equal(plan.cashPayoutCapSatang,4320);
  assert.equal(plan.walletPayoutSatang,2880);
});
test('only still-pending earnings enter a new retained settlement',()=>{
  const plan=planRetainedPackageSettlement({...base,releasedGrossSatang:7200,
    cashPendingDebitSatang:2160,walletPendingDebitSatang:1440});
  assert.equal(plan.originalNetSatang,7200);
  assert.equal(plan.retainedGrossSatang,3600);
  assert.equal(plan.cashPayoutCapSatang,2160);
});
test('retained package uses existing withholding calculation on retained basis',()=>{
  const plan=planRetainedPackageSettlement({cashTeacherNetSatang:180000,totalTeacherNetSatang:300000,
    releasedGrossSatang:0,cashPendingDebitSatang:45000,walletPendingDebitSatang:30000});
  assert.equal(plan.retainedGrossSatang,225000);
  assert.equal(plan.taxWithheldSatang,6750);
  assert.equal(plan.payoutAmountSatang,218250);
  assert.equal(plan.cashPayoutCapSatang,130950);
});
test('invalid pending debts, non-integer values and release overflow fail before snapshot',()=>{
  for(const override of [{cashPendingDebitSatang:8641},{walletPendingDebitSatang:5761},
    {releasedGrossSatang:14401},{totalTeacherNetSatang:0},{cashTeacherNetSatang:NaN},
    {cashPendingDebitSatang:0.5},{walletPendingDebitSatang:-1}]) {
    assert.throws(()=>planRetainedPackageSettlement({...base,...override}));
  }
});
