import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateStripeRefund } from './stripe-refund-allocation';

const base = { chargedSatang: 10000, teacherCashShareSatang: 8000,
  recordedRefundSatang: 0, recordedTeacherDebitSatang: 0 };

test('partial and full cash refunds debit only the cash-funded teacher share', () => {
  const half = allocateStripeRefund({ ...base, refundedSatang: 5000 });
  assert.equal(half.newTeacherDebitSatang, 4000);
  assert.equal(half.fullyRefunded, false);
  const full = allocateStripeRefund({ ...base, refundedSatang: 10000,
    recordedRefundSatang: 5000, recordedTeacherDebitSatang: 4000 });
  assert.equal(full.newTeacherDebitSatang, 4000);
  assert.equal(full.fullyRefunded, true);
  // Wallet-funded teacher earnings are never supplied as teacherCashShareSatang.
  assert.equal(full.targetTeacherDebitSatang, 8000);
});

test('duplicate and older snapshots do not debit twice or restore refunded earnings', () => {
  for (const refundedSatang of [0, 2000, 5000]) {
    const result = allocateStripeRefund({ ...base, refundedSatang,
      recordedRefundSatang: 5000, recordedTeacherDebitSatang: 4000 });
    assert.equal(result.newRefundSatang, 0);
    assert.equal(result.newTeacherDebitSatang, 0);
  }
});

test('many partial refunds conserve the full teacher cash share including rounding', () => {
  let recordedRefundSatang = 0;
  let recordedTeacherDebitSatang = 0;
  for (let refundedSatang = 1; refundedSatang <= 101; refundedSatang++) {
    const result = allocateStripeRefund({ chargedSatang: 101, teacherCashShareSatang: 81,
      refundedSatang, recordedRefundSatang, recordedTeacherDebitSatang });
    assert.ok(result.newTeacherDebitSatang >= 0);
    recordedRefundSatang = result.totalRefundedSatang;
    recordedTeacherDebitSatang += result.newTeacherDebitSatang;
  }
  assert.equal(recordedTeacherDebitSatang, 81);
});

test('large safe integer amounts retain exact cumulative totals', () => {
  const maximum = Number.MAX_SAFE_INTEGER;
  const result = allocateStripeRefund({ chargedSatang: maximum, teacherCashShareSatang: maximum - 2,
    refundedSatang: maximum, recordedRefundSatang: 0, recordedTeacherDebitSatang: 0 });
  assert.equal(result.targetTeacherDebitSatang, maximum - 2);
});

test('invalid numbers, over-refunds and inconsistent ledger state fail explicitly', () => {
  for (const refundedSatang of [NaN, Infinity, -1, 0.1, 10001, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => allocateStripeRefund({ ...base, refundedSatang }));
  }
  assert.throws(() => allocateStripeRefund({ ...base, chargedSatang: 0, refundedSatang: 0 }));
  assert.throws(() => allocateStripeRefund({ ...base, teacherCashShareSatang: 10001, refundedSatang: 0 }));
  assert.throws(() => allocateStripeRefund({ ...base, refundedSatang: 100,
    recordedTeacherDebitSatang: 500 }), /inconsistent/);
});
