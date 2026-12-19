ALTER TABLE payments ADD COLUMN gross_amount_satang INTEGER NOT NULL DEFAULT 0 CHECK (gross_amount_satang >= 0);
ALTER TABLE payments ADD COLUMN wallet_applied_satang INTEGER NOT NULL DEFAULT 0 CHECK (wallet_applied_satang >= 0);
ALTER TABLE payments ADD COLUMN wallet_platform_fee_satang INTEGER NOT NULL DEFAULT 0 CHECK (wallet_platform_fee_satang >= 0);
ALTER TABLE payments ADD COLUMN wallet_payout_satang INTEGER NOT NULL DEFAULT 0 CHECK (wallet_payout_satang >= 0);
