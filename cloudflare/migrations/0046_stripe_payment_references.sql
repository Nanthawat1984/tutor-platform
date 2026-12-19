-- Existing mock/manual payments retain their provider. New Stripe payments opt in explicitly.
ALTER TABLE payments ADD COLUMN payment_provider TEXT NOT NULL DEFAULT 'mock' CHECK (payment_provider IN ('mock', 'stripe'));
ALTER TABLE payments ADD COLUMN stripe_checkout_session_id TEXT;
ALTER TABLE payments ADD COLUMN stripe_payment_intent_id TEXT;
ALTER TABLE payments ADD COLUMN stripe_charge_id TEXT;
ALTER TABLE payments ADD COLUMN stripe_livemode INTEGER CHECK (stripe_livemode IN (0, 1));
CREATE UNIQUE INDEX payments_stripe_checkout_idx ON payments(stripe_checkout_session_id) WHERE stripe_checkout_session_id IS NOT NULL;
CREATE UNIQUE INDEX payments_stripe_intent_idx ON payments(stripe_payment_intent_id) WHERE stripe_payment_intent_id IS NOT NULL;
CREATE UNIQUE INDEX payments_stripe_charge_idx ON payments(stripe_charge_id) WHERE stripe_charge_id IS NOT NULL;
