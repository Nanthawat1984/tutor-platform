DROP TRIGGER IF EXISTS apply_teacher_review;
CREATE TRIGGER apply_teacher_review
AFTER INSERT ON teacher_review_events
BEGIN
  UPDATE teacher_profiles
  SET is_approved = (NEW.decision = 'approved'),
    kyc_status = CASE WHEN NEW.decision = 'approved' THEN 'verified' ELSE 'rejected' END,
    updated_at = NEW.created_at
  WHERE account_id = NEW.teacher_id;
END;

DROP TRIGGER IF EXISTS reset_teacher_review_after_upload;
CREATE TRIGGER reset_teacher_review_after_upload
AFTER UPDATE OF object_key ON teacher_review_documents
WHEN OLD.object_key <> NEW.object_key
BEGIN
  UPDATE teacher_profiles
  SET is_approved = 0, kyc_status = 'pending', updated_at = unixepoch()
  WHERE account_id = NEW.teacher_id;
END;

CREATE TRIGGER reset_teacher_review_after_insert
AFTER INSERT ON teacher_review_documents
BEGIN
  UPDATE teacher_profiles
  SET is_approved = 0, kyc_status = 'pending', updated_at = NEW.uploaded_at
  WHERE account_id = NEW.teacher_id;
END;
