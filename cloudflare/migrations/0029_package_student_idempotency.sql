ALTER TABLE package_purchases ADD COLUMN student_id TEXT REFERENCES students(id);
ALTER TABLE package_purchases ADD COLUMN idempotency_key TEXT;

CREATE UNIQUE INDEX package_purchases_idempotency_key_uq
  ON package_purchases (idempotency_key);
CREATE UNIQUE INDEX package_purchases_active_student_uq
  ON package_purchases (package_id, parent_id, student_id)
  WHERE status = 'active' AND sessions_remaining > 0 AND student_id IS NOT NULL;
CREATE INDEX package_purchases_teacher_status_idx
  ON package_purchases (teacher_id, status, created_at DESC);
