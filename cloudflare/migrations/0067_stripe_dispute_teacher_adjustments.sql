CREATE TABLE stripe_dispute_teacher_adjustments (
  id TEXT PRIMARY KEY NOT NULL,
  booking_payment_id TEXT UNIQUE REFERENCES payments(id),
  package_payment_id TEXT UNIQUE REFERENCES package_payment_records(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  principal_loss_satang INTEGER NOT NULL CHECK(principal_loss_satang>=0),
  refund_satang INTEGER NOT NULL CHECK(refund_satang>=0),
  pending_debit_satang INTEGER NOT NULL CHECK(pending_debit_satang>=0),
  available_debit_satang INTEGER NOT NULL CHECK(available_debit_satang>=0),
  updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
  CHECK((booking_payment_id IS NOT NULL)+(package_payment_id IS NOT NULL)=1)
) STRICT;
CREATE INDEX stripe_dispute_teacher_adjustments_balance_idx ON stripe_dispute_teacher_adjustments(teacher_id);
