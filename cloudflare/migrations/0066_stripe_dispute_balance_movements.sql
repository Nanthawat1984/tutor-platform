CREATE TABLE stripe_dispute_balance_movements (
  transaction_id TEXT PRIMARY KEY NOT NULL,
  dispute_id TEXT NOT NULL,
  booking_payment_id TEXT REFERENCES payments(id),
  package_payment_id TEXT REFERENCES package_payment_records(id),
  amount_satang INTEGER NOT NULL,
  fee_satang INTEGER NOT NULL,
  net_satang INTEGER NOT NULL CHECK(net_satang=amount_satang-fee_satang),
  event_id TEXT NOT NULL REFERENCES stripe_events(id),
  created_at INTEGER NOT NULL DEFAULT(unixepoch()),
  CHECK((booking_payment_id IS NOT NULL)+(package_payment_id IS NOT NULL)=1)
) STRICT;
CREATE INDEX stripe_dispute_balance_booking_idx ON stripe_dispute_balance_movements(booking_payment_id);
CREATE INDEX stripe_dispute_balance_package_idx ON stripe_dispute_balance_movements(package_payment_id);
