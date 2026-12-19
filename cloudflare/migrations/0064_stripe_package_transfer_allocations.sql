CREATE TABLE stripe_package_transfer_allocations (
  id TEXT PRIMARY KEY NOT NULL,
  payout_id TEXT NOT NULL REFERENCES payouts(id),
  payment_id TEXT NOT NULL REFERENCES package_payment_records(id),
  account_id TEXT NOT NULL,
  charge_id TEXT NOT NULL,
  amount_satang INTEGER NOT NULL CHECK(amount_satang>0),
  livemode INTEGER NOT NULL CHECK(livemode IN (0,1)),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sent')),
  transfer_id TEXT UNIQUE,
  first_attempt_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT(unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
  UNIQUE(payout_id,payment_id)
) STRICT;
CREATE INDEX stripe_package_transfer_allocations_source_idx ON stripe_package_transfer_allocations(payment_id,status);
CREATE TRIGGER immutable_stripe_package_transfer BEFORE UPDATE OF
  payout_id,payment_id,account_id,charge_id,amount_satang,livemode ON stripe_package_transfer_allocations
BEGIN SELECT RAISE(ABORT,'immutable_stripe_transfer_allocation'); END;

CREATE VIEW stripe_all_transfer_allocations AS
  SELECT id,payout_id,payment_id,amount_satang,status,'booking' AS kind FROM stripe_transfer_allocations
  UNION ALL SELECT id,payout_id,payment_id,amount_satang,status,'package' AS kind FROM stripe_package_transfer_allocations;

CREATE VIEW stripe_teacher_financial_blocks AS
  SELECT p.teacher_id FROM stripe_financial_holds h JOIN payments p ON p.id=h.payment_id WHERE h.resolved_at IS NULL
  UNION SELECT r.teacher_id FROM stripe_package_financial_holds h JOIN package_payment_records r ON r.id=h.payment_id WHERE h.resolved_at IS NULL
  UNION SELECT p.teacher_id FROM stripe_refund_requests r JOIN payments p ON p.id=r.payment_id
    WHERE r.status<>'succeeded' OR p.refund_amount_satang<r.cash_amount_satang OR
      (r.wallet_amount_satang>0 AND NOT EXISTS(SELECT 1 FROM stripe_wallet_refund_adjustments w WHERE w.request_id=r.id));

CREATE TRIGGER validate_stripe_package_allocation BEFORE INSERT ON stripe_package_transfer_allocations
WHEN NOT EXISTS(SELECT 1 FROM payouts po JOIN package_payment_records p ON p.teacher_id=po.teacher_id
  JOIN teacher_profiles t ON t.account_id=p.teacher_id
  WHERE po.id=NEW.payout_id AND po.payment_provider='stripe' AND po.status='processing'
    AND p.id=NEW.payment_id AND p.status='paid' AND p.payment_provider='stripe'
    AND p.stripe_charge_id=NEW.charge_id AND p.stripe_livemode=NEW.livemode
    AND t.stripe_connect_account_id=NEW.account_id
    AND NOT EXISTS(SELECT 1 FROM stripe_teacher_financial_blocks b WHERE b.teacher_id=po.teacher_id)
    AND NEW.amount_satang+coalesce((SELECT sum(a.amount_satang) FROM stripe_package_transfer_allocations a WHERE a.payment_id=p.id),0)
      <= coalesce((SELECT sum(f.amount_satang) FROM stripe_package_funding_ledger f WHERE f.payment_id=p.id),0)
        - coalesce((SELECT available_debit_satang FROM stripe_package_refund_adjustments WHERE payment_id=p.id),0)
    AND NEW.amount_satang+coalesce((SELECT sum(a.amount_satang) FROM stripe_all_transfer_allocations a WHERE a.payout_id=po.id),0)<=po.amount_satang)
BEGIN SELECT RAISE(ABORT,'invalid_stripe_package_allocation'); END;

CREATE TRIGGER validate_combined_stripe_payout_cap BEFORE INSERT ON stripe_transfer_allocations
WHEN NEW.amount_satang+coalesce((SELECT sum(a.amount_satang) FROM stripe_all_transfer_allocations a WHERE a.payout_id=NEW.payout_id),0)
  >(SELECT amount_satang FROM payouts WHERE id=NEW.payout_id)
BEGIN SELECT RAISE(ABORT,'stripe_payout_cap_exceeded'); END;

DROP TRIGGER prevent_manual_paid_stripe_payout;
CREATE TRIGGER prevent_manual_paid_stripe_payout BEFORE UPDATE OF status ON payouts
WHEN NEW.status='paid' AND NEW.payment_provider='stripe' AND (
  NEW.amount_satang<>coalesce((SELECT sum(a.amount_satang) FROM stripe_all_transfer_allocations a WHERE a.payout_id=NEW.id AND a.status='sent'),0)
  OR EXISTS(SELECT 1 FROM stripe_all_transfer_allocations a WHERE a.payout_id=NEW.id AND a.status<>'sent'))
BEGIN SELECT RAISE(ABORT,'stripe_transfers_incomplete'); END;

CREATE TRIGGER prevent_rejecting_package_stripe_payout BEFORE UPDATE OF status ON payouts
WHEN NEW.status='rejected' AND EXISTS(SELECT 1 FROM stripe_package_transfer_allocations a WHERE a.payout_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'stripe_payout_already_reserved'); END;
CREATE TRIGGER prevent_converting_package_stripe_payout BEFORE UPDATE OF payment_provider ON payouts
WHEN OLD.payment_provider='stripe' AND NEW.payment_provider<>'stripe' AND EXISTS(SELECT 1 FROM stripe_package_transfer_allocations a WHERE a.payout_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'stripe_payout_already_reserved'); END;
