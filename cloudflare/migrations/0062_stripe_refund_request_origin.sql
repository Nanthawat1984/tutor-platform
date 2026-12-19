ALTER TABLE stripe_refund_requests ADD COLUMN origin TEXT NOT NULL DEFAULT 'cancellation' CHECK(origin IN ('cancellation','dispute'));
CREATE TRIGGER immutable_stripe_refund_origin BEFORE UPDATE OF origin ON stripe_refund_requests
BEGIN SELECT RAISE(ABORT,'immutable_stripe_refund_origin'); END;
