-- Cumulative deductions supplement (never rewrite) the original escrow ledger.
CREATE TABLE stripe_refund_teacher_adjustments (
  payment_id TEXT PRIMARY KEY NOT NULL REFERENCES payments(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  bucket TEXT NOT NULL CHECK (bucket IN ('pending','available')),
  refunded_satang INTEGER NOT NULL CHECK (refunded_satang > 0),
  teacher_debit_satang INTEGER NOT NULL CHECK (teacher_debit_satang >= 0),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX stripe_refund_teacher_adjustments_balance_idx
  ON stripe_refund_teacher_adjustments(teacher_id,bucket);
