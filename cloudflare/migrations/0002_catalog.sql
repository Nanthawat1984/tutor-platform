CREATE TABLE teacher_profiles (
  account_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1))
) STRICT;

CREATE TABLE subjects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1))
) STRICT;

CREATE TABLE reviews (
  id TEXT PRIMARY KEY NOT NULL,
  teacher_id TEXT NOT NULL REFERENCES teacher_profiles(account_id),
  is_visible INTEGER NOT NULL DEFAULT 0 CHECK (is_visible IN (0, 1))
) STRICT;

CREATE INDEX teacher_profiles_active_idx ON teacher_profiles (account_id) WHERE is_active = 1;
CREATE INDEX subjects_active_idx ON subjects (id) WHERE is_active = 1;
CREATE INDEX reviews_visible_idx ON reviews (id) WHERE is_visible = 1;
CREATE INDEX reviews_teacher_idx ON reviews (teacher_id);
