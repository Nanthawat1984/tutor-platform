CREATE TABLE stripe_wallet_refund_adjustments (
  request_id TEXT PRIMARY KEY NOT NULL REFERENCES stripe_refund_requests(id),
  payment_id TEXT NOT NULL REFERENCES payments(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  bucket TEXT NOT NULL CHECK(bucket IN ('pending','available')),
  teacher_debit_satang INTEGER NOT NULL CHECK(teacher_debit_satang>=0),
  created_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE INDEX stripe_wallet_refund_adjustments_teacher_idx ON stripe_wallet_refund_adjustments(teacher_id,bucket);

CREATE TRIGGER block_refund_request_escrow_release BEFORE INSERT ON wallet_ledger
WHEN NEW.kind='escrow_release' AND EXISTS(SELECT 1 FROM stripe_refund_requests r WHERE r.payment_id=NEW.payment_id)
BEGIN SELECT RAISE(ABORT,'stripe_refund_reconciliation_required'); END;
