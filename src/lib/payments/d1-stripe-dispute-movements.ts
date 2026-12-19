import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { parseStripeDisputeMovements, summarizeStripeDisputeLoss } from './stripe-dispute-loss';

export async function recordD1StripeDisputeMovements(db: D1BookingDatabase, input: {
  disputeId: string; paymentId: string; kind: 'booking' | 'package'; eventId: string; movements: unknown;
}) {
  if (!/^du_[A-Za-z0-9]+$/.test(input.disputeId)) throw new Error('invalid_dispute_id');
  const rows = parseStripeDisputeMovements(input.movements);
  const owner = input.kind === 'package' ? 'package_payment_id' : 'booking_payment_id';
  if (rows.length) await db.batch(rows.map(row => db.prepare(`INSERT INTO stripe_dispute_balance_movements
    (transaction_id,dispute_id,${owner},amount_satang,fee_satang,net_satang,event_id) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(transaction_id) DO NOTHING`)
    .bind(row.id,input.disputeId,input.paymentId,row.amount,row.fee,row.net,input.eventId)));
  // A reused provider transaction ID must never silently change ownership/amount.
  for (const row of rows) {
    const saved = await db.prepare(`SELECT transaction_id FROM stripe_dispute_balance_movements WHERE transaction_id=?
      AND dispute_id=? AND ${owner}=? AND amount_satang=? AND fee_satang=? AND net_satang=?`)
      .bind(row.id,input.disputeId,input.paymentId,row.amount,row.fee,row.net).first();
    if (!saved) throw new Error('dispute_balance_ownership_mismatch');
  }
  const recorded = await db.prepare(`SELECT json_group_array(json_object('id',transaction_id,'currency','thb',
    'amount',amount_satang,'fee',fee_satang,'net',net_satang)) AS payload
    FROM stripe_dispute_balance_movements WHERE ${owner}=?`).bind(input.paymentId).first() as { payload?: string } | null;
  return summarizeStripeDisputeLoss(JSON.parse(recorded?.payload || '[]'));
}
