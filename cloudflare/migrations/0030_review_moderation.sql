ALTER TABLE reviews ADD COLUMN moderated_by TEXT REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE reviews ADD COLUMN moderated_at INTEGER;

CREATE INDEX reviews_visibility_created_idx ON reviews (is_visible, created_at DESC, id DESC);
