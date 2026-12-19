CREATE TABLE stripe_sandbox_connection_checks (
  event_id TEXT PRIMARY KEY NOT NULL REFERENCES stripe_events(id),
  probe_id TEXT NOT NULL UNIQUE,
  customer_id TEXT NOT NULL UNIQUE,
  expected_account_id TEXT NOT NULL,
  verified_account_id TEXT NOT NULL,
  livemode INTEGER NOT NULL CHECK(livemode=0),
  verified_at INTEGER NOT NULL DEFAULT(unixepoch()),
  CHECK(expected_account_id=verified_account_id)
) STRICT;
CREATE TRIGGER immutable_stripe_connection_check BEFORE UPDATE ON stripe_sandbox_connection_checks
BEGIN SELECT RAISE(ABORT,'immutable_stripe_connection_check'); END;
