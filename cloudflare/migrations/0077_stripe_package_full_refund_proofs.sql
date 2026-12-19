CREATE VIEW stripe_package_full_refund_candidates AS
SELECT p.id AS payment_id,a.request_id FROM stripe_package_refund_authorizations a
JOIN stripe_package_refund_requests r ON r.id=a.request_id AND r.payment_id=a.payment_id
JOIN package_payment_records p ON p.id=a.payment_id
JOIN package_purchases purchase ON purchase.id=p.purchase_id
JOIN stripe_package_refund_adjustments d ON d.payment_id=p.id
WHERE r.status='succeeded' AND r.refund_id IS NOT NULL
  AND p.payment_provider='stripe' AND p.paid_at IS NOT NULL AND p.status='refunded'
  AND p.stripe_refunded_satang=p.amount_satang AND r.cash_amount_satang=p.amount_satang
  AND a.wallet_amount_satang=purchase.wallet_applied_satang
  AND purchase.status='refunded' AND purchase.sessions_remaining=0 AND purchase.tax_withheld_satang=0
  AND d.refunded_satang=p.amount_satang AND d.wallet_refunded_satang=a.wallet_amount_satang
  AND d.pending_debit_satang+d.available_debit_satang=p.net_amount_satang
  AND d.wallet_pending_debit_satang+d.wallet_available_debit_satang=purchase.net_amount_satang-p.net_amount_satang
  AND (a.wallet_amount_satang=0 OR EXISTS(SELECT 1 FROM parent_wallet_transactions t
    WHERE t.idempotency_key='stripe-package-wallet-refund:'||r.id AND t.parent_id=p.parent_id
      AND t.package_purchase_id=p.purchase_id AND t.amount_satang=a.wallet_amount_satang))
  AND NOT EXISTS(SELECT 1 FROM package_escrow_ledger l WHERE l.purchase_id=p.purchase_id AND l.tax_withheld_satang>0)
  AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.package_purchase_id=p.purchase_id AND b.status IN ('pending','confirmed'))
  AND NOT EXISTS(SELECT 1 FROM stripe_package_financial_holds h WHERE h.payment_id=p.id AND h.kind='dispute' AND h.resolved_at IS NULL)
  AND coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.package_payment_id=p.id),0)>=0
  AND NOT EXISTS(SELECT 1 FROM stripe_package_transfer_allocations t WHERE t.payment_id=p.id AND (
    t.status<>'sent' OR t.transfer_id IS NULL OR
    coalesce((SELECT sum(rec.amount_satang) FROM stripe_package_transfer_recoveries rec
      WHERE rec.allocation_id=t.id AND rec.status='recovered' AND rec.reversal_id IS NOT NULL),0)<>t.amount_satang
    OR EXISTS(SELECT 1 FROM stripe_package_transfer_recoveries rec WHERE rec.allocation_id=t.id AND rec.status<>'recovered')
  ));
