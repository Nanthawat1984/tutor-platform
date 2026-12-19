ALTER TABLE teacher_profiles ADD COLUMN stripe_connect_account_id TEXT;
ALTER TABLE teacher_profiles ADD COLUMN stripe_connect_status TEXT;
ALTER TABLE teacher_profiles ADD COLUMN stripe_connect_transfers_status TEXT;
ALTER TABLE teacher_profiles ADD COLUMN stripe_connect_payouts_status TEXT;
ALTER TABLE teacher_profiles ADD COLUMN stripe_connect_updated_at INTEGER;
