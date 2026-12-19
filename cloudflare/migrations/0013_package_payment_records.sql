CREATE TABLE package_payment_records (
  id TEXT PRIMARY KEY NOT NULL,
  purchase_id TEXT NOT NULL REFERENCES package_purchases(id),
  parent_id TEXT NOT NULL REFERENCES accounts(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  amount_satang INTEGER NOT NULL CHECK (amount_satang >= 0),
  platform_fee_satang INTEGER NOT NULL CHECK (platform_fee_satang >= 0 AND platform_fee_satang <= amount_satang),
  net_amount_satang INTEGER NOT NULL CHECK (net_amount_satang = amount_satang - platform_fee_satang),
  method TEXT NOT NULL CHECK (method IN ('stripe_checkout', 'promptpay', 'credit_card', 'truemoney', 'bank_transfer')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'awaiting_review', 'paid', 'failed', 'refunded', 'cancelled')),
  idempotency_key TEXT NOT NULL UNIQUE,
  provider_ref TEXT UNIQUE,
  paid_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX package_payment_records_parent_idx ON package_payment_records (parent_id, created_at DESC);
