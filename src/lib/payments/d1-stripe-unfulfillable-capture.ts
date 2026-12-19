import type { D1BookingDatabase } from '../bookings/d1-booking-payment';

// Recheck inside the batch: wallet/coupon eligibility can change after Checkout.
const unavailable = `(p.status IN ('cancelled','failed') OR b.status='cancelled'
  OR p.wallet_applied_satang > coalesce((SELECT sum(amount_satang)
    FROM parent_wallet_transactions WHERE parent_id=p.parent_id),0)
  OR (p.coupon_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM coupons c WHERE c.id=p.coupon_id AND c.is_active=1
      AND (c.expires_at IS NULL OR c.expires_at>=unixepoch())
      AND (c.usage_limit IS NULL OR c.used_count<c.usage_limit)
      AND (c.scope<>'first_booking' OR (c.owner_id=p.parent_id
        AND NOT EXISTS(SELECT 1 FROM payments other WHERE other.parent_id=p.parent_id
          AND other.id<>p.id AND other.status='paid')
        AND NOT EXISTS(SELECT 1 FROM package_purchases pp WHERE pp.parent_id=p.parent_id
          AND pp.status IN ('active','depleted'))))
  )))`;

export async function queueD1UnfulfillableCapture(db: D1BookingDatabase, paymentId: string) {
  const invalid = await db.prepare(`SELECT p.id FROM payments p JOIN bookings b ON b.id=p.booking_id
    WHERE p.id=? AND p.payment_provider='stripe' AND p.escrow_processed=0
      AND ${unavailable}`)
    .bind(paymentId).first();
  if (!invalid) return false;
  await db.batch([
    db.prepare(`INSERT INTO stripe_unfulfillable_captures(payment_id,intent_id,amount_satang)
      SELECT p.id,p.stripe_payment_intent_id,p.amount_satang FROM payments p JOIN bookings b ON b.id=p.booking_id
      WHERE p.id=? AND p.payment_provider='stripe' AND p.escrow_processed=0
        AND ${unavailable}
        AND p.stripe_payment_intent_id IS NOT NULL
      ON CONFLICT(payment_id) DO NOTHING`).bind(paymentId),
    // The wallet contribution was never consumed: refund captured cash only.
    db.prepare(`INSERT INTO stripe_refund_requests(id,payment_id,requested_by,cash_amount_satang,wallet_amount_satang)
      SELECT ?,p.id,p.parent_id,c.amount_satang,0 FROM stripe_unfulfillable_captures c JOIN payments p ON p.id=c.payment_id
      WHERE p.id=? ON CONFLICT(payment_id) DO NOTHING`).bind(crypto.randomUUID(), paymentId),
    db.prepare(`UPDATE payments SET status='failed',updated_at=unixepoch()
      WHERE id=? AND escrow_processed=0 AND status IN ('pending','awaiting_review')
        AND EXISTS(SELECT 1 FROM stripe_unfulfillable_captures c WHERE c.payment_id=payments.id)`)
      .bind(paymentId),
    db.prepare(`UPDATE bookings SET status='cancelled',updated_at=unixepoch()
      WHERE status='pending' AND id=(SELECT p.booking_id FROM payments p
        JOIN stripe_unfulfillable_captures c ON c.payment_id=p.id WHERE p.id=?)`).bind(paymentId),
  ]);
  const request = await db.prepare(`SELECT r.id FROM stripe_refund_requests r JOIN stripe_unfulfillable_captures c
    ON c.payment_id=r.payment_id WHERE r.payment_id=? AND r.cash_amount_satang=c.amount_satang AND r.wallet_amount_satang=0`)
    .bind(paymentId).first();
  if (!request) throw new Error('late_capture_refund_queue_pending');
  return true;
}
