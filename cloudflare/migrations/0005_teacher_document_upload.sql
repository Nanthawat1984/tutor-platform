ALTER TABLE teacher_review_documents ADD COLUMN uploaded_at INTEGER;

CREATE TRIGGER reset_teacher_review_after_upload
AFTER UPDATE OF object_key ON teacher_review_documents
WHEN OLD.object_key <> NEW.object_key
BEGIN
  UPDATE teacher_profiles SET is_approved = 0, updated_at = unixepoch()
  WHERE account_id = NEW.teacher_id;
END;
