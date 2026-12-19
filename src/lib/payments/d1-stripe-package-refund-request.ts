import type {D1BookingDatabase} from '../bookings/d1-booking-payment';
import {splitOriginalSourceRefund} from './d1-stripe-refund-request';

/** Amount is an explicit admin decision, never an inferred cancellation policy. */
export async function queueD1StripePackageRefund(db:D1BookingDatabase,input:{
  paymentId:string;actorId:string;totalRefundSatang:number;note:string;
}) {
  const actor=await db.prepare("SELECT id FROM accounts WHERE id=? AND role='admin' AND disabled_at IS NULL")
    .bind(input.actorId).first();
  if(!actor) throw new Error('forbidden');
  const note=input.note.trim();
  if(!note || note.length>500) throw new Error('invalid_refund_note');
  const previous=await db.prepare(`SELECT a.request_id AS id,a.wallet_amount_satang+r.cash_amount_satang AS total
    FROM stripe_package_refund_authorizations a JOIN stripe_package_refund_requests r ON r.id=a.request_id
    WHERE a.payment_id=?`).bind(input.paymentId).first() as {id:string;total:number}|null;
  if(previous) {
    if(previous.total!==input.totalRefundSatang) throw new Error('stripe_refund_conflict');
    return {requestId:previous.id,duplicate:true};
  }
  const eligible=`r.id=? AND r.payment_provider='stripe' AND r.status='paid' AND r.paid_at IS NOT NULL
    AND r.stripe_refunded_satang=0 AND r.stripe_payment_intent_id IS NOT NULL
    AND p.status IN ('active','depleted')
    AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.package_purchase_id=p.id AND b.status IN ('pending','confirmed'))
    AND NOT EXISTS(SELECT 1 FROM stripe_package_financial_holds h WHERE h.payment_id=r.id AND h.resolved_at IS NULL)`;
  const row=await db.prepare(`SELECT r.amount_satang AS cash,p.wallet_applied_satang AS wallet,
    p.sessions_used AS used,p.sessions_remaining AS remaining FROM package_payment_records r
    JOIN package_purchases p ON p.id=r.purchase_id WHERE ${eligible}`).bind(input.paymentId).first() as {
      cash:number;wallet:number;used:number;remaining:number;
    }|null;
  if(!row) throw new Error('package_refund_not_eligible');
  const split=splitOriginalSourceRefund(row.cash,row.wallet,input.totalRefundSatang);
  const id=crypto.randomUUID();
  await db.batch([
    db.prepare(`INSERT INTO stripe_package_refund_requests(id,payment_id,requested_by,cash_amount_satang)
      SELECT ?,r.id,?,? FROM package_payment_records r JOIN package_purchases p ON p.id=r.purchase_id
      JOIN accounts a ON a.id=? AND a.role='admin' AND a.disabled_at IS NULL
      WHERE ${eligible} AND r.amount_satang=? AND p.wallet_applied_satang=?
        AND p.sessions_used=? AND p.sessions_remaining=?
      ON CONFLICT(payment_id) DO NOTHING`).bind(id,input.actorId,split.cashAmountSatang,input.actorId,
        input.paymentId,row.cash,row.wallet,row.used,row.remaining),
    db.prepare(`INSERT INTO stripe_package_refund_authorizations(request_id,payment_id,actor_id,note,wallet_amount_satang,sessions_used,revoked_sessions)
      SELECT r.id,r.payment_id,?,?,?,?,? FROM stripe_package_refund_requests r WHERE r.id=?
      ON CONFLICT(payment_id) DO NOTHING`).bind(input.actorId,note,split.walletAmountSatang,row.used,row.remaining,id),
    db.prepare(`INSERT INTO package_credit_ledger(id,purchase_id,parent_id,kind,sessions_delta,balance_after)
      SELECT ?,p.id,p.parent_id,'expire',-p.sessions_remaining,0 FROM package_purchases p
      JOIN package_payment_records r ON r.purchase_id=p.id
      JOIN stripe_package_refund_authorizations a ON a.payment_id=r.id
      WHERE a.request_id=? AND p.sessions_remaining>0`).bind(crypto.randomUUID(),id),
    db.prepare(`UPDATE package_purchases SET status='depleted',sessions_remaining=0,updated_at=unixepoch()
      WHERE id=(SELECT r.purchase_id FROM package_payment_records r JOIN stripe_package_refund_authorizations a
        ON a.payment_id=r.id WHERE a.request_id=?)`).bind(id),
  ]);
  const saved=await db.prepare('SELECT request_id AS id FROM stripe_package_refund_authorizations WHERE payment_id=?')
    .bind(input.paymentId).first() as {id:string}|null;
  if(!saved) throw new Error('stripe_refund_conflict');
  return {requestId:saved.id,duplicate:saved.id!==id};
}
