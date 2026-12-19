CREATE VIEW stripe_package_settled_refund_candidates AS
WITH sources AS (
 SELECT p.id AS payment_id,
   coalesce((SELECT sum(f.amount_satang) FROM stripe_package_funding_ledger f WHERE f.payment_id=p.id),0) AS funded,
   coalesce((SELECT sum(t.amount_satang) FROM stripe_package_transfer_allocations t WHERE t.payment_id=p.id AND t.status='sent'),0) AS sent,
   coalesce((SELECT sum(t.amount_satang) FROM stripe_package_transfer_allocations t WHERE t.payment_id=p.id),0) AS reserved,
   coalesce((SELECT sum(rec.amount_satang) FROM stripe_package_transfer_recoveries rec
     JOIN stripe_package_transfer_allocations t ON t.id=rec.allocation_id WHERE t.payment_id=p.id
       AND rec.status='recovered' AND rec.reversal_id IS NOT NULL),0) AS recovered
 FROM package_payment_records p WHERE p.payment_provider='stripe'
)
SELECT p.id AS payment_id,a.request_id FROM stripe_package_refund_authorizations a
JOIN stripe_package_refund_requests r ON r.id=a.request_id AND r.payment_id=a.payment_id
JOIN package_payment_records p ON p.id=a.payment_id
JOIN package_purchases purchase ON purchase.id=p.purchase_id
JOIN stripe_package_refund_adjustments d ON d.payment_id=p.id
JOIN sources s ON s.payment_id=p.id
WHERE r.status='succeeded' AND r.refund_id IS NOT NULL AND p.paid_at IS NOT NULL
  AND p.status IN ('paid','refunded') AND p.stripe_refunded_satang=r.cash_amount_satang
  AND purchase.status='refunded' AND purchase.sessions_remaining=0
  AND purchase.released_net_satang=purchase.net_amount_satang AND purchase.tax_withheld_satang=0
  AND coalesce((SELECT sum(l.amount_satang) FROM package_escrow_ledger l
    WHERE l.purchase_id=p.purchase_id AND l.kind='release' AND l.bucket='available'),0)=purchase.net_amount_satang
  AND NOT EXISTS(SELECT 1 FROM package_escrow_ledger l WHERE l.purchase_id=p.purchase_id AND l.tax_withheld_satang>0)
  AND d.refunded_satang=r.cash_amount_satang AND d.wallet_refunded_satang=a.wallet_amount_satang
  AND d.pending_debit_satang=0 AND d.wallet_pending_debit_satang=0
  AND d.available_debit_satang<=p.net_amount_satang
  AND d.wallet_available_debit_satang<=purchase.net_amount_satang-p.net_amount_satang
  AND (a.wallet_amount_satang=0 OR EXISTS(SELECT 1 FROM parent_wallet_transactions t
    WHERE t.idempotency_key='stripe-package-wallet-refund:'||r.id AND t.parent_id=p.parent_id
      AND t.package_purchase_id=p.purchase_id AND t.amount_satang=a.wallet_amount_satang))
  AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.package_purchase_id=p.purchase_id AND b.status IN ('pending','confirmed'))
  AND NOT EXISTS(SELECT 1 FROM stripe_package_financial_holds h WHERE h.payment_id=p.id AND h.kind='dispute' AND h.resolved_at IS NULL)
  AND coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.package_payment_id=p.id),0)>=0
  AND s.funded=p.net_amount_satang AND s.sent-s.recovered<=s.funded
  AND s.recovered>=max(0,s.sent-(s.funded-d.available_debit_satang))
  AND s.reserved-s.recovered<=s.funded-d.available_debit_satang
  AND NOT EXISTS(SELECT 1 FROM stripe_package_transfer_allocations t WHERE t.payment_id=p.id
    AND ((t.status='sent' AND t.transfer_id IS NULL) OR (t.status='queued' AND t.first_attempt_at IS NOT NULL)))
  AND NOT EXISTS(SELECT 1 FROM stripe_package_transfer_recoveries rec
    JOIN stripe_package_transfer_allocations t ON t.id=rec.allocation_id WHERE t.payment_id=p.id
      AND (rec.status<>'recovered' OR rec.reversal_id IS NULL));

CREATE VIEW stripe_package_completed_refund_candidates AS
 SELECT payment_id,request_id FROM stripe_package_full_refund_candidates
 UNION SELECT payment_id,request_id FROM stripe_package_settled_refund_candidates;
