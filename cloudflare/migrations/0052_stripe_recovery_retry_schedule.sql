ALTER TABLE stripe_transfer_recoveries ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stripe_transfer_recoveries ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0;
CREATE INDEX stripe_transfer_recoveries_due_idx ON stripe_transfer_recoveries(status,next_attempt_at,created_at);
