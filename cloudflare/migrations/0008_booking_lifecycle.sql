ALTER TABLE payments ADD COLUMN refund_amount_satang INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN refund_destination TEXT;
ALTER TABLE bookings ADD COLUMN cancel_reason TEXT;
ALTER TABLE bookings ADD COLUMN dispute_status TEXT NOT NULL DEFAULT 'none' CHECK (dispute_status IN ('none', 'open', 'resolved'));
ALTER TABLE bookings ADD COLUMN dispute_reason TEXT;
ALTER TABLE bookings ADD COLUMN dispute_note TEXT;
ALTER TABLE bookings ADD COLUMN dispute_filed_by TEXT;
ALTER TABLE bookings ADD COLUMN dispute_created_at INTEGER;

CREATE TABLE parent_wallet_ledger (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT NOT NULL REFERENCES accounts(id),
  payment_id TEXT NOT NULL REFERENCES payments(id),
  kind TEXT NOT NULL CHECK (kind IN ('refund', 'credit')),
  amount_satang INTEGER NOT NULL CHECK (amount_satang > 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (payment_id, kind)
) STRICT;

CREATE INDEX parent_wallet_ledger_parent_idx ON parent_wallet_ledger (parent_id, created_at DESC);
