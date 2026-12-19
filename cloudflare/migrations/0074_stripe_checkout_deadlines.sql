ALTER TABLE payments ADD COLUMN stripe_checkout_expires_at INTEGER;
ALTER TABLE package_payment_records ADD COLUMN stripe_checkout_expires_at INTEGER;
CREATE INDEX payments_stripe_checkout_expiry_idx ON payments(stripe_checkout_expires_at)
  WHERE payment_provider='stripe' AND status='pending';
CREATE INDEX package_payments_stripe_checkout_expiry_idx ON package_payment_records(stripe_checkout_expires_at)
  WHERE payment_provider='stripe' AND status='pending';
