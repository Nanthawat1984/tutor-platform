CREATE TABLE conversations (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT NOT NULL REFERENCES accounts(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  context_label TEXT,
  parent_name TEXT NOT NULL,
  teacher_name TEXT NOT NULL,
  parent_photo_url TEXT,
  teacher_photo_url TEXT,
  last_message_type TEXT NOT NULL DEFAULT 'text' CHECK (last_message_type IN ('text', 'audio')),
  last_message_text TEXT NOT NULL DEFAULT '',
  last_message_at INTEGER,
  last_sender_id TEXT REFERENCES accounts(id),
  unread_parent INTEGER NOT NULL DEFAULT 0 CHECK (unread_parent >= 0),
  unread_teacher INTEGER NOT NULL DEFAULT 0 CHECK (unread_teacher >= 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (parent_id, teacher_id)
) STRICT;

CREATE INDEX conversations_parent_idx ON conversations (parent_id, updated_at DESC);
CREATE INDEX conversations_teacher_idx ON conversations (teacher_id, updated_at DESC);

CREATE TABLE conversation_messages (
  id TEXT PRIMARY KEY NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES accounts(id),
  sender_role TEXT NOT NULL CHECK (sender_role IN ('parent', 'teacher')),
  type TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text', 'audio')),
  text TEXT NOT NULL DEFAULT '',
  audio_json TEXT,
  client_msg_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (conversation_id, client_msg_id)
) STRICT;

CREATE INDEX conversation_messages_history_idx ON conversation_messages (conversation_id, created_at DESC);
CREATE INDEX conversation_messages_sender_idx ON conversation_messages (sender_id, created_at DESC);
