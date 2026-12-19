ALTER TABLE payments ADD COLUMN slip_object_key TEXT;
ALTER TABLE payments ADD COLUMN reviewed_by TEXT;
ALTER TABLE payments ADD COLUMN reviewed_at INTEGER;
ALTER TABLE payments ADD COLUMN review_note TEXT;

CREATE INDEX payments_review_idx ON payments (status, method, created_at DESC);

CREATE TABLE payment_review_events (
  id TEXT PRIMARY KEY NOT NULL,
  payment_id TEXT NOT NULL REFERENCES payments(id),
  reviewer_id TEXT NOT NULL REFERENCES accounts(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  note TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
