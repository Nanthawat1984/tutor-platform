import test from 'node:test';
import assert from 'node:assert/strict';
import { planStripePayout } from './d1-stripe-payout-queue';

test('allocates exact payout across sources without exceeding any source', () => {
  const sources = [{ paymentId: 'p1', chargeId: 'ch_one', availableSatang: 6000 },
    { paymentId: 'p2', chargeId: 'ch_two', availableSatang: 7000 }];
  const plan = planStripePayout(10000, sources);
  assert.deepEqual(plan.map(x => x.amountSatang), [6000, 4000]);
  assert.equal(plan.reduce((sum, x) => sum + x.amountSatang, 0), 10000);
  assert.deepEqual(sources.map(x => x.availableSatang), [6000, 7000]);
});
test('insufficient Stripe funding cannot be filled using unrelated wallet credits', () => {
  assert.throws(() => planStripePayout(10000, [{ paymentId: 'p1', chargeId: 'ch_one', availableSatang: 9999 }]),
    /insufficient_stripe_funded_balance/);
});
test('invalid request or duplicate/invalid source fails before queueing', () => {
  for (const amount of [0, -1, NaN, Infinity, 0.5]) assert.throws(() => planStripePayout(amount, []));
  const duplicate = { paymentId: 'p1', chargeId: 'ch_one', availableSatang: 1 };
  assert.throws(() => planStripePayout(3, [duplicate, duplicate]), /invalid_payout_source/);
  assert.throws(() => planStripePayout(3, [{ ...duplicate, availableSatang: NaN }]), /invalid_payout_source/);
});
