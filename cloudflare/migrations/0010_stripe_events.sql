CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('processing', 'processed')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  processed_at INTEGER
) STRICT;
