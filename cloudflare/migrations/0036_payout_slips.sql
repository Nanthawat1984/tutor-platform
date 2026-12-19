ALTER TABLE payouts ADD COLUMN slip_object_key TEXT;
ALTER TABLE payouts ADD COLUMN slip_content_type TEXT;
ALTER TABLE payouts ADD COLUMN slip_file_name TEXT;
ALTER TABLE payouts ADD COLUMN slip_uploaded_at INTEGER;
