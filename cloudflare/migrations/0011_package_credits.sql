ALTER TABLE bookings ADD COLUMN package_purchase_id TEXT;
ALTER TABLE bookings ADD COLUMN paid_with_credit INTEGER NOT NULL DEFAULT 0 CHECK (paid_with_credit IN (0, 1));
ALTER TABLE bookings ADD COLUMN credit_released INTEGER NOT NULL DEFAULT 0 CHECK (credit_released IN (0, 1));

CREATE TABLE packages (
  id TEXT PRIMARY KEY NOT NULL,
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  course_id TEXT NOT NULL REFERENCES courses(id),
  title TEXT NOT NULL,
  sessions_total INTEGER NOT NULL CHECK (sessions_total > 0),
  price_satang INTEGER NOT NULL CHECK (price_satang >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  sold_count INTEGER NOT NULL DEFAULT 0 CHECK (sold_count >= 0)
) STRICT;

CREATE TABLE package_purchases (
  id TEXT PRIMARY KEY NOT NULL,
  package_id TEXT NOT NULL REFERENCES packages(id),
  parent_id TEXT NOT NULL REFERENCES accounts(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  course_id TEXT NOT NULL REFERENCES courses(id),
  sessions_total INTEGER NOT NULL CHECK (sessions_total > 0),
  sessions_used INTEGER NOT NULL DEFAULT 0 CHECK (sessions_used >= 0),
  sessions_remaining INTEGER NOT NULL CHECK (sessions_remaining >= 0),
  amount_satang INTEGER NOT NULL CHECK (amount_satang >= 0),
  net_amount_satang INTEGER NOT NULL CHECK (net_amount_satang >= 0 AND net_amount_satang <= amount_satang),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'depleted', 'cancelled', 'refunded')),
  payment_id TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (sessions_used + sessions_remaining <= sessions_total)
) STRICT;

CREATE INDEX package_purchases_parent_idx ON package_purchases (parent_id, status, created_at DESC);
CREATE INDEX package_purchases_course_idx ON package_purchases (course_id, parent_id, status);

CREATE TABLE package_credit_ledger (
  id TEXT PRIMARY KEY NOT NULL,
  purchase_id TEXT NOT NULL REFERENCES package_purchases(id),
  parent_id TEXT NOT NULL REFERENCES accounts(id),
  booking_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('purchase', 'consume', 'refund', 'expire')),
  sessions_delta INTEGER NOT NULL CHECK (sessions_delta <> 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (purchase_id, booking_id, kind)
) STRICT;
