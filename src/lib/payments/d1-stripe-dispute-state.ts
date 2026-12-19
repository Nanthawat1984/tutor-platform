import type { D1BookingDatabase } from '../bookings/d1-booking-payment';

const statuses = new Set(['warning_needs_response', 'warning_under_review', 'warning_closed',
  'needs_response', 'under_review', 'appeal_needs_response', 'appeal_under_review', 'won', 'lost', 'prevented']);
export function validateDisputeSnapshot(input: { status: unknown; eventCreated: unknown; amountSatang: unknown }) {
  if (typeof input.status !== 'string' || !statuses.has(input.status)
    || !Number.isSafeInteger(input.eventCreated) || Number(input.eventCreated) <= 0
    || !Number.isSafeInteger(input.amountSatang) || Number(input.amountSatang) <= 0) throw new Error('invalid_dispute_snapshot');
}

export async function recordD1StripeDispute(db: D1BookingDatabase, input: {
  disputeId: string; paymentId: string; status: string; amountSatang: number;
  eventCreated: number; eventId: string; fundsReinstated: boolean; kind?: 'booking' | 'package';
}) {
  const states = input.kind === 'package' ? 'stripe_package_dispute_states' : 'stripe_dispute_states';
  const holds = input.kind === 'package' ? 'stripe_package_financial_holds' : 'stripe_financial_holds';
  validateDisputeSnapshot(input);
  if (!/^du_[A-Za-z0-9]+$/.test(input.disputeId)) throw new Error('invalid_dispute_id');
  await db.batch([
    db.prepare(`INSERT INTO ${states}
      (id,payment_id,status,amount_satang,event_created,event_id,funds_reinstated) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        status=CASE WHEN excluded.event_created>${states}.event_created THEN excluded.status
          WHEN excluded.event_created=${states}.event_created AND (excluded.status='lost'
            OR (${states}.status NOT IN ('won','lost','prevented') AND excluded.status IN ('won','prevented')))
            THEN excluded.status ELSE ${states}.status END,
        amount_satang=CASE WHEN excluded.event_created>=${states}.event_created
          THEN excluded.amount_satang ELSE ${states}.amount_satang END,
        event_created=max(${states}.event_created,excluded.event_created),
        event_id=CASE WHEN excluded.event_created>=${states}.event_created
          THEN excluded.event_id ELSE ${states}.event_id END,
        funds_reinstated=CASE WHEN excluded.event_created>${states}.event_created
          AND excluded.status NOT IN ('won','prevented','warning_closed') THEN excluded.funds_reinstated
          WHEN excluded.event_created>=${states}.event_created OR
            (${states}.status='won' AND excluded.status='won')
          THEN max(${states}.funds_reinstated,excluded.funds_reinstated)
          ELSE ${states}.funds_reinstated END,updated_at=unixepoch()
      WHERE ${states}.payment_id=excluded.payment_id`)
      .bind(input.disputeId, input.paymentId, input.status, input.amountSatang, input.eventCreated,
        input.eventId, input.fundsReinstated ? 1 : 0),
    // Winning alone does not prove the disputed funds have been returned.
    // Refund holds are independent and are never cleared by a dispute event.
    db.prepare(`UPDATE ${holds} SET resolved_at=CASE WHEN
      NOT EXISTS(SELECT 1 FROM ${states} d WHERE d.payment_id=? AND
        NOT(d.status IN ('prevented','warning_closed') OR (d.status='won' AND d.funds_reinstated=1)))
      THEN unixepoch() ELSE NULL END WHERE payment_id=? AND kind='dispute'`)
      .bind(input.paymentId, input.paymentId),
  ]);
}
