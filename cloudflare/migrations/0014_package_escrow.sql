ALTER TABLE package_purchases ADD COLUMN released_sessions INTEGER NOT NULL DEFAULT 0;
ALTER TABLE package_purchases ADD COLUMN released_net_satang INTEGER NOT NULL DEFAULT 0;
ALTER TABLE package_purchases ADD COLUMN tax_withheld_satang INTEGER NOT NULL DEFAULT 0;

CREATE TABLE package_escrow_ledger (
  id TEXT PRIMARY KEY NOT NULL,
  purchase_id TEXT NOT NULL REFERENCES package_purchases(id),
  booking_id TEXT NOT NULL REFERENCES bookings(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  amount_satang INTEGER NOT NULL CHECK (amount_satang <> 0),
  bucket TEXT NOT NULL CHECK (bucket IN ('pending', 'available')),
  kind TEXT NOT NULL CHECK (kind IN ('hold', 'release')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (booking_id, kind, bucket)
) STRICT;
