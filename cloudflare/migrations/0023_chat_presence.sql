CREATE TABLE conversation_presence (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  typing INTEGER NOT NULL DEFAULT 0 CHECK (typing IN (0, 1)),
  last_seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_read_at INTEGER,
  PRIMARY KEY (conversation_id, user_id)
) STRICT;

CREATE INDEX conversation_presence_seen_idx ON conversation_presence (conversation_id, last_seen_at DESC);
