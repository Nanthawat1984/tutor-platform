ALTER TABLE reviews ADD COLUMN booking_id TEXT REFERENCES bookings(id);
ALTER TABLE reviews ADD COLUMN parent_id TEXT REFERENCES accounts(id);
ALTER TABLE reviews ADD COLUMN comment TEXT;
ALTER TABLE reviews ADD COLUMN is_verified INTEGER NOT NULL DEFAULT 1 CHECK (is_verified IN (0, 1));
ALTER TABLE reviews ADD COLUMN reply TEXT;
ALTER TABLE reviews ADD COLUMN replied_at INTEGER;
ALTER TABLE reviews ADD COLUMN created_at INTEGER NOT NULL DEFAULT (unixepoch());
ALTER TABLE reviews ADD COLUMN updated_at INTEGER NOT NULL DEFAULT (unixepoch());

CREATE UNIQUE INDEX reviews_booking_parent_unique
  ON reviews (booking_id, parent_id)
  WHERE booking_id IS NOT NULL AND parent_id IS NOT NULL;
CREATE INDEX reviews_parent_idx ON reviews (parent_id, created_at DESC);
CREATE INDEX reviews_teacher_created_idx ON reviews (teacher_id, created_at DESC);

CREATE TABLE session_reports (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  course_id TEXT REFERENCES courses(id),
  course_title TEXT,
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  parent_id TEXT NOT NULL REFERENCES accounts(id),
  student_name TEXT,
  session_date TEXT NOT NULL CHECK (session_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  topics_covered TEXT,
  homework TEXT,
  score REAL CHECK (score IS NULL OR (score >= 0 AND score <= 100)),
  notes TEXT,
  ai_explanation TEXT,
  ai_practice_steps TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(ai_practice_steps) AND json_type(ai_practice_steps) = 'array'),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX session_reports_parent_date_idx ON session_reports (parent_id, session_date DESC);
CREATE INDEX session_reports_teacher_date_idx ON session_reports (teacher_id, session_date DESC);
