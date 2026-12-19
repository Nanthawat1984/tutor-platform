import {z} from 'zod';
import type {D1BookingDatabase} from '../bookings/d1-booking-payment';

const reviewInput=z.object({actorId:z.string().min(1).max(128),paymentId:z.string().min(1).max(128),
  kind:z.enum(['booking','package']),decision:z.enum(['correction_required','evidence_recorded']),
  reference:z.string().trim().min(1).max(200),note:z.string().trim().min(1).max(500),
  idempotencyKey:z.string().regex(/^[A-Za-z0-9:_-]{16,128}$/)}).strict();
type Snapshot={paymentId:string;refund:number;principal:number;tax:number};

function snapshotSql(kind:'booking'|'package') {
  const owner=kind==='package'?'package_payment_id':'booking_payment_id';
  const table=kind==='package'?'package_payment_records':'payments';
  const refund=kind==='package'?'p.stripe_refunded_satang':'p.refund_amount_satang';
  const tax=kind==='package'?`max(purchase.tax_withheld_satang,coalesce((SELECT sum(l.tax_withheld_satang)
    FROM package_escrow_ledger l WHERE l.purchase_id=p.purchase_id AND l.kind='release' AND l.bucket='available'),0))
      +coalesce((SELECT s.tax_withheld_satang FROM stripe_package_retained_settlements s
        WHERE s.payment_id=p.id AND s.status='released'),0)`:'p.tax_withheld_satang';
  return `SELECT p.id AS paymentId,${refund} AS refund,${tax} AS tax,
    max(0,-coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.${owner}=p.id),0)) AS principal
    FROM ${table} p ${kind==='package'?'JOIN package_purchases purchase ON purchase.id=p.purchase_id':''}
    WHERE p.id=? AND p.payment_provider='stripe' AND p.paid_at IS NOT NULL`;
}

/** Records a document reference and observed state; never authorizes a tax/payout adjustment. */
export async function recordD1TaxReview(db:D1BookingDatabase,input:z.input<typeof reviewInput>):Promise<{id:string;duplicate:boolean}> {
  const value=reviewInput.parse(input);
  const actor=await db.prepare("SELECT id FROM accounts WHERE id=? AND role='admin' AND disabled_at IS NULL").bind(value.actorId).first();
  if(!actor) throw new Error('forbidden');
  const sql=snapshotSql(value.kind);
  const snapshot=await db.prepare(sql).bind(value.paymentId).first() as Snapshot|null;
  if(!snapshot||![snapshot.refund,snapshot.principal,snapshot.tax].every(n=>Number.isSafeInteger(n)&&n>=0)
    ||snapshot.tax===0||(snapshot.refund===0&&snapshot.principal===0)) throw new Error('tax_review_not_eligible');
  const prior=await db.prepare(`SELECT id,actor_id AS actorId,booking_payment_id AS bookingId,package_payment_id AS packageId,
    decision,reference,note,observed_refund_satang AS refund,observed_principal_loss_satang AS principal,observed_tax_withheld_satang AS tax
    FROM financial_tax_reviews WHERE idempotency_key=?`).bind(value.idempotencyKey).first() as {
      id:string;actorId:string;bookingId:string|null;packageId:string|null;decision:string;reference:string;note:string;
      refund:number;principal:number;tax:number;
    }|null;
  if(prior) {
    if(prior.actorId!==value.actorId||(value.kind==='package'?prior.packageId:prior.bookingId)!==value.paymentId
      ||prior.decision!==value.decision||prior.reference!==value.reference||prior.note!==value.note) throw new Error('tax_review_conflict');
    if(prior.refund!==snapshot.refund||prior.principal!==snapshot.principal||prior.tax!==snapshot.tax) throw new Error('tax_review_snapshot_changed');
    return {id:prior.id,duplicate:true};
  }
  const id=crypto.randomUUID();
  const owner=value.kind==='package'?'package_payment_id':'booking_payment_id';
  await db.prepare(`INSERT INTO financial_tax_reviews(id,idempotency_key,actor_id,decision,reference,note,${owner},
    observed_refund_satang,observed_principal_loss_satang,observed_tax_withheld_satang)
    SELECT ?,?,?,?,?,?,s.paymentId,s.refund,s.principal,s.tax FROM (${sql}) s
    WHERE s.refund=? AND s.principal=? AND s.tax=? AND EXISTS(
      SELECT 1 FROM accounts a WHERE a.id=? AND a.role='admin' AND a.disabled_at IS NULL)
    ON CONFLICT(idempotency_key) DO NOTHING`).bind(id,value.idempotencyKey,value.actorId,value.decision,value.reference,value.note,
      value.paymentId,snapshot.refund,snapshot.principal,snapshot.tax,value.actorId).run();
  const saved=await db.prepare('SELECT id FROM financial_tax_reviews WHERE id=?').bind(id).first();
  if(!saved) {
    const raced=await db.prepare('SELECT id FROM financial_tax_reviews WHERE idempotency_key=?').bind(value.idempotencyKey).first();
    if(raced) return recordD1TaxReview(db,value);
    throw new Error('tax_review_snapshot_changed');
  }
  return {id,duplicate:false};
}
