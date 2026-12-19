import type { D1BookingDatabase } from '../bookings/d1-booking-payment';

const unavailable = `(r.status IN ('cancelled','failed') OR p.status<>'pending'
  OR p.wallet_applied_satang>coalesce((SELECT sum(amount_satang) FROM parent_wallet_transactions WHERE parent_id=p.parent_id),0)
  OR (p.coupon_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM coupons c WHERE c.id=p.coupon_id
    AND c.is_active=1 AND (c.expires_at IS NULL OR c.expires_at>=unixepoch())
    AND (c.usage_limit IS NULL OR c.used_count<c.usage_limit)
    AND (c.scope<>'first_booking' OR (c.owner_id=p.parent_id
      AND NOT EXISTS(SELECT 1 FROM payments other WHERE other.parent_id=p.parent_id AND other.status='paid')
      AND NOT EXISTS(SELECT 1 FROM package_purchases other WHERE other.parent_id=p.parent_id
        AND other.id<>p.id AND other.status IN ('active','depleted')))))))`;

export async function queueD1UnfulfillablePackageCapture(db: D1BookingDatabase, paymentId: string) {
  const eligible = `r.id=? AND r.payment_provider='stripe' AND r.paid_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM package_credit_ledger l WHERE l.purchase_id=p.id AND l.kind='purchase')
    AND ${unavailable}`;
  const invalid = await db.prepare(`SELECT r.id FROM package_payment_records r
    JOIN package_purchases p ON p.id=r.purchase_id WHERE ${eligible}`).bind(paymentId).first();
  if (!invalid) return false;
  await db.batch([
    db.prepare(`INSERT INTO stripe_package_unfulfillable_captures(payment_id,intent_id,amount_satang)
      SELECT r.id,r.stripe_payment_intent_id,r.amount_satang FROM package_payment_records r
      JOIN package_purchases p ON p.id=r.purchase_id WHERE ${eligible} AND r.stripe_payment_intent_id IS NOT NULL
      ON CONFLICT(payment_id) DO NOTHING`).bind(paymentId),
    db.prepare(`INSERT INTO stripe_package_refund_requests(id,payment_id,requested_by,cash_amount_satang)
      SELECT ?,r.id,r.parent_id,c.amount_satang FROM stripe_package_unfulfillable_captures c
      JOIN package_payment_records r ON r.id=c.payment_id WHERE r.id=?
      ON CONFLICT(payment_id) DO NOTHING`).bind(crypto.randomUUID(),paymentId),
    db.prepare(`UPDATE package_payment_records SET status='failed',updated_at=unixepoch()
      WHERE id=? AND paid_at IS NULL AND status IN ('pending','awaiting_review')
        AND EXISTS(SELECT 1 FROM stripe_package_unfulfillable_captures c WHERE c.payment_id=package_payment_records.id)`)
      .bind(paymentId),
    db.prepare(`UPDATE package_purchases SET status='cancelled',updated_at=unixepoch()
      WHERE status='pending' AND id=(SELECT r.purchase_id FROM package_payment_records r
        JOIN stripe_package_unfulfillable_captures c ON c.payment_id=r.id WHERE r.id=?)`).bind(paymentId),
  ]);
  const saved = await db.prepare(`SELECT r.id FROM stripe_package_refund_requests r
    JOIN stripe_package_unfulfillable_captures c ON c.payment_id=r.payment_id
    WHERE r.payment_id=? AND r.cash_amount_satang=c.amount_satang AND r.wallet_amount_satang=0`)
    .bind(paymentId).first();
  if (!saved) throw new Error('package_capture_refund_queue_pending');
  return true;
}

export async function resolveD1UnfulfillablePackageRefund(db: D1BookingDatabase, paymentId: string) {
  await db.prepare(`UPDATE stripe_package_financial_holds SET resolved_at=unixepoch()
    WHERE payment_id=? AND kind='refund' AND resolved_at IS NULL AND EXISTS(
      SELECT 1 FROM stripe_package_unfulfillable_captures c
      JOIN package_payment_records p ON p.id=c.payment_id
      JOIN stripe_package_refund_requests r ON r.payment_id=p.id
      WHERE p.id=stripe_package_financial_holds.payment_id AND r.status='succeeded'
        AND r.cash_amount_satang=c.amount_satang AND r.wallet_amount_satang=0
        AND p.stripe_refunded_satang=c.amount_satang AND p.status='refunded' AND p.paid_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM package_credit_ledger l WHERE l.purchase_id=p.purchase_id)
        AND NOT EXISTS(SELECT 1 FROM package_escrow_ledger l WHERE l.purchase_id=p.purchase_id)
        AND NOT EXISTS(SELECT 1 FROM stripe_package_transfer_allocations a WHERE a.payment_id=p.id)
    )`).bind(paymentId).run();
}
