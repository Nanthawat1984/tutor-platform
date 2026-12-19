CREATE VIEW teacher_adjusted_earnings AS
SELECT teacher.id AS teacher_id,
      coalesce((SELECT sum(amount_satang) FROM wallet_ledger WHERE teacher_id=teacher.id AND bucket='pending'),0)
      +coalesce((SELECT sum(p.net_amount_satang-p.released_net_satang) FROM package_purchases p
        WHERE p.teacher_id=teacher.id AND p.status IN ('active','depleted','refunded')
          AND EXISTS(SELECT 1 FROM package_credit_ledger l WHERE l.purchase_id=p.id AND l.kind='purchase')),0)
      -coalesce((SELECT sum(teacher_debit_satang) FROM stripe_refund_teacher_adjustments WHERE teacher_id=teacher.id AND bucket='pending'),0)
      -coalesce((SELECT sum(teacher_debit_satang) FROM stripe_wallet_refund_adjustments WHERE teacher_id=teacher.id AND bucket='pending'),0)
      -coalesce((SELECT sum(pending_debit_satang) FROM stripe_package_refund_adjustments WHERE teacher_id=teacher.id),0)
      -coalesce((SELECT sum(pending_debit_satang) FROM stripe_dispute_teacher_adjustments WHERE teacher_id=teacher.id),0)
      +coalesce((SELECT sum(pending_neutralization_satang) FROM stripe_cancellation_settlements WHERE teacher_id=teacher.id AND status='released'),0) AS pending,
      coalesce((SELECT sum(amount_satang) FROM wallet_ledger WHERE teacher_id=teacher.id AND bucket='available'),0)
      +coalesce((SELECT sum(amount_satang) FROM package_escrow_ledger WHERE teacher_id=teacher.id AND bucket='available'),0)
      -coalesce((SELECT sum(teacher_debit_satang) FROM stripe_refund_teacher_adjustments WHERE teacher_id=teacher.id AND bucket='available'),0)
      -coalesce((SELECT sum(teacher_debit_satang) FROM stripe_wallet_refund_adjustments WHERE teacher_id=teacher.id AND bucket='available'),0)
      -coalesce((SELECT sum(available_debit_satang) FROM stripe_package_refund_adjustments WHERE teacher_id=teacher.id),0)
      -coalesce((SELECT sum(available_debit_satang) FROM stripe_dispute_teacher_adjustments WHERE teacher_id=teacher.id),0)
      -coalesce((SELECT sum(refund_debit_satang+dispute_debit_satang) FROM stripe_cancellation_loss_adjustments WHERE teacher_id=teacher.id),0) AS available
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
