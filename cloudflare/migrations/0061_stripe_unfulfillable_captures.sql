CREATE TABLE stripe_unfulfillable_captures (
  payment_id TEXT PRIMARY KEY NOT NULL REFERENCES payments(id),
  intent_id TEXT NOT NULL UNIQUE,
  amount_satang INTEGER NOT NULL CHECK(amount_satang>0),
  created_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE TRIGGER finalize_unfulfillable_capture_refund AFTER INSERT ON stripe_financial_observations
WHEN NEW.kind='refund' AND EXISTS(SELECT 1 FROM stripe_unfulfillable_captures c
  WHERE c.payment_id=NEW.payment_id AND c.amount_satang=NEW.amount_satang)
BEGIN
  UPDATE payments SET status='refunded',updated_at=unixepoch() WHERE id=NEW.payment_id;
END;
