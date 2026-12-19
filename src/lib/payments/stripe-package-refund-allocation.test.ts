import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateStripePackageRefund,allocatePackageWalletRefund } from './stripe-package-refund-allocation';

const base = { chargedSatang: 10000, refundedSatang: 5000, cashTeacherNetSatang: 8000,
  totalTeacherNetSatang: 16000, releasedGrossSatang: 0, releasedPayoutSatang: 0 };
test('unreleased package refund only reduces pending cash earnings', () => {
  assert.deepEqual(allocateStripePackageRefund(base), { refundedSatang: 5000, pendingDebitSatang: 4000, availableDebitSatang: 0 });
});
test('remaining unreleased cash earnings absorb loss before released payout', () => {
  const result = allocateStripePackageRefund({ ...base, releasedGrossSatang: 8000, releasedPayoutSatang: 7760 });
  assert.equal(result.pendingDebitSatang, 4000);
  assert.equal(result.availableDebitSatang, 0);
});
test('full refund deducts cash earnings across pending and post-tax released balances only', () => {
  const result = allocateStripePackageRefund({ ...base, refundedSatang: 10000,
    releasedGrossSatang: 8000, releasedPayoutSatang: 7760 });
  assert.equal(result.pendingDebitSatang, 4000);
  assert.equal(result.availableDebitSatang, 3880);
});
test('fully delivered package only reduces the cash portion of actual released earnings', () => {
  const result = allocateStripePackageRefund({ ...base, refundedSatang: 10000,
    releasedGrossSatang: 16000, releasedPayoutSatang: 15520 });
  assert.equal(result.pendingDebitSatang, 0);
  assert.equal(result.availableDebitSatang, 7760);
});
test('invalid package/refund basis fails explicitly', () => {
  assert.throws(() => allocateStripePackageRefund({ ...base, releasedGrossSatang: 16001 }));
  assert.throws(() => allocateStripePackageRefund({ ...base, refundedSatang: 10001 }));
  assert.throws(() => allocateStripePackageRefund({ ...base, totalTeacherNetSatang: 0 }));
  assert.throws(() => allocateStripePackageRefund({ ...base, releasedPayoutSatang: NaN }));
});

test('cash and wallet full refunds conserve pending and actual released payout including rounding',()=>{
  for(let total=1;total<50;total++) for(let released=0;released<=total;released++) {
    const cashNet=Math.floor(total*0.6);
    const walletNet=total-cashNet;
    const payout=Math.floor(released*0.97);
    const common={totalTeacherNetSatang:total,cashTeacherNetSatang:cashNet,releasedGrossSatang:released,releasedPayoutSatang:payout};
    const cash=allocateStripePackageRefund({...common,chargedSatang:cashNet+1,refundedSatang:cashNet+1});
    const wallet=allocatePackageWalletRefund({...common,chargedSatang:walletNet+1,refundedSatang:walletNet+1});
    assert.equal(cash.pendingDebitSatang+wallet.pendingDebitSatang,total-released);
    assert.equal(cash.availableDebitSatang+wallet.availableDebitSatang,payout);
  }
});
