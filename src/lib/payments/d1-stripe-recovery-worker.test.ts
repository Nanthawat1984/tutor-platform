import test from 'node:test';
import assert from 'node:assert/strict';
import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { dispatchD1StripeRecoveries } from './d1-stripe-recovery-worker';

function fixture() {
  const reads: string[] = [];
  const backoffs: Array<string | number | null> = [];
  const db: D1BookingDatabase = {
    prepare(sql) { return { bind(...args) { return {
      async first() { reads.push(sql); return { payload: JSON.stringify([{id:'retry',kind:'booking'},{id:'succeed',kind:'package'}]) }; },
      async run() { backoffs.push(args[0]); return { success: true, meta: { changes: 1 } }; },
    }; } }; }, async batch() { throw new Error('Unexpected batch'); },
  };
  return { db, reads, backoffs };
}

test('disabled recovery worker performs no database or external work', async () => {
  const f = fixture();
  assert.deepEqual(await dispatchD1StripeRecoveries(f.db, undefined), { completed: 0, pending: 0 });
  assert.equal(f.reads.length, 0);
});

test('locked Connect mode performs no recovery even with the worker flag enabled', async () => {
  const f = fixture();
  let calls = 0;
  await dispatchD1StripeRecoveries(f.db, 'true', { mode: () => 'locked',
    execute: async () => { calls++; return { reversalId: 'trr_test', duplicate: false }; } });
  assert.equal(calls, 0);
  assert.equal(f.reads.length, 0);
});

test('one failed recovery is backed off without blocking another job', async () => {
  const f = fixture();
  const result = await dispatchD1StripeRecoveries(f.db, 'true', { mode: () => 'test',
    execute: async (_db, id) => {
      if (id === 'retry') throw new Error('simulated provider failure');
      return { reversalId: 'trr_test', duplicate: false };
    } });
  assert.deepEqual(result, { completed: 1, pending: 1 });
  assert.deepEqual(f.backoffs, ['retry']);
  assert.match(f.reads[0], /LIMIT 10/);
  assert.match(f.reads[0], /first_attempt_at>unixepoch\(\)-82800/);
});
