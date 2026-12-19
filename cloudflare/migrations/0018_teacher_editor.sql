INSERT OR IGNORE INTO subjects (id, name, is_active) VALUES
  ('math', 'คณิตศาสตร์', 1),
  ('science', 'วิทยาศาสตร์', 1),
  ('english', 'ภาษาอังกฤษ', 1),
  ('thai', 'ภาษาไทย', 1),
  ('social', 'สังคมศึกษา', 1),
  ('physics', 'ฟิสิกส์', 1),
  ('chemistry', 'เคมี', 1),
  ('biology', 'ชีววิทยา', 1),
  ('chinese', 'ภาษาจีน', 1),
  ('japanese', 'ภาษาญี่ปุ่น', 1),
  ('computer', 'คอมพิวเตอร์', 1),
  ('music', 'ดนตรี', 1),
  ('art', 'ศิลปะ', 1);

ALTER TABLE courses ADD COLUMN max_students INTEGER NOT NULL DEFAULT 1 CHECK (max_students BETWEEN 1 AND 50);
ALTER TABLE courses ADD COLUMN updated_at INTEGER;

INSERT OR IGNORE INTO teacher_profiles (account_id, is_active, is_approved)
SELECT id, 1, 0 FROM accounts WHERE role = 'teacher';

CREATE TRIGGER create_teacher_profile_after_account
AFTER INSERT ON accounts
WHEN NEW.role = 'teacher'
BEGIN
  INSERT OR IGNORE INTO teacher_profiles (account_id, is_active, is_approved)
  VALUES (NEW.id, 1, 0);
END;
