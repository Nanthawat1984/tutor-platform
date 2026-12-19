CREATE TABLE coupons (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (code = upper(code) AND length(code) BETWEEN 3 AND 32),
  kind TEXT NOT NULL CHECK (kind IN ('percent', 'fixed')),
  value REAL NOT NULL CHECK (value > 0),
  max_discount_baht REAL CHECK (max_discount_baht IS NULL OR max_discount_baht > 0),
  min_amount_baht REAL CHECK (min_amount_baht IS NULL OR min_amount_baht > 0),
  usage_limit INTEGER CHECK (usage_limit IS NULL OR usage_limit > 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  scope TEXT NOT NULL DEFAULT 'general' CHECK (scope IN ('general', 'first_booking')),
  owner_id TEXT REFERENCES accounts(id),
  expires_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE UNIQUE INDEX coupons_first_booking_owner_idx
  ON coupons (owner_id) WHERE scope = 'first_booking' AND owner_id IS NOT NULL;
CREATE INDEX coupons_active_scope_idx ON coupons (is_active, scope, expires_at);

CREATE TABLE referrals (
  id TEXT PRIMARY KEY NOT NULL,
  referrer_id TEXT NOT NULL REFERENCES accounts(id),
  referrer_code TEXT NOT NULL,
  referred_uid TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  referred_email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'rewarded')),
  reward_amount_satang INTEGER NOT NULL DEFAULT 10000 CHECK (reward_amount_satang > 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  rewarded_at INTEGER
) STRICT;

CREATE INDEX referrals_referrer_created_idx ON referrals (referrer_id, created_at DESC);

CREATE TABLE coupon_redemptions (
  idempotency_key TEXT PRIMARY KEY NOT NULL,
  coupon_id TEXT NOT NULL REFERENCES coupons(id),
  parent_id TEXT NOT NULL REFERENCES accounts(id),
  payment_id TEXT UNIQUE REFERENCES payments(id),
  package_purchase_id TEXT UNIQUE REFERENCES package_purchases(id),
  discount_amount_satang INTEGER NOT NULL CHECK (discount_amount_satang >= 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK ((payment_id IS NULL) <> (package_purchase_id IS NULL))
) STRICT;

ALTER TABLE payments ADD COLUMN coupon_id TEXT REFERENCES coupons(id);
ALTER TABLE payments ADD COLUMN coupon_code TEXT;
ALTER TABLE payments ADD COLUMN discount_amount_satang INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount_satang >= 0);
ALTER TABLE payments ADD COLUMN coupon_consumed INTEGER NOT NULL DEFAULT 0 CHECK (coupon_consumed IN (0, 1));

ALTER TABLE package_purchases ADD COLUMN coupon_id TEXT REFERENCES coupons(id);
ALTER TABLE package_purchases ADD COLUMN coupon_code TEXT;
ALTER TABLE package_purchases ADD COLUMN discount_amount_satang INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount_satang >= 0);
