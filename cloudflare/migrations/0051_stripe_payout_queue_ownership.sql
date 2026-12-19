ALTER TABLE payouts ADD COLUMN stripe_reservation_token TEXT;

CREATE TRIGGER prevent_rejecting_reserved_stripe_payout BEFORE UPDATE OF status ON payouts
WHEN NEW.status='rejected' AND EXISTS(SELECT 1 FROM stripe_transfer_allocations a WHERE a.payout_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'stripe_payout_already_reserved'); END;

CREATE TRIGGER prevent_manual_stripe_payout_conversion BEFORE UPDATE OF payment_provider ON payouts
WHEN OLD.payment_provider='stripe' AND NEW.payment_provider<>'stripe'
  AND EXISTS(SELECT 1 FROM stripe_transfer_allocations a WHERE a.payout_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'stripe_payout_already_reserved'); END;
