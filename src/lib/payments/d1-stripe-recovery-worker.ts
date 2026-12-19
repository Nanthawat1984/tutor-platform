import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { getStripeConnectMode } from './connect';
import { executeD1StripeReversal } from './d1-stripe-reversal-executor';

export async function dispatchD1StripeRecoveries(db: D1BookingDatabase, enabled: string | undefined,
  dependencies = { mode: getStripeConnectMode, execute: (db: D1BookingDatabase, id: string, kind: 'booking' | 'package') => executeD1StripeReversal(db, id, undefined, kind) }) {
  if (enabled !== 'true') return { completed: 0, pending: 0 };
  const mode = dependencies.mode();
  if (mode !== 'test' && mode !== 'live') return { completed: 0, pending: 0 };
  const row = await db.prepare(`SELECT json_group_array(json_object('id',id,'kind',kind)) AS payload FROM (
    SELECT id,kind FROM stripe_all_recovery_jobs
    WHERE status='queued' AND next_attempt_at<=unixepoch() AND livemode=?
      AND (first_attempt_at IS NULL OR first_attempt_at>unixepoch()-82800)
    ORDER BY next_attempt_at,created_at,id LIMIT 10)`)
    .bind(mode === 'live' ? 1 : 0).first() as { payload?: string } | null;
  const jobs = JSON.parse(row?.payload || '[]') as Array<{ id: string; kind: 'booking' | 'package' }>;
  let completed = 0;
  let pending = 0;
  for (const job of jobs) {
    try {
      await dependencies.execute(db, job.id, job.kind);
      completed++;
    } catch {
      // Exponential backoff, capped at one hour. Provider errors can contain PII.
      const table = job.kind === 'package' ? 'stripe_package_transfer_recoveries' : 'stripe_transfer_recoveries';
      await db.prepare(`UPDATE ${table} SET attempts=attempts+1,
        next_attempt_at=unixepoch()+min(3600,60*(1<<min(attempts,6))),updated_at=unixepoch()
        WHERE id=? AND status='queued'`).bind(job.id).run();
      pending++;
    }
  }
  return { completed, pending };
}
