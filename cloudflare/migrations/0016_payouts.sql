ALTER TABLE teacher_profiles ADD COLUMN kyc_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE teacher_profiles ADD COLUMN payout_bank_name TEXT;
ALTER TABLE teacher_profiles ADD COLUMN payout_account_name TEXT;
ALTER TABLE teacher_profiles ADD COLUMN payout_account_number TEXT;

CREATE TABLE payouts (
  id TEXT PRIMARY KEY NOT NULL,
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  amount_satang INTEGER NOT NULL CHECK (amount_satang > 0),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'processing', 'paid', 'rejected')),
  bank_name TEXT NOT NULL,
  account_name TEXT NOT NULL,
  account_number TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  paid_at INTEGER
) STRICT;

CREATE INDEX payouts_teacher_idx ON payouts (teacher_id, created_at DESC);

CREATE TABLE teacher_payout_ledger (
  id TEXT PRIMARY KEY NOT NULL,
  payout_id TEXT NOT NULL REFERENCES payouts(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  amount_satang INTEGER NOT NULL CHECK (amount_satang > 0),
  kind TEXT NOT NULL CHECK (kind IN ('hold', 'release')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (payout_id, kind)
) STRICT;
