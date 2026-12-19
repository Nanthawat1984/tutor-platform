CREATE TABLE teacher_tax_profiles (
  teacher_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  tax_id TEXT CHECK (tax_id IS NULL OR (length(tax_id) = 13 AND tax_id NOT GLOB '*[^0-9]*')),
  tax_address TEXT,
  tax_addr_no TEXT,
  tax_subdistrict TEXT,
  tax_district TEXT,
  tax_province TEXT,
  tax_postcode TEXT CHECK (tax_postcode IS NULL OR (length(tax_postcode) = 5 AND tax_postcode NOT GLOB '*[^0-9]*')),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE company_profile (
  id TEXT PRIMARY KEY NOT NULL CHECK (id = 'company'),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  tax_id TEXT CHECK (tax_id IS NULL OR (length(tax_id) = 13 AND tax_id NOT GLOB '*[^0-9]*')),
  address TEXT,
  branch TEXT NOT NULL DEFAULT 'สำนักงานใหญ่',
  addr_no TEXT,
  subdistrict TEXT,
  district TEXT,
  province TEXT,
  postcode TEXT CHECK (postcode IS NULL OR (length(postcode) = 5 AND postcode NOT GLOB '*[^0-9]*')),
  updated_by TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

ALTER TABLE payments ADD COLUMN tax_withheld_satang INTEGER NOT NULL DEFAULT 0 CHECK (tax_withheld_satang >= 0);
ALTER TABLE payments ADD COLUMN payout_amount_satang INTEGER CHECK (payout_amount_satang IS NULL OR payout_amount_satang >= 0);
ALTER TABLE payments ADD COLUMN tax_withheld_at INTEGER;
ALTER TABLE payments ADD COLUMN tax_exempt_reason TEXT;

ALTER TABLE package_escrow_ledger ADD COLUMN gross_amount_satang INTEGER NOT NULL DEFAULT 0 CHECK (gross_amount_satang >= 0);
ALTER TABLE package_escrow_ledger ADD COLUMN tax_withheld_satang INTEGER NOT NULL DEFAULT 0 CHECK (tax_withheld_satang >= 0);
ALTER TABLE package_escrow_ledger ADD COLUMN tax_exempt_reason TEXT;

CREATE INDEX payments_tax_teacher_date_idx ON payments (teacher_id, tax_withheld_at DESC)
  WHERE tax_withheld_satang > 0;
CREATE INDEX package_escrow_tax_teacher_date_idx ON package_escrow_ledger (teacher_id, created_at DESC)
  WHERE tax_withheld_satang > 0;
