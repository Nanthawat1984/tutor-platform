CREATE TABLE stripe_refund_requests (
  id TEXT PRIMARY KEY NOT NULL,
  payment_id TEXT NOT NULL UNIQUE REFERENCES payments(id),
  requested_by TEXT NOT NULL REFERENCES accounts(id),
  cash_amount_satang INTEGER NOT NULL CHECK(cash_amount_satang>0),
  wallet_amount_satang INTEGER NOT NULL CHECK(wallet_amount_satang>=0),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','submitted','succeeded','failed')),
  refund_id TEXT UNIQUE,
  first_attempt_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT(unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE INDEX stripe_refund_requests_status_idx ON stripe_refund_requests(status,created_at);

CREATE TRIGGER block_pending_stripe_refund_payout BEFORE INSERT ON payouts
WHEN EXISTS(SELECT 1 FROM stripe_refund_requests r JOIN payments p ON p.id=r.payment_id
  WHERE p.teacher_id=NEW.teacher_id AND (r.status<>'succeeded' OR p.refund_amount_satang<r.cash_amount_satang OR (r.wallet_amount_satang>0 AND NOT EXISTS(SELECT 1 FROM stripe_wallet_refund_adjustments w WHERE w.request_id=r.id))))
BEGIN SELECT RAISE(ABORT,'stripe_refund_pending'); END;
CREATE TRIGGER block_pending_stripe_refund_paid BEFORE UPDATE OF status ON payouts
WHEN NEW.status='paid' AND EXISTS(SELECT 1 FROM stripe_refund_requests r JOIN payments p ON p.id=r.payment_id
  WHERE p.teacher_id=NEW.teacher_id AND (r.status<>'succeeded' OR p.refund_amount_satang<r.cash_amount_satang OR (r.wallet_amount_satang>0 AND NOT EXISTS(SELECT 1 FROM stripe_wallet_refund_adjustments w WHERE w.request_id=r.id))))
BEGIN SELECT RAISE(ABORT,'stripe_refund_pending'); END;
CREATE TRIGGER block_pending_stripe_refund_allocation BEFORE INSERT ON stripe_transfer_allocations
WHEN EXISTS(SELECT 1 FROM stripe_refund_requests r JOIN payments p ON p.id=r.payment_id
  JOIN payouts po ON po.teacher_id=p.teacher_id WHERE po.id=NEW.payout_id AND (r.status<>'succeeded' OR p.refund_amount_satang<r.cash_amount_satang OR (r.wallet_amount_satang>0 AND NOT EXISTS(SELECT 1 FROM stripe_wallet_refund_adjustments w WHERE w.request_id=r.id))))
BEGIN SELECT RAISE(ABORT,'stripe_refund_pending'); END;
