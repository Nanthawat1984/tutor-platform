import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { splitOriginalSourceRefund } from './d1-stripe-refund-request';

export async function queueD1StripeDisputeRefund(db: D1BookingDatabase, input: {
  bookingId: string; adminId: string; outcome: 'refund_full' | 'refund_half'; note?: string;
}) {
  const row = await db.prepare(`SELECT p.id,p.amount_satang AS cashSatang,p.wallet_applied_satang AS walletSatang
    FROM payments p JOIN bookings b ON b.id=p.booking_id
    WHERE b.id=? AND b.dispute_status='open' AND p.status='paid' AND p.payment_provider='stripe'
      AND p.stripe_payment_intent_id IS NOT NULL AND p.refund_amount_satang=0`)
    .bind(input.bookingId).first() as { id: string; cashSatang: number; walletSatang: number } | null;
  if (!row) return { ok: false as const, error: 'refund_not_eligible' as const };
  const total = row.cashSatang + row.walletSatang;
  const refund = input.outcome === 'refund_full' ? total : Math.floor(total / 2);
  const split = splitOriginalSourceRefund(row.cashSatang, row.walletSatang, refund);
  const id = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(`INSERT INTO stripe_refund_requests(id,payment_id,requested_by,cash_amount_satang,wallet_amount_satang,origin)
      SELECT ?,p.id,a.id,?,?,'dispute' FROM payments p JOIN bookings b ON b.id=p.booking_id
      JOIN accounts a ON a.id=? AND a.role='admin' AND a.disabled_at IS NULL
      WHERE b.id=? AND b.dispute_status='open' AND p.id=? AND p.status='paid'
        AND p.payment_provider='stripe' AND p.refund_amount_satang=0
        AND p.amount_satang=? AND p.wallet_applied_satang=?
      ON CONFLICT(payment_id) DO NOTHING`)
      .bind(id, split.cashAmountSatang, split.walletAmountSatang, input.adminId, input.bookingId,
        row.id, row.cashSatang, row.walletSatang),
    db.prepare(`UPDATE bookings SET dispute_status='resolved',dispute_outcome=?,dispute_resolved_by=?,
      dispute_resolved_at=unixepoch(),dispute_refunded_amount_satang=0,dispute_refunded_kind='stripe_pending',
      dispute_note=coalesce(?,dispute_note),updated_at=unixepoch()
      WHERE id=? AND dispute_status='open' AND EXISTS(SELECT 1 FROM stripe_refund_requests r WHERE r.id=?)`)
      .bind(input.outcome, input.adminId, input.note?.slice(0, 2000) || null, input.bookingId, id),
  ]);
  if (results[1]?.meta.changes !== 1) return { ok: false as const, error: 'refund_conflict' as const };
  return { ok: true as const, refundedSatang: 0, refundPending: true };
}
