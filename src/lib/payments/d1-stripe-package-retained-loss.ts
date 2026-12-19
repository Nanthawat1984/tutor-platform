import type {D1BookingDatabase} from '../bookings/d1-booking-payment';
import {allocateRetainedCancellationLoss} from './stripe-cancellation-loss';

/** Freeze the initial debts; later losses use only remaining cash entitlement. */
export async function reconcileD1PackageRetainedLoss(db:D1BookingDatabase,paymentId:string) {
  const row=await db.prepare(`SELECT p.amount_satang AS originalCashSatang,
    p.stripe_refunded_satang AS cumulativeCashRefundSatang,s.initial_cash_refund_satang AS initialCashRefundSatang,
    s.retained_cash_entitlement_satang AS retainedCashPayoutSatang,
    max(0,-coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.package_payment_id=p.id),0)) AS principalDisputeLossSatang
    FROM stripe_package_retained_settlements s JOIN package_payment_records p ON p.id=s.payment_id
    WHERE s.payment_id=? AND s.status='released' AND s.residual_basis_ready=1`).bind(paymentId).first() as
    Parameters<typeof allocateRetainedCancellationLoss>[0]|null;
  if(!row) return false;
  for(const value of Object.values(row)) if(!Number.isSafeInteger(value)||value<0) throw new Error('invalid_package_retained_loss_basis');
  const noCashLeft=row.originalCashSatang===row.initialCashRefundSatang
    && row.cumulativeCashRefundSatang===row.originalCashSatang && row.retainedCashPayoutSatang===0;
  const target=noCashLeft?{refundDebitSatang:0,disputeDebitSatang:0}:allocateRetainedCancellationLoss(row);
  await db.prepare(`INSERT INTO stripe_package_retained_loss_adjustments(payment_id,teacher_id,
    observed_cash_refund_satang,observed_principal_loss_satang,refund_debit_satang,dispute_debit_satang)
    SELECT p.id,p.teacher_id,?,?,?,? FROM package_payment_records p
    JOIN stripe_package_retained_settlements s ON s.payment_id=p.id
    WHERE p.id=? AND s.status='released' AND s.residual_basis_ready=1 AND p.stripe_refunded_satang=?
      AND max(0,-coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.package_payment_id=p.id),0))=?
    ON CONFLICT(payment_id) DO UPDATE SET observed_cash_refund_satang=excluded.observed_cash_refund_satang,
      observed_principal_loss_satang=excluded.observed_principal_loss_satang,refund_debit_satang=excluded.refund_debit_satang,
      dispute_debit_satang=excluded.dispute_debit_satang,updated_at=unixepoch()`)
    .bind(row.cumulativeCashRefundSatang,row.principalDisputeLossSatang,target.refundDebitSatang,target.disputeDebitSatang,
      paymentId,row.cumulativeCashRefundSatang,row.principalDisputeLossSatang).run();
  const saved=await db.prepare(`SELECT observed_cash_refund_satang AS refund,observed_principal_loss_satang AS loss
    FROM stripe_package_retained_loss_adjustments WHERE payment_id=?`).bind(paymentId).first() as {refund:number;loss:number}|null;
  if(!saved||saved.refund!==row.cumulativeCashRefundSatang||saved.loss!==row.principalDisputeLossSatang) throw new Error('package_retained_loss_retry_required');
  return true;
}
