import type { D1BookingDatabase } from '../bookings/d1-booking-payment';

export function splitOriginalSourceRefund(cashPaidSatang: number, walletPaidSatang: number, totalRefundSatang: number) {
  for (const amount of [cashPaidSatang, walletPaidSatang, totalRefundSatang]) {
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('invalid_refund_amount');
  }
  const total = cashPaidSatang + walletPaidSatang;
  if (!Number.isSafeInteger(total) || cashPaidSatang <= 0 || totalRefundSatang <= 0 || totalRefundSatang > total) {
    throw new Error('invalid_refund_amount');
  }
  const cashAmountSatang = Number((BigInt(cashPaidSatang) * BigInt(totalRefundSatang) + BigInt(total) / 2n) / BigInt(total));
  if (cashAmountSatang <= 0) throw new Error('refund_below_gateway_minimum');
  return { cashAmountSatang, walletAmountSatang: totalRefundSatang - cashAmountSatang };
}

export async function queueD1StripeCancellationRefund(db: D1BookingDatabase, input: {
  paymentId: string; bookingId: string; actorId: string; actorRole: 'parent' | 'teacher';
  totalRefundSatang: number; note: string | null;
}) {
  const payment = await db.prepare(`SELECT amount_satang AS cashPaidSatang,wallet_applied_satang AS walletPaidSatang
    FROM payments WHERE id=? AND booking_id=? AND payment_provider='stripe' AND status='paid'
      AND refund_amount_satang=0 AND stripe_payment_intent_id IS NOT NULL`)
    .bind(input.paymentId, input.bookingId).first() as { cashPaidSatang: number; walletPaidSatang: number } | null;
  if (!payment) throw new Error('stripe_refund_not_eligible');
  const split = splitOriginalSourceRefund(payment.cashPaidSatang, payment.walletPaidSatang, input.totalRefundSatang);
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare(`INSERT INTO stripe_refund_requests(id,payment_id,requested_by,cash_amount_satang,wallet_amount_satang)
      SELECT ?,p.id,?,?,? FROM payments p JOIN bookings b ON b.id=p.booking_id
      JOIN accounts a ON a.id=? AND a.role=? AND a.disabled_at IS NULL
      WHERE p.id=? AND p.booking_id=? AND p.payment_provider='stripe' AND p.status='paid'
        AND p.amount_satang=? AND p.wallet_applied_satang=? AND p.refund_amount_satang=0
        AND b.status='confirmed' AND coalesce(b.dispute_status,'none')<>'open'
        AND ((?='parent' AND b.parent_id=a.id) OR (?='teacher' AND b.teacher_id=a.id))
      ON CONFLICT(payment_id) DO NOTHING`)
      .bind(id, input.actorId, split.cashAmountSatang, split.walletAmountSatang, input.actorId, input.actorRole,
        input.paymentId, input.bookingId, payment.cashPaidSatang, payment.walletPaidSatang, input.actorRole, input.actorRole),
    db.prepare(`UPDATE bookings SET status='cancelled',cancel_reason=?,updated_at=unixepoch()
      WHERE id=? AND status='confirmed' AND EXISTS(SELECT 1 FROM stripe_refund_requests r
        WHERE r.id=? AND r.payment_id=?)`).bind(input.note, input.bookingId, id, input.paymentId),
  ]);
  const saved = await db.prepare('SELECT id FROM stripe_refund_requests WHERE payment_id=? AND cash_amount_satang=? AND wallet_amount_satang=?')
    .bind(input.paymentId, split.cashAmountSatang, split.walletAmountSatang).first();
  if (!saved) throw new Error('stripe_refund_conflict');
  return { ok: true as const, refundPending: true as const, refundedSatang: 0, refundedCredits: 0 };
}
