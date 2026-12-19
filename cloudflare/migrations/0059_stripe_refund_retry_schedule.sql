ALTER TABLE stripe_refund_requests ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stripe_refund_requests ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0;
CREATE INDEX stripe_refund_requests_due_idx ON stripe_refund_requests(status,next_attempt_at,created_at);
CREATE TRIGGER immutable_stripe_refund_request BEFORE UPDATE OF
  payment_id,requested_by,cash_amount_satang,wallet_amount_satang ON stripe_refund_requests
BEGIN SELECT RAISE(ABORT,'immutable_stripe_refund_request'); END;
