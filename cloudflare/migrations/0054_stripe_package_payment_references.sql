ALTER TABLE package_payment_records ADD COLUMN payment_provider TEXT NOT NULL DEFAULT 'mock' CHECK(payment_provider IN ('mock','stripe'));
ALTER TABLE package_payment_records ADD COLUMN stripe_checkout_session_id TEXT;
ALTER TABLE package_payment_records ADD COLUMN stripe_payment_intent_id TEXT;
ALTER TABLE package_payment_records ADD COLUMN stripe_charge_id TEXT;
ALTER TABLE package_payment_records ADD COLUMN stripe_livemode INTEGER CHECK(stripe_livemode IN (0,1));
CREATE UNIQUE INDEX package_payments_stripe_session_idx ON package_payment_records(stripe_checkout_session_id) WHERE stripe_checkout_session_id IS NOT NULL;
CREATE UNIQUE INDEX package_payments_stripe_intent_idx ON package_payment_records(stripe_payment_intent_id) WHERE stripe_payment_intent_id IS NOT NULL;
CREATE UNIQUE INDEX package_payments_stripe_charge_idx ON package_payment_records(stripe_charge_id) WHERE stripe_charge_id IS NOT NULL;
