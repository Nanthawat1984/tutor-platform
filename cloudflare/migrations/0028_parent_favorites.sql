CREATE TABLE parent_favorites (
  parent_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  teacher_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (parent_id, teacher_id),
  CHECK (parent_id <> teacher_id)
) STRICT;

CREATE INDEX parent_favorites_teacher_idx ON parent_favorites (teacher_id, created_at DESC);
