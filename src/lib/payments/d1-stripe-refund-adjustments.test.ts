import test from 'node:test';
import assert from 'node:assert/strict';
import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { reconcileD1StripeRefund } from './d1-stripe-refund-adjustments';

function fixture(releasedSatang: number | null, funded = 1) {
  const writes: Array<Array<string | number | null>> = [];
  const db: D1BookingDatabase = {
    prepare(sql) { return { bind(...args) { return {
      async first() {
        if (sql.includes('FROM stripe_cancellation_settlements')) return null;
        if (sql.includes('SELECT p.teacher_id')) return { teacherId: 'teacher', chargedSatang: 10000,
          cashNet: 8000, walletNet: 8000, refundedSatang: 5000, releasedSatang, funded };
        return { refundedSatang: 5000 };
      },
      async run() { writes.push(args); return { success: true, meta: { changes: 1 } }; },
    }; } }; },
    async batch() { throw new Error('Unexpected batch'); },
  };
  return { db, writes };
}

test('deducts only cash share from pending earnings and leaves wallet share untouched', async () => {
  const { db, writes } = fixture(null);
  await reconcileD1StripeRefund(db, 'payment');
  assert.deepEqual(writes[0], ['pending', 5000, 4000, 'payment', 5000]);
  assert.equal(writes.length, 1); // No automatic hold release or transfer.
});

test('apportions actual post-withholding earnings before refunding released cash share', async () => {
  const { db, writes } = fixture(15520);
  await reconcileD1StripeRefund(db, 'payment');
  assert.deepEqual(writes[0], ['available', 5000, 3880, 'payment', 5000]);
});

test('refund before payment fulfillment retries without posting teacher deductions', async () => {
  const { db, writes } = fixture(null, 0);
  await assert.rejects(reconcileD1StripeRefund(db, 'payment'), /funding_pending/);
  assert.equal(writes.length, 0);
});
