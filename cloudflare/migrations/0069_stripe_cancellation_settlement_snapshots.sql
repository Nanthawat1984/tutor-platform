CREATE TABLE stripe_cancellation_settlements (
  payment_id TEXT PRIMARY KEY NOT NULL REFERENCES payments(id),
  request_id TEXT NOT NULL UNIQUE REFERENCES stripe_refund_requests(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  initial_cash_refund_satang INTEGER NOT NULL CHECK(initial_cash_refund_satang>0),
  initial_wallet_refund_satang INTEGER NOT NULL CHECK(initial_wallet_refund_satang>=0),
  frozen_cash_debit_satang INTEGER NOT NULL CHECK(frozen_cash_debit_satang>=0),
  frozen_wallet_debit_satang INTEGER NOT NULL CHECK(frozen_wallet_debit_satang>=0),
  original_net_satang INTEGER NOT NULL,
  retained_gross_satang INTEGER NOT NULL CHECK(retained_gross_satang>0),
  pending_neutralization_satang INTEGER NOT NULL CHECK(pending_neutralization_satang>=0),
  tax_withheld_satang INTEGER NOT NULL CHECK(tax_withheld_satang>=0),
  tax_exempt_reason TEXT,
  payout_amount_satang INTEGER NOT NULL CHECK(payout_amount_satang=retained_gross_satang-tax_withheld_satang),
  cash_payout_cap_satang INTEGER NOT NULL CHECK(cash_payout_cap_satang>=0 AND cash_payout_cap_satang<=payout_amount_satang),
  status TEXT NOT NULL DEFAULT 'prepared' CHECK(status IN ('prepared','released')),
  created_at INTEGER NOT NULL DEFAULT(unixepoch()),
  released_at INTEGER,
  CHECK(original_net_satang=retained_gross_satang+pending_neutralization_satang)
) STRICT;
CREATE TRIGGER immutable_stripe_cancellation_settlement BEFORE UPDATE OF payment_id,request_id,teacher_id,
  initial_cash_refund_satang,initial_wallet_refund_satang,frozen_cash_debit_satang,frozen_wallet_debit_satang,
  original_net_satang,retained_gross_satang,pending_neutralization_satang,tax_withheld_satang,
  tax_exempt_reason,payout_amount_satang,cash_payout_cap_satang ON stripe_cancellation_settlements
BEGIN SELECT RAISE(ABORT,'immutable_cancellation_settlement'); END;

CREATE VIEW stripe_cancellation_settlement_candidates AS
SELECT p.id AS payment_id,r.id AS request_id,p.teacher_id,p.net_amount_satang AS cash_net,
  p.wallet_payout_satang AS wallet_net,c.teacher_debit_satang AS cash_debit,
  coalesce(w.teacher_debit_satang,0) AS wallet_debit,r.cash_amount_satang AS cash_refund,r.wallet_amount_satang AS wallet_refund
FROM payments p JOIN bookings b ON b.id=p.booking_id JOIN stripe_refund_requests r ON r.payment_id=p.id
JOIN stripe_refund_teacher_adjustments c ON c.payment_id=p.id
LEFT JOIN stripe_wallet_refund_adjustments w ON w.request_id=r.id
WHERE p.payment_provider='stripe' AND p.status='paid' AND p.escrow_processed=1 AND b.status='cancelled'
  AND r.origin='cancellation' AND r.status='succeeded' AND p.tax_withheld_at IS NULL
  AND p.refund_amount_satang=r.cash_amount_satang AND r.cash_amount_satang<p.amount_satang
  AND c.bucket='pending' AND c.refunded_satang=r.cash_amount_satang
  AND (r.wallet_amount_satang=0 OR (w.bucket='pending' AND EXISTS(SELECT 1 FROM parent_wallet_transactions t
    WHERE t.idempotency_key='stripe-wallet-refund:'||r.id AND t.amount_satang=r.wallet_amount_satang)))
  AND NOT EXISTS(SELECT 1 FROM wallet_ledger l WHERE l.payment_id=p.id AND l.kind='escrow_release')
  AND NOT EXISTS(SELECT 1 FROM stripe_transfer_allocations a WHERE a.payment_id=p.id)
  AND NOT EXISTS(SELECT 1 FROM stripe_financial_holds h WHERE h.payment_id=p.id AND h.kind='dispute' AND h.resolved_at IS NULL)
  AND coalesce((SELECT sum(m.amount_satang) FROM stripe_dispute_balance_movements m WHERE m.booking_payment_id=p.id),0)>=0;
