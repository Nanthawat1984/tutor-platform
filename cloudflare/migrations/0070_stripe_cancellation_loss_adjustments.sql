CREATE TABLE stripe_cancellation_loss_adjustments (
  payment_id TEXT PRIMARY KEY NOT NULL REFERENCES stripe_cancellation_settlements(payment_id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  observed_cash_refund_satang INTEGER NOT NULL CHECK(observed_cash_refund_satang>=0),
  observed_principal_loss_satang INTEGER NOT NULL CHECK(observed_principal_loss_satang>=0),
  refund_debit_satang INTEGER NOT NULL CHECK(refund_debit_satang>=0),
  dispute_debit_satang INTEGER NOT NULL CHECK(dispute_debit_satang>=0),
  updated_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE INDEX stripe_cancellation_loss_adjustments_teacher_idx ON stripe_cancellation_loss_adjustments(teacher_id);
