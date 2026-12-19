CREATE VIEW stripe_package_source_balances AS
WITH basis AS (
 SELECT p.id AS payment_id,p.teacher_id,
   coalesce((SELECT sum(f.amount_satang) FROM stripe_package_funding_ledger f WHERE f.payment_id=p.id),0)
     +coalesce((SELECT s.cash_payout_cap_satang FROM stripe_package_retained_settlements s
       WHERE s.payment_id=p.id AND s.status='released' AND s.residual_basis_ready=1),0) AS funded_satang,
   coalesce((SELECT d.available_debit_satang FROM stripe_package_refund_adjustments d WHERE d.payment_id=p.id),0)
     +coalesce((SELECT d.available_debit_satang FROM stripe_dispute_teacher_adjustments d WHERE d.package_payment_id=p.id),0)
     +coalesce((SELECT d.refund_debit_satang+d.dispute_debit_satang FROM stripe_package_retained_loss_adjustments d WHERE d.payment_id=p.id),0) AS teacher_debit_satang,
   coalesce((SELECT sum(a.amount_satang) FROM stripe_package_transfer_allocations a WHERE a.payment_id=p.id),0) AS reserved_satang,
   coalesce((SELECT sum(r.amount_satang) FROM stripe_package_transfer_recoveries r
     JOIN stripe_package_transfer_allocations a ON a.id=r.allocation_id WHERE a.payment_id=p.id
       AND r.status='recovered' AND r.reversal_id IS NOT NULL),0) AS recovered_satang
 FROM package_payment_records p WHERE p.payment_provider='stripe'
)
SELECT *,funded_satang-teacher_debit_satang-reserved_satang+recovered_satang AS available_satang FROM basis;

DROP TRIGGER cap_package_transfer_after_dispute;
DROP TRIGGER validate_stripe_package_allocation;
CREATE TRIGGER validate_stripe_package_allocation BEFORE INSERT ON stripe_package_transfer_allocations
WHEN NOT EXISTS(SELECT 1 FROM payouts po JOIN package_payment_records p ON p.teacher_id=po.teacher_id
  JOIN teacher_profiles t ON t.account_id=p.teacher_id JOIN stripe_package_source_balances s ON s.payment_id=p.id
  WHERE po.id=NEW.payout_id AND po.payment_provider='stripe' AND po.status='processing'
    AND p.id=NEW.payment_id AND p.status='paid' AND p.payment_provider='stripe'
    AND p.stripe_charge_id=NEW.charge_id AND p.stripe_livemode=NEW.livemode
    AND t.stripe_connect_account_id=NEW.account_id
    AND NOT EXISTS(SELECT 1 FROM stripe_teacher_financial_blocks b WHERE b.teacher_id=po.teacher_id)
    AND NEW.amount_satang<=s.available_satang
    AND NEW.amount_satang+coalesce((SELECT sum(a.amount_satang) FROM stripe_all_transfer_allocations a WHERE a.payout_id=po.id),0)<=po.amount_satang)
BEGIN SELECT RAISE(ABORT,'invalid_stripe_package_allocation'); END;

DROP VIEW teacher_adjusted_payables;
DROP VIEW teacher_adjusted_earnings;
CREATE VIEW teacher_adjusted_earnings AS
SELECT teacher.id AS teacher_id,
      coalesce((SELECT sum(amount_satang) FROM wallet_ledger WHERE teacher_id=teacher.id AND bucket='pending'),0)
      +coalesce((SELECT sum(p.net_amount_satang-p.released_net_satang) FROM package_purchases p
        WHERE p.teacher_id=teacher.id AND p.status IN ('active','depleted','refunded')
          AND EXISTS(SELECT 1 FROM package_credit_ledger l WHERE l.purchase_id=p.id AND l.kind='purchase')),0)
      -coalesce((SELECT sum(teacher_debit_satang) FROM stripe_refund_teacher_adjustments WHERE teacher_id=teacher.id AND bucket='pending'),0)
      -coalesce((SELECT sum(teacher_debit_satang) FROM stripe_wallet_refund_adjustments WHERE teacher_id=teacher.id AND bucket='pending'),0)
      -coalesce((SELECT sum(pending_debit_satang+wallet_pending_debit_satang) FROM stripe_package_refund_adjustments WHERE teacher_id=teacher.id),0)
      -coalesce((SELECT sum(pending_debit_satang) FROM stripe_dispute_teacher_adjustments WHERE teacher_id=teacher.id),0)
      +coalesce((SELECT sum(pending_neutralization_satang) FROM stripe_cancellation_settlements WHERE teacher_id=teacher.id AND status='released'),0)
      -coalesce((SELECT sum(original_pending_net_satang-pending_neutralization_satang) FROM stripe_package_retained_settlements WHERE teacher_id=teacher.id AND status='released' AND residual_basis_ready=1),0) AS pending,
      coalesce((SELECT sum(amount_satang) FROM wallet_ledger WHERE teacher_id=teacher.id AND bucket='available'),0)
      +coalesce((SELECT sum(amount_satang) FROM package_escrow_ledger WHERE teacher_id=teacher.id AND bucket='available'),0)
      -coalesce((SELECT sum(teacher_debit_satang) FROM stripe_refund_teacher_adjustments WHERE teacher_id=teacher.id AND bucket='available'),0)
      -coalesce((SELECT sum(teacher_debit_satang) FROM stripe_wallet_refund_adjustments WHERE teacher_id=teacher.id AND bucket='available'),0)
      -coalesce((SELECT sum(available_debit_satang+wallet_available_debit_satang) FROM stripe_package_refund_adjustments WHERE teacher_id=teacher.id),0)
      -coalesce((SELECT sum(available_debit_satang) FROM stripe_dispute_teacher_adjustments WHERE teacher_id=teacher.id),0)
      -coalesce((SELECT sum(refund_debit_satang+dispute_debit_satang) FROM stripe_cancellation_loss_adjustments WHERE teacher_id=teacher.id),0)
      +coalesce((SELECT sum(payout_amount_satang) FROM stripe_package_retained_settlements WHERE teacher_id=teacher.id AND status='released' AND residual_basis_ready=1),0)
      -coalesce((SELECT sum(refund_debit_satang+dispute_debit_satang) FROM stripe_package_retained_loss_adjustments WHERE teacher_id=teacher.id),0) AS available
FROM accounts teacher WHERE teacher.role='teacher';

CREATE VIEW teacher_adjusted_payables AS
SELECT e.teacher_id,CASE WHEN EXISTS(SELECT 1 FROM stripe_teacher_financial_blocks h WHERE h.teacher_id=e.teacher_id)
 THEN 0 ELSE max(0,e.available
   +coalesce((SELECT sum(r.amount_satang) FROM stripe_transfer_recoveries r JOIN stripe_transfer_allocations a ON a.id=r.allocation_id
     JOIN payments p ON p.id=a.payment_id WHERE p.teacher_id=e.teacher_id AND r.status='recovered'),0)
   +coalesce((SELECT sum(r.amount_satang) FROM stripe_package_transfer_recoveries r JOIN stripe_package_transfer_allocations a ON a.id=r.allocation_id
     JOIN package_payment_records p ON p.id=a.payment_id WHERE p.teacher_id=e.teacher_id AND r.status='recovered'),0)
   -coalesce((SELECT sum(CASE WHEN kind='hold' THEN amount_satang WHEN kind='release' THEN -amount_satang ELSE 0 END)
     FROM teacher_payout_ledger WHERE teacher_id=e.teacher_id),0)) END AS available
FROM teacher_adjusted_earnings e;

