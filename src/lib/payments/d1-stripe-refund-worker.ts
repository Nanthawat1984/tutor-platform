import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { executeD1StripeRefund, getStripeRefundMode } from './d1-stripe-refund-executor';

export async function dispatchD1StripeRefunds(db: D1BookingDatabase, enabled: string | undefined,
  dependencies = { mode: getStripeRefundMode, execute: executeD1StripeRefund }) {
  const counts = { succeeded: 0, submitted: 0, retrying: 0 };
  if (enabled !== 'true') return counts;
  const mode = dependencies.mode();
  if (mode === 'disabled') return counts;
  const rows = await db.prepare(`SELECT json_group_array(json_object('id',id,'kind',kind)) AS payload FROM (
    SELECT r.id AS id,'booking' AS kind,r.next_attempt_at AS dueAt,r.created_at AS queuedAt FROM stripe_refund_requests r JOIN payments p ON p.id=r.payment_id
    WHERE r.status IN ('queued','submitted') AND r.next_attempt_at<=unixepoch() AND p.stripe_livemode=?
      AND (r.refund_id IS NOT NULL OR r.first_attempt_at IS NULL OR r.first_attempt_at>unixepoch()-82800)
    UNION ALL
    SELECT r.id,'package' AS kind,r.next_attempt_at,r.created_at FROM stripe_package_refund_requests r
      JOIN package_payment_records p ON p.id=r.payment_id
    WHERE r.status IN ('queued','submitted') AND r.next_attempt_at<=unixepoch() AND p.stripe_livemode=?
      AND (r.refund_id IS NOT NULL OR r.first_attempt_at IS NULL OR r.first_attempt_at>unixepoch()-82800)
    ORDER BY dueAt,queuedAt,id LIMIT 10)`)
    .bind(mode === 'live' ? 1 : 0,mode === 'live' ? 1 : 0).first() as { payload?: string } | null;
  for (const {id,kind} of JSON.parse(rows?.payload || '[]') as Array<{id:string;kind:'booking'|'package'}>) {
    const table = kind === 'package' ? 'stripe_package_refund_requests' : 'stripe_refund_requests';
    try {
      const result = await dependencies.execute(db, id, undefined, kind);
      if (result.status === 'succeeded') counts.succeeded++;
      else counts.submitted++;
      // Pending refunds need polling; never create another refund for that request.
      await db.prepare(`UPDATE ${table} SET next_attempt_at=unixepoch()+300
        WHERE id=? AND status='submitted'`).bind(id).run();
    } catch {
      await db.prepare(`UPDATE ${table} SET attempts=attempts+1,
        next_attempt_at=unixepoch()+min(3600,60*(1<<min(attempts,6))),updated_at=unixepoch()
        WHERE id=? AND status IN ('queued','submitted')`).bind(id).run();
      counts.retrying++;
    }
  }
  return counts;
}
