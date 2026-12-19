import {z} from 'zod';
import type {D1SessionDatabase} from '../auth/d1-session';

const itemSchema=z.object({id:z.string(),title:z.string(),parentName:z.string(),
  cashSatang:z.number().int().safe().nonnegative(),walletSatang:z.number().int().safe().nonnegative(),
  remaining:z.number().int().nonnegative(),openBookings:z.number().int().nonnegative(),
  blocked:z.number().int(),status:z.string(),requestStatus:z.string().nullable(),
  reconciliationPending:z.number().int().min(0).max(1),taxReviewRequired:z.number().int().min(0).max(1),
  taxWithheldSatang:z.number().int().safe().nonnegative(),
  observedRefundSatang:z.number().int().safe().nonnegative(),principalLossSatang:z.number().int().safe().nonnegative(),
  taxReviewDecision:z.enum(['correction_required','evidence_recorded']).nullable(),taxReviewCurrent:z.number().int().min(0).max(1),
  taxReviewReference:z.string().nullable(),taxReviewNote:z.string().nullable(),
  refundCashSatang:z.number().int().nonnegative(),refundWalletSatang:z.number().int().nonnegative()});
export type PackageRefundItem=z.infer<typeof itemSchema>;

export async function listD1PackageRefunds(db:D1SessionDatabase) {
  const row=await db.prepare(`SELECT json_group_array(json_object(
    'id',q.id,'title',q.title,'parentName',q.parent_name,'cashSatang',q.amount_satang,
    'walletSatang',q.wallet_applied_satang,'remaining',q.sessions_remaining,'openBookings',q.open_bookings,
    'blocked',q.blocked,'status',q.status,'requestStatus',q.request_status,
    'refundCashSatang',q.refund_cash,'refundWalletSatang',q.refund_wallet,
    'reconciliationPending',q.reconciliation_pending,'taxReviewRequired',q.tax_review_required,
    'taxWithheldSatang',q.tax_withheld,'observedRefundSatang',q.observed_refund,'principalLossSatang',q.principal_loss,
    'taxReviewDecision',(SELECT rev.decision FROM financial_tax_reviews rev WHERE rev.id=q.latest_review_id),
    'taxReviewReference',(SELECT rev.reference FROM financial_tax_reviews rev WHERE rev.id=q.latest_review_id),
    'taxReviewNote',(SELECT rev.note FROM financial_tax_reviews rev WHERE rev.id=q.latest_review_id),
    'taxReviewCurrent',CASE WHEN EXISTS(SELECT 1 FROM financial_tax_reviews rev WHERE rev.id=q.latest_review_id
      AND rev.observed_refund_satang=q.observed_refund AND rev.observed_principal_loss_satang=q.principal_loss
      AND rev.observed_tax_withheld_satang=q.tax_withheld) THEN 1 ELSE 0 END)) AS payload FROM (
      SELECT r.id,pkg.title,parent.display_name AS parent_name,r.amount_satang,p.wallet_applied_satang,
        p.sessions_remaining,r.status,req.status AS request_status,coalesce(req.cash_amount_satang,0) AS refund_cash,
        coalesce(a.wallet_amount_satang,0) AS refund_wallet,
        r.stripe_refunded_satang AS observed_refund,
        max(0,-coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.package_payment_id=r.id),0)) AS principal_loss,
        (SELECT rev.id FROM financial_tax_reviews rev WHERE rev.package_payment_id=r.id ORDER BY rev.created_at DESC,rev.rowid DESC LIMIT 1) AS latest_review_id,
        CASE WHEN (a.request_id IS NOT NULL AND a.resolved_at IS NULL) OR EXISTS(
          SELECT 1 FROM stripe_package_financial_holds h WHERE h.payment_id=r.id AND h.resolved_at IS NULL)
          THEN 1 ELSE 0 END AS reconciliation_pending,
        max(p.tax_withheld_satang,coalesce((SELECT sum(l.tax_withheld_satang) FROM package_escrow_ledger l
          WHERE l.purchase_id=p.id AND l.kind='release' AND l.bucket='available'),0))
          +coalesce((SELECT s.tax_withheld_satang FROM stripe_package_retained_settlements s
            WHERE s.payment_id=r.id AND s.status='released'),0) AS tax_withheld,
        CASE WHEN (r.stripe_refunded_satang>0 OR coalesce((SELECT sum(m.amount_satang)
          FROM stripe_dispute_balance_movements m WHERE m.package_payment_id=r.id),0)<0) AND (p.tax_withheld_satang>0 OR EXISTS(
          SELECT 1 FROM package_escrow_ledger l WHERE l.purchase_id=p.id AND l.tax_withheld_satang>0)
          OR EXISTS(SELECT 1 FROM stripe_package_retained_settlements s WHERE s.payment_id=r.id AND s.status='released'
            AND s.tax_withheld_satang>0 AND (r.stripe_refunded_satang>s.initial_cash_refund_satang OR
              coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.package_payment_id=r.id),0)<0)))
          THEN 1 ELSE 0 END AS tax_review_required,
        (SELECT count(*) FROM bookings b WHERE b.package_purchase_id=p.id AND b.status IN ('pending','confirmed')) AS open_bookings,
        CASE WHEN p.status NOT IN ('active','depleted') OR r.status<>'paid' OR r.stripe_refunded_satang>0
          OR EXISTS(SELECT 1 FROM stripe_package_financial_holds h WHERE h.payment_id=r.id AND h.resolved_at IS NULL)
          THEN 1 ELSE 0 END AS blocked
      FROM package_payment_records r JOIN package_purchases p ON p.id=r.purchase_id
      JOIN packages pkg ON pkg.id=p.package_id JOIN accounts parent ON parent.id=r.parent_id
      LEFT JOIN stripe_package_refund_requests req ON req.payment_id=r.id
      LEFT JOIN stripe_package_refund_authorizations a ON a.request_id=req.id
      WHERE r.payment_provider='stripe' AND r.paid_at IS NOT NULL
      ORDER BY r.created_at DESC,r.id DESC LIMIT 50
    ) q`).bind().first() as {payload:string}|null;
  return itemSchema.array().parse(JSON.parse(row?.payload||'[]'));
}
