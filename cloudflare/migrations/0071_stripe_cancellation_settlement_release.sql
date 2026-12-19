ALTER TABLE stripe_cancellation_settlements ADD COLUMN release_token TEXT;

DROP TRIGGER block_refund_request_escrow_release;
CREATE TRIGGER block_refund_request_escrow_release BEFORE INSERT ON wallet_ledger
WHEN NEW.kind='escrow_release' AND EXISTS(SELECT 1 FROM stripe_refund_requests r WHERE r.payment_id=NEW.payment_id)
  AND NOT EXISTS(SELECT 1 FROM stripe_cancellation_settlements s WHERE s.payment_id=NEW.payment_id AND s.status='released')
BEGIN SELECT RAISE(ABORT,'stripe_refund_reconciliation_required'); END;

DROP TRIGGER validate_stripe_allocation_reservation;
CREATE TRIGGER validate_stripe_allocation_reservation BEFORE INSERT ON stripe_transfer_allocations
WHEN NOT EXISTS (
  SELECT 1 FROM payouts po JOIN payments p ON p.teacher_id=po.teacher_id
    JOIN bookings b ON b.id=p.booking_id JOIN teacher_profiles t ON t.account_id=p.teacher_id
  WHERE po.id=NEW.payout_id AND po.status='processing' AND po.payment_provider='stripe'
    AND p.id=NEW.payment_id AND p.payment_provider='stripe' AND p.status='paid'
    AND (b.status='completed' OR (b.status='cancelled' AND EXISTS(
      SELECT 1 FROM stripe_cancellation_settlements s WHERE s.payment_id=p.id AND s.status='released')))
    AND p.stripe_charge_id=NEW.charge_id AND p.stripe_livemode=NEW.livemode AND t.stripe_connect_account_id=NEW.account_id
    AND p.stripe_cash_payout_cap_satang IS NOT NULL
    AND NEW.amount_satang+coalesce((SELECT sum(a.amount_satang) FROM stripe_transfer_allocations a WHERE a.payment_id=p.id),0)
      <=p.stripe_cash_payout_cap_satang
        -coalesce((SELECT teacher_debit_satang FROM stripe_refund_teacher_adjustments WHERE payment_id=p.id AND bucket='available'),0)
        -coalesce((SELECT available_debit_satang FROM stripe_dispute_teacher_adjustments WHERE booking_payment_id=p.id),0)
        -coalesce((SELECT refund_debit_satang+dispute_debit_satang FROM stripe_cancellation_loss_adjustments WHERE payment_id=p.id),0)
    AND NEW.amount_satang+coalesce((SELECT sum(a.amount_satang) FROM stripe_all_transfer_allocations a WHERE a.payout_id=po.id),0)<=po.amount_satang
    AND NOT EXISTS(SELECT 1 FROM stripe_teacher_financial_blocks h WHERE h.teacher_id=po.teacher_id)
)
BEGIN SELECT RAISE(ABORT,'invalid_stripe_allocation_reservation'); END;
