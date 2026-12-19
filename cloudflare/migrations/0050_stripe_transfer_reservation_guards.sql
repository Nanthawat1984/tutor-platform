ALTER TABLE payouts ADD COLUMN payment_provider TEXT NOT NULL DEFAULT 'manual' CHECK(payment_provider IN ('manual','stripe'));
ALTER TABLE payments ADD COLUMN stripe_cash_payout_cap_satang INTEGER CHECK(stripe_cash_payout_cap_satang >= 0);
ALTER TABLE stripe_transfer_allocations ADD COLUMN first_attempt_at INTEGER;
ALTER TABLE stripe_transfer_recoveries ADD COLUMN first_attempt_at INTEGER;

CREATE TRIGGER validate_stripe_allocation_reservation BEFORE INSERT ON stripe_transfer_allocations
WHEN NOT EXISTS (
  SELECT 1 FROM payouts po JOIN payments p ON p.teacher_id=po.teacher_id
    JOIN bookings b ON b.id=p.booking_id JOIN teacher_profiles t ON t.account_id=p.teacher_id
  WHERE po.id=NEW.payout_id AND po.status='processing' AND po.payment_provider='stripe'
    AND p.id=NEW.payment_id AND p.payment_provider='stripe' AND p.status='paid'
    AND b.status='completed' AND p.stripe_charge_id=NEW.charge_id
    AND p.stripe_livemode=NEW.livemode AND t.stripe_connect_account_id=NEW.account_id
    AND p.stripe_cash_payout_cap_satang IS NOT NULL
    AND NEW.amount_satang + coalesce((SELECT sum(a.amount_satang) FROM stripe_transfer_allocations a
      WHERE a.payment_id=p.id),0) <= p.stripe_cash_payout_cap_satang
      - coalesce((SELECT teacher_debit_satang FROM stripe_refund_teacher_adjustments WHERE payment_id=p.id),0)
    AND NEW.amount_satang + coalesce((SELECT sum(a.amount_satang) FROM stripe_transfer_allocations a
      WHERE a.payout_id=po.id),0) <= po.amount_satang
    AND NOT EXISTS (SELECT 1 FROM stripe_financial_holds h JOIN payments hp ON hp.id=h.payment_id
      WHERE hp.teacher_id=po.teacher_id AND h.resolved_at IS NULL)
)
BEGIN SELECT RAISE(ABORT,'invalid_stripe_allocation_reservation'); END;

CREATE TRIGGER validate_stripe_recovery_reservation BEFORE INSERT ON stripe_transfer_recoveries
WHEN NOT EXISTS (SELECT 1 FROM stripe_transfer_allocations a WHERE a.id=NEW.allocation_id
  AND a.status='sent' AND a.transfer_id IS NOT NULL
  AND NEW.amount_satang + coalesce((SELECT sum(r.amount_satang) FROM stripe_transfer_recoveries r
    WHERE r.allocation_id=a.id),0) <= a.amount_satang)
BEGIN SELECT RAISE(ABORT,'invalid_stripe_recovery_reservation'); END;

CREATE TRIGGER prevent_manual_paid_stripe_payout BEFORE UPDATE OF status ON payouts
WHEN NEW.status='paid' AND NEW.payment_provider='stripe' AND (
  NEW.amount_satang <> coalesce((SELECT sum(a.amount_satang) FROM stripe_transfer_allocations a
    WHERE a.payout_id=NEW.id AND a.status='sent'),0)
  OR EXISTS(SELECT 1 FROM stripe_transfer_allocations a WHERE a.payout_id=NEW.id AND a.status<>'sent')
)
BEGIN SELECT RAISE(ABORT,'stripe_transfers_incomplete'); END;
