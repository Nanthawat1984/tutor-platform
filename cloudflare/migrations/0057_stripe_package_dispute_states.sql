CREATE TABLE stripe_package_dispute_states (
  id TEXT PRIMARY KEY NOT NULL,
  payment_id TEXT NOT NULL REFERENCES package_payment_records(id),
  status TEXT NOT NULL,
  amount_satang INTEGER NOT NULL CHECK(amount_satang > 0),
  event_created INTEGER NOT NULL,
  event_id TEXT NOT NULL REFERENCES stripe_events(id),
  funds_reinstated INTEGER NOT NULL DEFAULT 0 CHECK(funds_reinstated IN (0,1)),
  updated_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE INDEX stripe_package_dispute_states_payment_idx ON stripe_package_dispute_states(payment_id,status);
