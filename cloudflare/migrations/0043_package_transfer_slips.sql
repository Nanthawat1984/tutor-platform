ALTER TABLE package_payment_records ADD COLUMN slip_object_key TEXT;
ALTER TABLE package_payment_records ADD COLUMN reviewed_by TEXT REFERENCES accounts(id);
ALTER TABLE package_payment_records ADD COLUMN reviewed_at INTEGER;
ALTER TABLE package_payment_records ADD COLUMN review_note TEXT;

CREATE INDEX package_payment_review_idx
  ON package_payment_records (status, method, created_at DESC);

CREATE TABLE package_payment_review_events (
  id TEXT PRIMARY KEY NOT NULL,
  payment_id TEXT NOT NULL REFERENCES package_payment_records(id),
  reviewer_id TEXT NOT NULL REFERENCES accounts(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  note TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
