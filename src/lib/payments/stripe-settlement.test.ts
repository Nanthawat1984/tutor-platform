import test from 'node:test';
import assert from 'node:assert/strict';
import { stripeReversalRequest, stripeTransferRequest, type StripeTransferAllocation } from './stripe-settlement';

const allocation: StripeTransferAllocation = { id: 'alloc1', payoutId: 'payout1', paymentId: 'payment1',
  accountId: 'acct_teacher', chargeId: 'ch_source', amountSatang: 8000, livemode: false };

test('a transfer is charge-backed, scoped to TutorFinder and stable across retries', () => {
  const first = stripeTransferRequest(allocation);
  assert.equal(first.params.source_transaction, 'ch_source');
  assert.equal(first.params.amount, 8000);
  assert.equal(first.params.currency, 'thb');
  assert.equal(first.params.metadata?.application, 'tutorfinder');
  assert.deepEqual(first, stripeTransferRequest({ ...allocation }));
});

test('reversals use an explicit partial amount and independent persistent recovery identity', () => {
  const input = { recoveryId: 'recovery1', transferId: 'tr_original', paymentId: 'payment1', amountSatang: 4000 };
  assert.deepEqual(stripeReversalRequest(input), stripeReversalRequest({ ...input }));
  assert.equal(stripeReversalRequest(input).params.amount, 4000);
  assert.notEqual(stripeReversalRequest(input).options.idempotencyKey,
    stripeReversalRequest({ ...input, recoveryId: 'recovery2' }).options.idempotencyKey);
});

test('invalid amounts and unbacked transfers are rejected before API access', () => {
  for (const amountSatang of [0, -1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => stripeTransferRequest({ ...allocation, amountSatang }));
    assert.throws(() => stripeReversalRequest({ recoveryId: 'r1', transferId: 'tr_original', paymentId: 'p1', amountSatang }));
  }
  assert.throws(() => stripeTransferRequest({ ...allocation, chargeId: '' }));
  assert.throws(() => stripeTransferRequest({ ...allocation, accountId: 'wrong' }));
});
