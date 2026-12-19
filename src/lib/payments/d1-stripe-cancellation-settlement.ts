import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { planRetainedCancellationSettlement } from './stripe-cancellation-settlement';

export async function prepareD1StripeCancellationSettlement(db: D1BookingDatabase, paymentId: string) {
  const existing = await db.prepare('SELECT payment_id FROM stripe_cancellation_settlements WHERE payment_id=?')
    .bind(paymentId).first();
  if (existing) return { prepared: true,duplicate: true };
  const row = await db.prepare('SELECT * FROM stripe_cancellation_settlement_candidates WHERE payment_id=?')
    .bind(paymentId).first() as { request_id:string;cash_net:number;wallet_net:number;cash_debit:number;wallet_debit:number;
      cash_refund:number;wallet_refund:number } | null;
  if (!row) return { prepared:false,duplicate:false };
  const plan = planRetainedCancellationSettlement({ cashTeacherNetSatang:row.cash_net,walletTeacherNetSatang:row.wallet_net,
    cashTeacherRefundDebitSatang:row.cash_debit,walletTeacherRefundDebitSatang:row.wallet_debit });
  if (plan.retainedGrossSatang<=0) return { prepared:false,duplicate:false };
  await db.prepare(`INSERT INTO stripe_cancellation_settlements(payment_id,request_id,teacher_id,
    initial_cash_refund_satang,initial_wallet_refund_satang,frozen_cash_debit_satang,frozen_wallet_debit_satang,
    original_net_satang,retained_gross_satang,pending_neutralization_satang,tax_withheld_satang,tax_exempt_reason,
    payout_amount_satang,cash_payout_cap_satang)
    SELECT payment_id,request_id,teacher_id,cash_refund,wallet_refund,cash_debit,wallet_debit,?,?,?,?,?,?,?
    FROM stripe_cancellation_settlement_candidates WHERE payment_id=? AND request_id=? AND cash_net=? AND wallet_net=?
      AND cash_debit=? AND wallet_debit=? AND cash_refund=? AND wallet_refund=?
    ON CONFLICT(payment_id) DO NOTHING`)
    .bind(plan.originalNetSatang,plan.retainedGrossSatang,plan.refundPendingNeutralizationSatang,
      plan.taxWithheldSatang,plan.taxExemptReason,plan.payoutAmountSatang,plan.cashPayoutCapSatang,
      paymentId,row.request_id,row.cash_net,row.wallet_net,row.cash_debit,row.wallet_debit,row.cash_refund,row.wallet_refund).run();
  const saved = await db.prepare('SELECT payment_id FROM stripe_cancellation_settlements WHERE payment_id=?')
    .bind(paymentId).first();
  if (!saved) throw new Error('cancellation_settlement_retry_required');
  return { prepared:true,duplicate:false };
}

export async function releaseD1StripeCancellationSettlement(db:D1BookingDatabase,paymentId:string) {
  const token = crypto.randomUUID();
  await db.batch([
    db.prepare(`UPDATE stripe_cancellation_settlements SET status='released',released_at=unixepoch(),release_token=?
      WHERE payment_id=? AND status='prepared' AND EXISTS(SELECT 1 FROM stripe_cancellation_settlement_candidates c
        WHERE c.payment_id=stripe_cancellation_settlements.payment_id AND c.request_id=stripe_cancellation_settlements.request_id
          AND c.cash_refund=stripe_cancellation_settlements.initial_cash_refund_satang
          AND c.wallet_refund=stripe_cancellation_settlements.initial_wallet_refund_satang
          AND c.cash_debit=stripe_cancellation_settlements.frozen_cash_debit_satang
          AND c.wallet_debit=stripe_cancellation_settlements.frozen_wallet_debit_satang)`)
      .bind(token,paymentId),
    db.prepare(`UPDATE stripe_financial_holds SET resolved_at=unixepoch() WHERE payment_id=? AND kind='refund'
      AND EXISTS(SELECT 1 FROM stripe_cancellation_settlements s WHERE s.payment_id=? AND s.release_token=?)`)
      .bind(paymentId,paymentId,token),
    db.prepare(`UPDATE payments SET tax_withheld_satang=(SELECT tax_withheld_satang FROM stripe_cancellation_settlements WHERE payment_id=?),
      payout_amount_satang=(SELECT payout_amount_satang FROM stripe_cancellation_settlements WHERE payment_id=?),
      stripe_cash_payout_cap_satang=(SELECT cash_payout_cap_satang FROM stripe_cancellation_settlements WHERE payment_id=?),
      tax_exempt_reason=(SELECT tax_exempt_reason FROM stripe_cancellation_settlements WHERE payment_id=?),
      tax_withheld_at=unixepoch(),updated_at=unixepoch()
      WHERE id=? AND EXISTS(SELECT 1 FROM stripe_cancellation_settlements s WHERE s.payment_id=? AND s.release_token=?)`)
      .bind(paymentId,paymentId,paymentId,paymentId,paymentId,paymentId,token),
    db.prepare(`INSERT INTO wallet_ledger(id,teacher_id,payment_id,kind,bucket,amount_satang)
      SELECT ?,teacher_id,payment_id,'escrow_release','pending',-original_net_satang
      FROM stripe_cancellation_settlements WHERE payment_id=? AND release_token=?
      ON CONFLICT(payment_id,kind,bucket) DO NOTHING`).bind(crypto.randomUUID(),paymentId,token),
    db.prepare(`INSERT INTO wallet_ledger(id,teacher_id,payment_id,kind,bucket,amount_satang)
      SELECT ?,teacher_id,payment_id,'escrow_release','available',payout_amount_satang
      FROM stripe_cancellation_settlements WHERE payment_id=? AND release_token=?
      ON CONFLICT(payment_id,kind,bucket) DO NOTHING`).bind(crypto.randomUUID(),paymentId,token),
  ]);
  // A second event ID may carry the same cumulative refund. Recording it
  // reopens the observation hold, but does not require releasing escrow again.
  await db.prepare(`UPDATE stripe_financial_holds SET resolved_at=unixepoch()
    WHERE payment_id=? AND kind='refund' AND EXISTS(
      SELECT 1 FROM stripe_cancellation_settlements s JOIN payments p ON p.id=s.payment_id
      JOIN stripe_refund_requests r ON r.id=s.request_id WHERE s.payment_id=stripe_financial_holds.payment_id
        AND s.status='released' AND r.status='succeeded' AND p.refund_amount_satang=s.initial_cash_refund_satang
        AND coalesce((SELECT refund_debit_satang+dispute_debit_satang FROM stripe_cancellation_loss_adjustments WHERE payment_id=p.id),0)=0
        AND coalesce((SELECT sum(amount_satang) FROM stripe_dispute_balance_movements WHERE booking_payment_id=p.id),0)>=0
    )`).bind(paymentId).run();
}
