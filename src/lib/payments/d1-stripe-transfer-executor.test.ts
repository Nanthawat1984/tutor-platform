import test from 'node:test';
import assert from 'node:assert/strict';
import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { executeD1StripeTransfer, type SettlementGateway } from './d1-stripe-transfer-executor';

function fixture(options: { age?: number; eligible?: number; timeout?: boolean; wrongAmount?: boolean; mode?: SettlementGateway['mode'] } = {}) {
  let transferId: string | null = null;
  let calls = 0;
  const keys: string[] = [];
  const db: D1BookingDatabase = {
    prepare(sql) { return { bind(...args) { return {
      async first() {
        if (sql.includes('FROM stripe_transfer_allocations a')) return {
          id: 'allocation', payoutId: 'payout', paymentId: 'payment', accountId: 'acct_teacher',
          chargeId: 'ch_source', amountSatang: 8000, livemode: 0,
          status: transferId ? 'sent' : 'queued', transferId, firstAttemptAt: null, eligible: options.eligible ?? 1,
        };
        if (sql.includes('RETURNING first_attempt_at')) return { startedAt: 100, now: 100 + (options.age || 0) };
        return { transferId };
      },
      async run() { transferId = String(args[0]); return { success: true, meta: { changes: 1 } }; },
    }; } }; }, async batch() { throw new Error('Unexpected batch'); },
  };
  const provider: SettlementGateway = {
    mode: options.mode || 'test', async accountReady() { return true; },
    async createTransfer(request) {
      calls++;
      keys.push(request.options.idempotencyKey);
      if (options.timeout && calls === 1) throw new Error('timeout');
      return { id: 'tr_result', amount: options.wrongAmount ? 1 : 8000, currency: 'thb', livemode: false,
        metadata: { application: 'tutorfinder', allocation_id: 'allocation' },
        destination: 'acct_teacher', source_transaction: 'ch_source' };
    },
  };
  return { db, provider, keys, calls: () => calls };
}

test('persists a checked Stripe receipt and subsequent execution does not send again', async () => {
  const f = fixture();
  assert.equal((await executeD1StripeTransfer(f.db, 'allocation', f.provider)).duplicate, false);
  assert.equal((await executeD1StripeTransfer(f.db, 'allocation', f.provider)).duplicate, true);
  assert.equal(f.calls(), 1);
});

test('indeterminate timeout retries with the same persistent idempotency identity', async () => {
  const f = fixture({ timeout: true });
  await assert.rejects(executeD1StripeTransfer(f.db, 'allocation', f.provider), /timeout/);
  await executeD1StripeTransfer(f.db, 'allocation', f.provider);
  assert.equal(f.keys[0], f.keys[1]);
});

for (const [name, options] of Object.entries({ held: { eligible: 0 }, stale: { age: 23 * 3600 },
  locked: { mode: 'disabled' as const }, liveMismatch: { mode: 'live' as const } })) {
  test(`does not call transfer API when ${name}`, async () => {
    const f = fixture(options);
    await assert.rejects(executeD1StripeTransfer(f.db, 'allocation', f.provider));
    assert.equal(f.calls(), 0);
  });
}

test('invalid Stripe response is not recorded as a sent transfer', async () => {
  const f = fixture({ wrongAmount: true });
  await assert.rejects(executeD1StripeTransfer(f.db, 'allocation', f.provider), /response_mismatch/);
  await assert.rejects(executeD1StripeTransfer(f.db, 'allocation', f.provider), /response_mismatch/);
  assert.equal(f.calls(), 2);
});
