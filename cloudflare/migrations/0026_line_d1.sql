ALTER TABLE accounts ADD COLUMN line_user_id TEXT;
ALTER TABLE accounts ADD COLUMN line_notification_enabled INTEGER NOT NULL DEFAULT 0 CHECK (line_notification_enabled IN (0, 1));
ALTER TABLE accounts ADD COLUMN line_linked_at INTEGER;
CREATE UNIQUE INDEX accounts_line_user_unique ON accounts (line_user_id) WHERE line_user_id IS NOT NULL;

CREATE TABLE line_outbox (
  id TEXT PRIMARY KEY NOT NULL,
  recipient_id TEXT NOT NULL REFERENCES accounts(id),
  line_user_id TEXT,
  event_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  messages_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'skipped', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  next_attempt_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  sent_at INTEGER,
  UNIQUE (recipient_id, event_type, entity_id)
) STRICT;

CREATE INDEX line_outbox_pending_idx ON line_outbox (status, next_attempt_at, created_at);
