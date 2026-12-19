-- Additive retry ownership for webhook delivery. Apply before deploying the handler.
ALTER TABLE stripe_events ADD COLUMN lease_token TEXT;
ALTER TABLE stripe_events ADD COLUMN lease_expires_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stripe_events ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
