import test from 'node:test';
import assert from 'node:assert/strict';
import { splitOriginalSourceRefund } from './d1-stripe-refund-request';

test('full refund restores exactly the original Stripe and wallet contributions', () => {
  assert.deepEqual(splitOriginalSourceRefund(6000, 4000, 10000), { cashAmountSatang: 6000, walletAmountSatang: 4000 });
});
test('partial refund is allocated proportionally in integer satang', () => {
  assert.deepEqual(splitOriginalSourceRefund(6000, 4000, 5000), { cashAmountSatang: 3000, walletAmountSatang: 2000 });
  const rounded = splitOriginalSourceRefund(101, 99, 101);
  assert.equal(rounded.cashAmountSatang + rounded.walletAmountSatang, 101);
});
test('invalid and excessive refunds are rejected', () => {
  for (const amount of [0, -1, 0.5, NaN, Infinity, 10001]) assert.throws(() => splitOriginalSourceRefund(6000, 4000, amount));
  assert.throws(() => splitOriginalSourceRefund(0, 100, 100));
  assert.throws(() => splitOriginalSourceRefund(Number.MAX_SAFE_INTEGER, 1, 1));
});
