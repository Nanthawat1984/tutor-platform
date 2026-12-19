ALTER TABLE teacher_profiles ADD COLUMN is_approved INTEGER NOT NULL DEFAULT 0 CHECK (is_approved IN (0, 1));
ALTER TABLE teacher_profiles ADD COLUMN bio TEXT;
ALTER TABLE teacher_profiles ADD COLUMN education TEXT;
ALTER TABLE teacher_profiles ADD COLUMN photo_url TEXT;
ALTER TABLE teacher_profiles ADD COLUMN experience_years INTEGER NOT NULL DEFAULT 0 CHECK (experience_years >= 0);
ALTER TABLE teacher_profiles ADD COLUMN teaching_style TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(teaching_style) AND json_type(teaching_style) = 'array');
ALTER TABLE teacher_profiles ADD COLUMN updated_at INTEGER;
ALTER TABLE reviews ADD COLUMN rating INTEGER CHECK (rating BETWEEN 1 AND 5);

CREATE TABLE courses (
  id TEXT PRIMARY KEY NOT NULL,
  teacher_id TEXT NOT NULL REFERENCES teacher_profiles(account_id),
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT,
  level TEXT NOT NULL,
  format TEXT NOT NULL,
  price_satang INTEGER NOT NULL CHECK (price_satang >= 0),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  district TEXT,
  province TEXT,
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1))
) STRICT;

CREATE INDEX courses_teacher_idx ON courses (teacher_id, is_active, id);
CREATE INDEX courses_subject_idx ON courses (subject_id);

CREATE VIEW public_tutor_accounts AS
SELECT p.*, a.display_name
FROM teacher_profiles AS p
JOIN accounts AS a ON a.id = p.account_id
WHERE p.is_active = 1 AND p.is_approved = 1
  AND a.role = 'teacher' AND a.disabled_at IS NULL
  AND EXISTS (SELECT 1 FROM courses AS c WHERE c.teacher_id = p.account_id AND c.is_active = 1);
