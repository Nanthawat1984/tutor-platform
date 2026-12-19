CREATE TABLE stripe_package_refund_authorizations (
  request_id TEXT PRIMARY KEY NOT NULL REFERENCES stripe_package_refund_requests(id),
  payment_id TEXT NOT NULL UNIQUE REFERENCES package_payment_records(id),
  actor_id TEXT NOT NULL REFERENCES accounts(id),
  note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 500),
  wallet_amount_satang INTEGER NOT NULL CHECK(wallet_amount_satang>=0),
  sessions_used INTEGER NOT NULL CHECK(sessions_used>=0),
  revoked_sessions INTEGER NOT NULL CHECK(revoked_sessions>=0),
  created_at INTEGER NOT NULL DEFAULT(unixepoch()),
  resolved_at INTEGER
) STRICT;
CREATE TRIGGER immutable_package_refund_authorization BEFORE UPDATE OF
  request_id,payment_id,actor_id,note,wallet_amount_satang,sessions_used,revoked_sessions
  ON stripe_package_refund_authorizations
BEGIN SELECT RAISE(ABORT,'immutable_package_refund_authorization'); END;

ALTER TABLE stripe_package_refund_adjustments ADD COLUMN wallet_refunded_satang INTEGER NOT NULL DEFAULT 0 CHECK(wallet_refunded_satang>=0);
ALTER TABLE stripe_package_refund_adjustments ADD COLUMN wallet_pending_debit_satang INTEGER NOT NULL DEFAULT 0 CHECK(wallet_pending_debit_satang>=0);
ALTER TABLE stripe_package_refund_adjustments ADD COLUMN wallet_available_debit_satang INTEGER NOT NULL DEFAULT 0 CHECK(wallet_available_debit_satang>=0);

CREATE TRIGGER block_package_authorization_payout BEFORE INSERT ON payouts
WHEN EXISTS(SELECT 1 FROM stripe_teacher_financial_blocks b WHERE b.teacher_id=NEW.teacher_id)
BEGIN SELECT RAISE(ABORT,'stripe_package_reconciliation_required'); END;
CREATE TRIGGER block_package_authorization_paid BEFORE UPDATE OF status ON payouts
WHEN NEW.status='paid' AND EXISTS(SELECT 1 FROM stripe_teacher_financial_blocks b WHERE b.teacher_id=NEW.teacher_id)
BEGIN SELECT RAISE(ABORT,'stripe_package_reconciliation_required'); END;
CREATE TRIGGER block_package_authorization_booking_allocation BEFORE INSERT ON stripe_transfer_allocations
WHEN EXISTS(SELECT 1 FROM payouts po JOIN stripe_teacher_financial_blocks b ON b.teacher_id=po.teacher_id WHERE po.id=NEW.payout_id)
BEGIN SELECT RAISE(ABORT,'stripe_package_reconciliation_required'); END;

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
      +coalesce((SELECT sum(pending_neutralization_satang) FROM stripe_cancellation_settlements WHERE teacher_id=teacher.id AND status='released'),0) AS pending,
      coalesce((SELECT sum(amount_satang) FROM wallet_ledger WHERE teacher_id=teacher.id AND bucket='available'),0)
      +coalesce((SELECT sum(amount_satang) FROM package_escrow_ledger WHERE teacher_id=teacher.id AND bucket='available'),0)
      -coalesce((SELECT sum(teacher_debit_satang) FROM stripe_refund_teacher_adjustments WHERE teacher_id=teacher.id AND bucket='available'),0)
      -coalesce((SELECT sum(teacher_debit_satang) FROM stripe_wallet_refund_adjustments WHERE teacher_id=teacher.id AND bucket='available'),0)
      -coalesce((SELECT sum(available_debit_satang+wallet_available_debit_satang) FROM stripe_package_refund_adjustments WHERE teacher_id=teacher.id),0)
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


DROP VIEW stripe_teacher_financial_blocks;
CREATE VIEW stripe_teacher_financial_blocks AS
  SELECT p.teacher_id FROM stripe_financial_holds h JOIN payments p ON p.id=h.payment_id WHERE h.resolved_at IS NULL
  UNION SELECT r.teacher_id FROM stripe_package_financial_holds h JOIN package_payment_records r ON r.id=h.payment_id WHERE h.resolved_at IS NULL
  UNION SELECT p.teacher_id FROM stripe_refund_requests r JOIN payments p ON p.id=r.payment_id
    WHERE r.status<>'succeeded' OR p.refund_amount_satang<r.cash_amount_satang OR
      (r.wallet_amount_satang>0 AND NOT EXISTS(SELECT 1 FROM stripe_wallet_refund_adjustments w WHERE w.request_id=r.id))
 UNION SELECT p.teacher_id FROM stripe_package_refund_authorizations a JOIN package_payment_records p ON p.id=a.payment_id WHERE a.resolved_at IS NULL;

