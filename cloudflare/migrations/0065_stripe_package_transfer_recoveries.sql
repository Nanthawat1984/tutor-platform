CREATE TABLE stripe_package_transfer_recoveries (
  id TEXT PRIMARY KEY NOT NULL,
  allocation_id TEXT NOT NULL REFERENCES stripe_package_transfer_allocations(id),
  event_id TEXT NOT NULL REFERENCES stripe_events(id),
  amount_satang INTEGER NOT NULL CHECK(amount_satang>0),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','recovered')),
  reversal_id TEXT UNIQUE,
  first_attempt_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT(unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
  UNIQUE(allocation_id,event_id)
) STRICT;
CREATE INDEX stripe_package_recoveries_due_idx ON stripe_package_transfer_recoveries(status,next_attempt_at,created_at);
CREATE TRIGGER immutable_stripe_package_recovery BEFORE UPDATE OF allocation_id,event_id,amount_satang ON stripe_package_transfer_recoveries
BEGIN SELECT RAISE(ABORT,'immutable_stripe_transfer_recovery'); END;
CREATE TRIGGER validate_stripe_package_recovery BEFORE INSERT ON stripe_package_transfer_recoveries
WHEN NOT EXISTS(SELECT 1 FROM stripe_package_transfer_allocations a WHERE a.id=NEW.allocation_id AND a.status='sent'
  AND a.transfer_id IS NOT NULL AND NEW.amount_satang+coalesce((SELECT sum(r.amount_satang)
    FROM stripe_package_transfer_recoveries r WHERE r.allocation_id=a.id),0)<=a.amount_satang)
BEGIN SELECT RAISE(ABORT,'invalid_stripe_recovery_reservation'); END;

CREATE VIEW stripe_all_recovery_jobs AS
  SELECT r.id,r.status,r.next_attempt_at,r.created_at,r.first_attempt_at,a.livemode,'booking' AS kind
    FROM stripe_transfer_recoveries r JOIN stripe_transfer_allocations a ON a.id=r.allocation_id
  UNION ALL SELECT r.id,r.status,r.next_attempt_at,r.created_at,r.first_attempt_at,a.livemode,'package' AS kind
    FROM stripe_package_transfer_recoveries r JOIN stripe_package_transfer_allocations a ON a.id=r.allocation_id;
