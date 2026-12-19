CREATE TABLE stripe_package_refund_adjustments (
  payment_id TEXT PRIMARY KEY NOT NULL REFERENCES package_payment_records(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  refunded_satang INTEGER NOT NULL CHECK(refunded_satang>0),
  pending_debit_satang INTEGER NOT NULL CHECK(pending_debit_satang>=0),
  available_debit_satang INTEGER NOT NULL CHECK(available_debit_satang>=0),
  updated_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE INDEX stripe_package_refund_adjustments_teacher_idx ON stripe_package_refund_adjustments(teacher_id);
