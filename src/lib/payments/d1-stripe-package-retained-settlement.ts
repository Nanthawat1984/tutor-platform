import type {D1BookingDatabase} from '../bookings/d1-booking-payment';
import {planRetainedPackageSettlement} from './stripe-package-retained-settlement';

export async function prepareD1PackageRetainedSettlement(db:D1BookingDatabase,paymentId:string) {
  const exists=await db.prepare('SELECT payment_id FROM stripe_package_retained_settlements WHERE payment_id=?').bind(paymentId).first();
  if(exists) return {prepared:true,duplicate:true};
  const row=await db.prepare('SELECT * FROM stripe_package_retained_candidates WHERE payment_id=?').bind(paymentId).first() as {
    request_id:string;cash_net:number;total_net:number;released_gross:number;cash_debit:number;wallet_debit:number;cash_refund:number;wallet_refund:number;
  }|null;
  if(!row) return {prepared:false,duplicate:false};
  const plan=planRetainedPackageSettlement({cashTeacherNetSatang:row.cash_net,totalTeacherNetSatang:row.total_net,
    releasedGrossSatang:row.released_gross,cashPendingDebitSatang:row.cash_debit,walletPendingDebitSatang:row.wallet_debit});
  const released=await db.prepare(`SELECT d.available_debit_satang AS debit,p.amount_satang AS charged,
    coalesce((SELECT sum(l.amount_satang) FROM package_escrow_ledger l
      WHERE l.purchase_id=p.purchase_id AND l.kind='release' AND l.bucket='available'),0) AS payout
    FROM package_payment_records p JOIN stripe_package_refund_adjustments d ON d.payment_id=p.id WHERE p.id=?`)
    .bind(paymentId).first() as {debit:number;payout:number;charged:number}|null;
  if(!released||!Number.isSafeInteger(released.debit)||!Number.isSafeInteger(released.payout)
    ||released.payout!==row.released_gross||released.debit<0) throw new Error('package_retained_release_basis_pending');
  const priorCashPayout=Number(BigInt(released.payout)*BigInt(row.cash_net)/BigInt(row.total_net));
  const cashEntitlement=priorCashPayout-released.debit+plan.cashPayoutCapSatang;
  if(!Number.isSafeInteger(cashEntitlement)||cashEntitlement<0||cashEntitlement>released.charged-row.cash_refund) throw new Error('invalid_package_retained_cash_basis');
  await db.prepare(`INSERT INTO stripe_package_retained_settlements(payment_id,request_id,teacher_id,
    initial_cash_refund_satang,initial_wallet_refund_satang,frozen_cash_pending_debit_satang,frozen_wallet_pending_debit_satang,
    original_released_gross_satang,original_pending_net_satang,retained_gross_satang,pending_neutralization_satang,
    tax_withheld_satang,tax_exempt_reason,payout_amount_satang,cash_payout_cap_satang,
    frozen_available_cash_debit_satang,retained_cash_entitlement_satang,residual_basis_ready)
    SELECT payment_id,request_id,teacher_id,cash_refund,wallet_refund,cash_debit,wallet_debit,released_gross,?,?,?,?,?,?,?,?,?,1
    FROM stripe_package_retained_candidates WHERE payment_id=? AND request_id=? AND cash_net=? AND total_net=?
      AND released_gross=? AND cash_debit=? AND wallet_debit=? AND cash_refund=? AND wallet_refund=?
      AND ?=(SELECT available_debit_satang FROM stripe_package_refund_adjustments WHERE payment_id=?)
      AND ?=coalesce((SELECT sum(l.amount_satang) FROM package_escrow_ledger l JOIN package_payment_records p ON p.purchase_id=l.purchase_id
        WHERE p.id=? AND l.kind='release' AND l.bucket='available'),0)
    ON CONFLICT(payment_id) DO NOTHING`).bind(plan.originalNetSatang,plan.retainedGrossSatang,
      plan.refundPendingNeutralizationSatang,plan.taxWithheldSatang,plan.taxExemptReason,plan.payoutAmountSatang,plan.cashPayoutCapSatang,
      released.debit,cashEntitlement,paymentId,row.request_id,row.cash_net,row.total_net,row.released_gross,
      row.cash_debit,row.wallet_debit,row.cash_refund,row.wallet_refund,released.debit,paymentId,released.payout,paymentId).run();
  const saved=await db.prepare('SELECT payment_id FROM stripe_package_retained_settlements WHERE payment_id=?').bind(paymentId).first();
  if(!saved) throw new Error('package_retained_settlement_retry_required');
  return {prepared:true,duplicate:false};
}
