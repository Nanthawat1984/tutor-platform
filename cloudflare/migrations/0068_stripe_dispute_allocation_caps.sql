CREATE TRIGGER cap_booking_transfer_after_dispute BEFORE INSERT ON stripe_transfer_allocations
WHEN NEW.amount_satang+coalesce((SELECT sum(amount_satang) FROM stripe_transfer_allocations WHERE payment_id=NEW.payment_id),0)
  > coalesce((SELECT stripe_cash_payout_cap_satang FROM payments WHERE id=NEW.payment_id),0)
    - coalesce((SELECT teacher_debit_satang FROM stripe_refund_teacher_adjustments WHERE payment_id=NEW.payment_id AND bucket='available'),0)
    - coalesce((SELECT available_debit_satang FROM stripe_dispute_teacher_adjustments WHERE booking_payment_id=NEW.payment_id),0)
BEGIN SELECT RAISE(ABORT,'stripe_dispute_allocation_cap'); END;

CREATE TRIGGER cap_package_transfer_after_dispute BEFORE INSERT ON stripe_package_transfer_allocations
WHEN NEW.amount_satang+coalesce((SELECT sum(amount_satang) FROM stripe_package_transfer_allocations WHERE payment_id=NEW.payment_id),0)
  > coalesce((SELECT sum(amount_satang) FROM stripe_package_funding_ledger WHERE payment_id=NEW.payment_id),0)
    - coalesce((SELECT available_debit_satang FROM stripe_package_refund_adjustments WHERE payment_id=NEW.payment_id),0)
    - coalesce((SELECT available_debit_satang FROM stripe_dispute_teacher_adjustments WHERE package_payment_id=NEW.payment_id),0)
BEGIN SELECT RAISE(ABORT,'stripe_dispute_allocation_cap'); END;
