CREATE VIEW stripe_package_retained_release_proofs AS
SELECT s.payment_id,s.request_id FROM stripe_package_retained_settlements s
JOIN stripe_package_refund_authorizations a ON a.request_id=s.request_id AND a.payment_id=s.payment_id
JOIN stripe_package_refund_requests r ON r.id=s.request_id AND r.payment_id=s.payment_id
JOIN package_payment_records p ON p.id=s.payment_id
JOIN package_purchases purchase ON purchase.id=p.purchase_id
JOIN stripe_package_refund_adjustments d ON d.payment_id=p.id
JOIN stripe_package_source_balances source ON source.payment_id=p.id
WHERE s.residual_basis_ready=1 AND r.status='succeeded' AND r.refund_id IS NOT NULL
  AND p.payment_provider='stripe' AND p.paid_at IS NOT NULL AND p.status IN ('paid','refunded')
  AND p.stripe_refunded_satang=s.initial_cash_refund_satang AND r.cash_amount_satang=s.initial_cash_refund_satang
  AND a.wallet_amount_satang=s.initial_wallet_refund_satang
  AND d.refunded_satang=s.initial_cash_refund_satang AND d.wallet_refunded_satang=s.initial_wallet_refund_satang
  AND d.pending_debit_satang=s.frozen_cash_pending_debit_satang
  AND d.wallet_pending_debit_satang=s.frozen_wallet_pending_debit_satang
  AND d.available_debit_satang=s.frozen_available_cash_debit_satang
  AND purchase.status='refunded' AND purchase.sessions_remaining=0 AND purchase.tax_withheld_satang=0
  AND purchase.released_net_satang=s.original_released_gross_satang
  AND purchase.net_amount_satang-purchase.released_net_satang=s.original_pending_net_satang
  AND coalesce((SELECT sum(l.amount_satang) FROM package_escrow_ledger l WHERE l.purchase_id=p.purchase_id
    AND l.kind='release' AND l.bucket='available'),0)=s.original_released_gross_satang
  AND NOT EXISTS(SELECT 1 FROM package_escrow_ledger l WHERE l.purchase_id=p.purchase_id AND l.tax_withheld_satang>0)
  AND (s.initial_wallet_refund_satang=0 OR EXISTS(SELECT 1 FROM parent_wallet_transactions t
    WHERE t.idempotency_key='stripe-package-wallet-refund:'||r.id AND t.parent_id=p.parent_id
      AND t.package_purchase_id=p.purchase_id AND t.amount_satang=s.initial_wallet_refund_satang))
  AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.package_purchase_id=p.purchase_id AND b.status IN ('pending','confirmed'))
  AND NOT EXISTS(SELECT 1 FROM stripe_package_financial_holds h WHERE h.payment_id=p.id AND h.kind='dispute' AND h.resolved_at IS NULL)
  AND coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.package_payment_id=p.id),0)>=0
  AND coalesce((SELECT d.refund_debit_satang+d.dispute_debit_satang FROM stripe_package_retained_loss_adjustments d WHERE d.payment_id=p.id),0)=0
  AND source.reserved_satang-source.recovered_satang<=s.retained_cash_entitlement_satang
  AND NOT EXISTS(SELECT 1 FROM stripe_package_transfer_allocations t WHERE t.payment_id=p.id AND (
    (t.status='sent' AND t.transfer_id IS NULL) OR (t.status='queued' AND (s.status='prepared' OR t.first_attempt_at IS NOT NULL))))
  AND NOT EXISTS(SELECT 1 FROM stripe_package_transfer_recoveries rec JOIN stripe_package_transfer_allocations t ON t.id=rec.allocation_id
    WHERE t.payment_id=p.id AND (rec.status<>'recovered' OR rec.reversal_id IS NULL));

CREATE TRIGGER validate_package_retained_release BEFORE UPDATE OF status ON stripe_package_retained_settlements
WHEN OLD.status='prepared' AND NEW.status='released' AND (
  NEW.released_at IS NULL OR NEW.release_token IS NULL OR NOT EXISTS(
    SELECT 1 FROM stripe_package_retained_release_proofs proof WHERE proof.payment_id=OLD.payment_id AND proof.request_id=OLD.request_id))
BEGIN SELECT RAISE(ABORT,'package_retained_release_proof_required'); END;

CREATE TRIGGER immutable_released_package_settlement BEFORE UPDATE OF status,released_at,release_token ON stripe_package_retained_settlements
WHEN OLD.status='released' AND (NEW.status<>OLD.status OR NEW.released_at IS NOT OLD.released_at OR NEW.release_token IS NOT OLD.release_token)
BEGIN SELECT RAISE(ABORT,'released_package_settlement_immutable'); END;
