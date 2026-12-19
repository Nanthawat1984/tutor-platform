CREATE TABLE stripe_package_retained_settlements (
  payment_id TEXT PRIMARY KEY NOT NULL REFERENCES package_payment_records(id),
  request_id TEXT NOT NULL UNIQUE REFERENCES stripe_package_refund_requests(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  initial_cash_refund_satang INTEGER NOT NULL CHECK(initial_cash_refund_satang>0),
  initial_wallet_refund_satang INTEGER NOT NULL CHECK(initial_wallet_refund_satang>=0),
  frozen_cash_pending_debit_satang INTEGER NOT NULL CHECK(frozen_cash_pending_debit_satang>=0),
  frozen_wallet_pending_debit_satang INTEGER NOT NULL CHECK(frozen_wallet_pending_debit_satang>=0),
  original_released_gross_satang INTEGER NOT NULL CHECK(original_released_gross_satang>=0),
  original_pending_net_satang INTEGER NOT NULL CHECK(original_pending_net_satang>0),
  retained_gross_satang INTEGER NOT NULL CHECK(retained_gross_satang>=0),
  pending_neutralization_satang INTEGER NOT NULL CHECK(pending_neutralization_satang>=0),
  tax_withheld_satang INTEGER NOT NULL CHECK(tax_withheld_satang>=0),
  tax_exempt_reason TEXT,
  payout_amount_satang INTEGER NOT NULL CHECK(payout_amount_satang>=0),
  cash_payout_cap_satang INTEGER NOT NULL CHECK(cash_payout_cap_satang>=0),
  status TEXT NOT NULL DEFAULT 'prepared' CHECK(status IN ('prepared','released')),
  created_at INTEGER NOT NULL DEFAULT(unixepoch()),
  released_at INTEGER,
  release_token TEXT,
  CHECK(original_pending_net_satang=retained_gross_satang+pending_neutralization_satang),
  CHECK(retained_gross_satang=tax_withheld_satang+payout_amount_satang),
  CHECK(cash_payout_cap_satang<=payout_amount_satang)
) STRICT;
CREATE TRIGGER immutable_package_retained_settlement BEFORE UPDATE OF payment_id,request_id,teacher_id,
  initial_cash_refund_satang,initial_wallet_refund_satang,frozen_cash_pending_debit_satang,frozen_wallet_pending_debit_satang,
  original_released_gross_satang,original_pending_net_satang,retained_gross_satang,pending_neutralization_satang,
  tax_withheld_satang,tax_exempt_reason,payout_amount_satang,cash_payout_cap_satang ON stripe_package_retained_settlements
BEGIN SELECT RAISE(ABORT,'immutable_package_retained_settlement'); END;

CREATE VIEW stripe_package_retained_candidates AS
SELECT p.id AS payment_id,a.request_id,p.teacher_id,p.net_amount_satang AS cash_net,
  purchase.net_amount_satang AS total_net,purchase.released_net_satang AS released_gross,
  d.pending_debit_satang AS cash_debit,d.wallet_pending_debit_satang AS wallet_debit,
  r.cash_amount_satang AS cash_refund,a.wallet_amount_satang AS wallet_refund
FROM stripe_package_refund_authorizations a
JOIN stripe_package_refund_requests r ON r.id=a.request_id AND r.payment_id=a.payment_id
JOIN package_payment_records p ON p.id=a.payment_id
JOIN package_purchases purchase ON purchase.id=p.purchase_id
JOIN stripe_package_refund_adjustments d ON d.payment_id=p.id
WHERE a.resolved_at IS NULL AND r.status='succeeded' AND r.refund_id IS NOT NULL
  AND p.payment_provider='stripe' AND p.paid_at IS NOT NULL AND p.status IN ('paid','refunded')
  AND p.stripe_refunded_satang=r.cash_amount_satang AND d.refunded_satang=r.cash_amount_satang
  AND d.wallet_refunded_satang=a.wallet_amount_satang
  AND purchase.status='refunded' AND purchase.sessions_remaining=0
  AND purchase.released_net_satang<purchase.net_amount_satang AND purchase.tax_withheld_satang=0
  AND NOT EXISTS(SELECT 1 FROM package_escrow_ledger l WHERE l.purchase_id=p.purchase_id AND l.tax_withheld_satang>0)
  AND (a.wallet_amount_satang=0 OR EXISTS(SELECT 1 FROM parent_wallet_transactions t
    WHERE t.idempotency_key='stripe-package-wallet-refund:'||r.id AND t.parent_id=p.parent_id
      AND t.package_purchase_id=p.purchase_id AND t.amount_satang=a.wallet_amount_satang))
  AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.package_purchase_id=p.purchase_id AND b.status IN ('pending','confirmed'))
  AND NOT EXISTS(SELECT 1 FROM stripe_package_financial_holds h WHERE h.payment_id=p.id AND h.kind='dispute' AND h.resolved_at IS NULL)
  AND coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.package_payment_id=p.id),0)>=0
  AND NOT EXISTS(SELECT 1 FROM stripe_package_transfer_allocations t WHERE t.payment_id=p.id AND t.status<>'sent')
  AND NOT EXISTS(SELECT 1 FROM stripe_package_transfer_recoveries rec JOIN stripe_package_transfer_allocations t
    ON t.id=rec.allocation_id WHERE t.payment_id=p.id AND (rec.status<>'recovered' OR rec.reversal_id IS NULL));
