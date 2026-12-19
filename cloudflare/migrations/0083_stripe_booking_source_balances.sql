CREATE VIEW stripe_booking_source_balances AS
WITH basis AS (
 SELECT p.id AS payment_id,p.teacher_id,p.stripe_cash_payout_cap_satang AS funded_satang,
   coalesce((SELECT d.teacher_debit_satang FROM stripe_refund_teacher_adjustments d WHERE d.payment_id=p.id AND d.bucket='available'),0)
     +coalesce((SELECT d.available_debit_satang FROM stripe_dispute_teacher_adjustments d WHERE d.booking_payment_id=p.id),0)
     +coalesce((SELECT d.refund_debit_satang+d.dispute_debit_satang FROM stripe_cancellation_loss_adjustments d WHERE d.payment_id=p.id),0) AS teacher_debit_satang,
   coalesce((SELECT sum(a.amount_satang) FROM stripe_transfer_allocations a WHERE a.payment_id=p.id),0) AS reserved_satang,
   coalesce((SELECT sum(r.amount_satang) FROM stripe_transfer_recoveries r
     JOIN stripe_transfer_allocations a ON a.id=r.allocation_id WHERE a.payment_id=p.id
       AND r.status='recovered' AND r.reversal_id IS NOT NULL),0) AS recovered_satang
 FROM payments p WHERE p.payment_provider='stripe'
)
SELECT *,funded_satang-teacher_debit_satang-reserved_satang+recovered_satang AS available_satang FROM basis;

DROP TRIGGER cap_booking_transfer_after_dispute;
DROP TRIGGER validate_stripe_allocation_reservation;
CREATE TRIGGER validate_stripe_allocation_reservation BEFORE INSERT ON stripe_transfer_allocations
WHEN NOT EXISTS(SELECT 1 FROM payouts po JOIN payments p ON p.teacher_id=po.teacher_id
  JOIN bookings b ON b.id=p.booking_id JOIN teacher_profiles t ON t.account_id=p.teacher_id
  JOIN stripe_booking_source_balances source ON source.payment_id=p.id
  WHERE po.id=NEW.payout_id AND po.status='processing' AND po.payment_provider='stripe'
    AND p.id=NEW.payment_id AND p.payment_provider='stripe' AND p.status='paid'
    AND (b.status='completed' OR (b.status='cancelled' AND EXISTS(
      SELECT 1 FROM stripe_cancellation_settlements s WHERE s.payment_id=p.id AND s.status='released')))
    AND p.stripe_charge_id=NEW.charge_id AND p.stripe_livemode=NEW.livemode AND t.stripe_connect_account_id=NEW.account_id
    AND source.funded_satang IS NOT NULL AND NEW.amount_satang<=source.available_satang
    AND NEW.amount_satang+coalesce((SELECT sum(a.amount_satang) FROM stripe_all_transfer_allocations a WHERE a.payout_id=po.id),0)<=po.amount_satang
    AND NOT EXISTS(SELECT 1 FROM stripe_teacher_financial_blocks h WHERE h.teacher_id=po.teacher_id))
BEGIN SELECT RAISE(ABORT,'invalid_stripe_allocation_reservation'); END;
