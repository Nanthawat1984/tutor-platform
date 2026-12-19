CREATE TABLE teacher_review_documents (
  teacher_id TEXT NOT NULL REFERENCES teacher_profiles(account_id),
  kind TEXT NOT NULL CHECK (kind IN ('id_card', 'bank_book')),
  object_key TEXT NOT NULL UNIQUE CHECK (length(object_key) > 0),
  PRIMARY KEY (teacher_id, kind)
) STRICT;

CREATE TABLE teacher_review_events (
  id TEXT PRIMARY KEY NOT NULL,
  teacher_id TEXT NOT NULL REFERENCES teacher_profiles(account_id),
  reviewer_id TEXT NOT NULL REFERENCES accounts(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  note TEXT CHECK (length(note) <= 2000),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX teacher_review_events_teacher_idx ON teacher_review_events (teacher_id, created_at DESC);

CREATE TRIGGER apply_teacher_review
AFTER INSERT ON teacher_review_events
BEGIN
  UPDATE teacher_profiles
  SET is_approved = (NEW.decision = 'approved'), updated_at = NEW.created_at
  WHERE account_id = NEW.teacher_id;
END;
