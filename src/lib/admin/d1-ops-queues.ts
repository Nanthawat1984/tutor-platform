import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import type { OpsQueueCounts } from '@/lib/admin/ops-queues';

async function count(db: D1SessionDatabase, sql: string) {
  const row = await db.prepare(sql).bind().first() as { count?: number } | null;
  const value = Number(row?.count);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export async function countD1OpsQueues(db: D1SessionDatabase): Promise<OpsQueueCounts> {
  const [paymentsAwaitingReview, paymentsPaid, payoutsRequested, payoutsProcessing, stripeEventsProcessing, lineOutboxFailed] = await Promise.all([
    count(db, `SELECT count(*) AS count FROM payments WHERE status = 'awaiting_review'`),
    count(db, `SELECT count(*) AS count FROM payments WHERE status = 'paid'`),
    count(db, `SELECT count(*) AS count FROM payouts WHERE status = 'requested'`),
    count(db, `SELECT count(*) AS count FROM payouts WHERE status = 'processing'`),
    count(db, `SELECT count(*) AS count FROM stripe_events WHERE status = 'processing'`),
    count(db, `SELECT count(*) AS count FROM line_outbox WHERE status = 'failed'`),
  ]);

  return { paymentsAwaitingReview, paymentsPaid, payoutsRequested, payoutsProcessing, stripeEventsProcessing, lineOutboxFailed };
}
