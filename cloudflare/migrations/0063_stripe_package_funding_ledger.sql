CREATE TABLE stripe_package_funding_ledger (
  booking_id TEXT PRIMARY KEY NOT NULL REFERENCES bookings(id),
  purchase_id TEXT NOT NULL REFERENCES package_purchases(id),
  payment_id TEXT NOT NULL REFERENCES package_payment_records(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  amount_satang INTEGER NOT NULL CHECK(amount_satang>=0),
  created_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE INDEX stripe_package_funding_ledger_source_idx ON stripe_package_funding_ledger(payment_id,teacher_id);
