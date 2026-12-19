ALTER TABLE package_purchases ADD COLUMN wallet_applied_satang INTEGER NOT NULL DEFAULT 0 CHECK (wallet_applied_satang >= 0);
ALTER TABLE parent_wallet_transactions ADD COLUMN package_purchase_id TEXT REFERENCES package_purchases(id);

CREATE INDEX parent_wallet_transactions_package_idx
  ON parent_wallet_transactions (package_purchase_id, kind);
