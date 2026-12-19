CREATE TABLE stripe_package_unfulfillable_captures (
  payment_id TEXT PRIMARY KEY NOT NULL REFERENCES package_payment_records(id),
  intent_id TEXT NOT NULL UNIQUE,
  amount_satang INTEGER NOT NULL CHECK(amount_satang>0),
  created_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;

CREATE TABLE stripe_package_refund_requests (
  id TEXT PRIMARY KEY NOT NULL,
  payment_id TEXT NOT NULL UNIQUE REFERENCES package_payment_records(id),
  requested_by TEXT NOT NULL REFERENCES accounts(id),
  cash_amount_satang INTEGER NOT NULL CHECK(cash_amount_satang>0),
  wallet_amount_satang INTEGER NOT NULL DEFAULT 0 CHECK(wallet_amount_satang=0),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','submitted','succeeded','failed')),
  refund_id TEXT UNIQUE,
  first_attempt_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT(unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE INDEX stripe_package_refund_requests_due_idx ON stripe_package_refund_requests(status,next_attempt_at,created_at);
CREATE TRIGGER immutable_stripe_package_refund_request BEFORE UPDATE OF
  payment_id,requested_by,cash_amount_satang,wallet_amount_satang ON stripe_package_refund_requests
BEGIN SELECT RAISE(ABORT,'immutable_stripe_refund_request'); END;

CREATE TRIGGER finalize_unfulfillable_package_refund AFTER INSERT ON stripe_package_financial_observations
WHEN NEW.kind='refund' AND EXISTS(SELECT 1 FROM stripe_package_unfulfillable_captures c
  WHERE c.payment_id=NEW.payment_id AND c.amount_satang=NEW.amount_satang)
BEGIN
  UPDATE package_payment_records SET status='refunded',updated_at=unixepoch() WHERE id=NEW.payment_id;
END;

CREATE TRIGGER prevent_unfulfillable_package_activation BEFORE UPDATE OF status ON package_purchases
WHEN NEW.status='active' AND EXISTS(SELECT 1 FROM stripe_package_unfulfillable_captures c
  JOIN package_payment_records p ON p.id=c.payment_id WHERE p.purchase_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'unfulfillable_package_capture'); END;
