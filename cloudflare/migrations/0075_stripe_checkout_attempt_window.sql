ALTER TABLE payments ADD COLUMN stripe_checkout_first_attempt_at INTEGER;
ALTER TABLE package_payment_records ADD COLUMN stripe_checkout_first_attempt_at INTEGER;
-- Existing indeterminate sessions must not receive a fresh retry window.
UPDATE payments SET stripe_checkout_first_attempt_at=created_at
  WHERE payment_provider='stripe' AND stripe_checkout_session_id IS NULL;
UPDATE package_payment_records SET stripe_checkout_first_attempt_at=created_at
  WHERE payment_provider='stripe' AND stripe_checkout_session_id IS NULL;
