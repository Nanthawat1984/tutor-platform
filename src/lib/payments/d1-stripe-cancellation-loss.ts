import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { allocateRetainedCancellationLoss } from './stripe-cancellation-loss';

/** Returns true only for an already released retained cancellation settlement. */
export async function reconcileD1RetainedCancellationLoss(db:D1BookingDatabase,paymentId:string) {
  const row = await db.prepare(`SELECT p.amount_satang AS originalCashSatang,p.refund_amount_satang AS cumulativeCashRefundSatang,
    s.initial_cash_refund_satang AS initialCashRefundSatang,s.cash_payout_cap_satang AS retainedCashPayoutSatang,
    max(0,-coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.booking_payment_id=p.id),0)) AS principalDisputeLossSatang
    FROM stripe_cancellation_settlements s JOIN payments p ON p.id=s.payment_id
    WHERE s.payment_id=? AND s.status='released'`).bind(paymentId).first() as Parameters<typeof allocateRetainedCancellationLoss>[0] | null;
  if (!row) return false;
  const target = allocateRetainedCancellationLoss(row);
  await db.prepare(`INSERT INTO stripe_cancellation_loss_adjustments(payment_id,teacher_id,observed_cash_refund_satang,
    observed_principal_loss_satang,refund_debit_satang,dispute_debit_satang)
    SELECT p.id,p.teacher_id,?,?,?,? FROM payments p JOIN stripe_cancellation_settlements s ON s.payment_id=p.id
    WHERE p.id=? AND s.status='released' AND p.refund_amount_satang=?
      AND max(0,-coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.booking_payment_id=p.id),0))=?
    ON CONFLICT(payment_id) DO UPDATE SET observed_cash_refund_satang=excluded.observed_cash_refund_satang,
      observed_principal_loss_satang=excluded.observed_principal_loss_satang,refund_debit_satang=excluded.refund_debit_satang,
      dispute_debit_satang=excluded.dispute_debit_satang,updated_at=unixepoch()`)
    .bind(row.cumulativeCashRefundSatang,row.principalDisputeLossSatang,target.refundDebitSatang,target.disputeDebitSatang,
      paymentId,row.cumulativeCashRefundSatang,row.principalDisputeLossSatang).run();
  const saved = await db.prepare(`SELECT observed_cash_refund_satang AS refund,observed_principal_loss_satang AS loss
    FROM stripe_cancellation_loss_adjustments WHERE payment_id=?`).bind(paymentId).first() as {refund:number;loss:number} | null;
  if (!saved || saved.refund!==row.cumulativeCashRefundSatang || saved.loss!==row.principalDisputeLossSatang) {
    throw new Error('retained_loss_retry_required');
  }
  return true;
}
