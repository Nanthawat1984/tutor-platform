import test from 'node:test';
import assert from 'node:assert/strict';
import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { executeD1StripeReversal, type ReversalGateway } from './d1-stripe-reversal-executor';

function fixture(options: { timeout?: boolean; age?: number; badResponse?: boolean; sent?: boolean; mode?: ReversalGateway['mode'] } = {}) {
  let reversalId: string | null = null;
  let calls = 0;
  const keys: string[] = [];
  const db: D1BookingDatabase = {
    prepare(sql) { return { bind(...args) { return {
      async first() {
        if (sql.includes('FROM stripe_transfer_recoveries r')) return { id: 'recovery', amountSatang: 4000,
          status: reversalId ? 'recovered' : 'queued', reversalId, transferId: 'tr_original',
          paymentId: 'payment', livemode: 0, transferredSatang: 8000,
          transferStatus: options.sent === false ? 'queued' : 'sent' };
        if (sql.includes('RETURNING first_attempt_at')) return { startedAt: 100, now: 100 + (options.age || 0) };
        return { reversalId };
      },
      async run() { reversalId = String(args[0]); return { success: true, meta: { changes: 1 } }; },
    }; } }; }, async batch() { throw new Error('Unexpected wallet write'); },
  };
  const provider: ReversalGateway = { mode: options.mode || 'test', async reverse(request) {
    calls++;
    keys.push(request.options.idempotencyKey);
    if (options.timeout && calls === 1) throw new Error('timeout');
    return { id: 'trr_result', amount: options.badResponse ? 8000 : 4000, currency: 'thb', transfer: 'tr_original',
      metadata: { application: 'tutorfinder', recovery_id: 'recovery' } };
  } };
  return { db, provider, keys, calls: () => calls };
}

test('records reversal receipt and duplicates do not call Stripe again or credit teacher', async () => {
  const f = fixture();
  assert.equal((await executeD1StripeReversal(f.db, 'recovery', f.provider)).duplicate, false);
  assert.equal((await executeD1StripeReversal(f.db, 'recovery', f.provider)).duplicate, true);
  assert.equal(f.calls(), 1);
});
test('timeout retries immutable recovery identity', async () => {
  const f = fixture({ timeout: true });
  await assert.rejects(executeD1StripeReversal(f.db, 'recovery', f.provider), /timeout/);
  await executeD1StripeReversal(f.db, 'recovery', f.provider);
  assert.equal(f.keys[0], f.keys[1]);
});
for (const [name, options] of Object.entries({ unsent: { sent: false }, stale: { age: 23 * 3600 },
  disabled: { mode: 'disabled' as const }, liveMismatch: { mode: 'live' as const } })) {
  test(`blocks external reversal when ${name}`, async () => {
    const f = fixture(options);
    await assert.rejects(executeD1StripeReversal(f.db, 'recovery', f.provider));
    assert.equal(f.calls(), 0);
  });
}
test('mismatched response is never recorded as recovered', async () => {
  const f = fixture({ badResponse: true });
  await assert.rejects(executeD1StripeReversal(f.db, 'recovery', f.provider), /response_mismatch/);
  await assert.rejects(executeD1StripeReversal(f.db, 'recovery', f.provider), /response_mismatch/);
  assert.equal(f.calls(), 2);
});
