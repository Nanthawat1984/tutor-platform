import test from 'node:test';
import assert from 'node:assert/strict';
import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { dispatchD1StripeRefunds } from './d1-stripe-refund-worker';

function fixture() {
  const writes: Array<{ sql: string; id: unknown }> = [];
  let reads = 0;
  const db: D1BookingDatabase = {
    prepare(sql) { return { bind(...args) { return {
      async first() { reads++; return { payload: '[{"id":"pending","kind":"package"},{"id":"failure","kind":"booking"},{"id":"done","kind":"booking"}]' }; },
      async run() { writes.push({ sql, id: args[0] }); return { success: true, meta: { changes: 1 } }; },
    }; } }; }, async batch() { throw new Error('Unexpected batch'); },
  };
  return { db, writes, reads: () => reads };
}
test('refund worker disabled by default performs no work', async () => {
  const f = fixture();
  assert.deepEqual(await dispatchD1StripeRefunds(f.db, undefined), { succeeded: 0, submitted: 0, retrying: 0 });
  assert.equal(f.reads(), 0);
});
test('pending refunds poll later and failed requests do not block completed ones', async () => {
  const f = fixture();
  const result = await dispatchD1StripeRefunds(f.db, 'true', { mode: () => 'test', execute: async (_db, id) => {
    if (id === 'failure') throw new Error('timeout');
    return { status: id === 'done' ? 'succeeded' : 'submitted' };
  } });
  assert.deepEqual(result, { succeeded: 1, submitted: 1, retrying: 1 });
  assert.ok(f.writes.some(w => w.id === 'pending' && w.sql.includes('unixepoch()+300')));
  assert.ok(f.writes.some(w => w.id === 'failure' && w.sql.includes('attempts=attempts+1')));
});
