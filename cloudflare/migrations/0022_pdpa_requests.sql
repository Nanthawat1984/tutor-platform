CREATE TABLE deletion_requests (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  email_snapshot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected', 'fulfilled')),
  note TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX deletion_requests_account_idx ON deletion_requests (account_id, created_at DESC);
CREATE UNIQUE INDEX deletion_requests_active_unique ON deletion_requests (account_id)
  WHERE status IN ('requested', 'approved');
