ALTER TABLE package_payment_records ADD COLUMN stripe_refunded_satang INTEGER NOT NULL DEFAULT 0 CHECK(stripe_refunded_satang>=0);
CREATE TABLE stripe_package_financial_observations (
  event_id TEXT PRIMARY KEY NOT NULL REFERENCES stripe_events(id),
  payment_id TEXT NOT NULL REFERENCES package_payment_records(id),
  kind TEXT NOT NULL CHECK(kind IN ('refund','dispute')),
  provider_object_id TEXT NOT NULL,
  amount_satang INTEGER NOT NULL CHECK(amount_satang>0),
  created_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE TABLE stripe_package_financial_holds (
  payment_id TEXT NOT NULL REFERENCES package_payment_records(id),
  kind TEXT NOT NULL CHECK(kind IN ('refund','dispute')),
  event_id TEXT NOT NULL REFERENCES stripe_events(id),
  resolved_at INTEGER,
  PRIMARY KEY(payment_id,kind)
) STRICT;
CREATE TRIGGER apply_stripe_package_financial_observation AFTER INSERT ON stripe_package_financial_observations
BEGIN
  INSERT INTO stripe_package_financial_holds(payment_id,kind,event_id) VALUES(NEW.payment_id,NEW.kind,NEW.event_id)
    ON CONFLICT(payment_id,kind) DO UPDATE SET event_id=excluded.event_id,resolved_at=NULL;
  UPDATE package_payment_records SET stripe_refunded_satang=max(stripe_refunded_satang,NEW.amount_satang),
    status=CASE WHEN NEW.amount_satang=amount_satang AND status='paid' THEN 'refunded' ELSE status END,
    updated_at=unixepoch() WHERE id=NEW.payment_id AND NEW.kind='refund' AND payment_provider='stripe';
END;

CREATE TRIGGER block_stripe_risk_package_booking BEFORE INSERT ON bookings
WHEN NEW.package_purchase_id IS NOT NULL AND EXISTS(
  SELECT 1 FROM stripe_package_financial_holds h JOIN package_payment_records r ON r.id=h.payment_id
    WHERE r.purchase_id=NEW.package_purchase_id AND h.resolved_at IS NULL)
BEGIN SELECT RAISE(ABORT,'stripe_package_reconciliation_required'); END;

CREATE TRIGGER block_stripe_risk_package_consumption BEFORE UPDATE OF sessions_remaining ON package_purchases
WHEN NEW.sessions_remaining<OLD.sessions_remaining AND EXISTS(
  SELECT 1 FROM stripe_package_financial_holds h JOIN package_payment_records r ON r.id=h.payment_id
    WHERE r.purchase_id=NEW.id AND h.resolved_at IS NULL)
BEGIN SELECT RAISE(ABORT,'stripe_package_reconciliation_required'); END;

CREATE TRIGGER block_stripe_risk_package_release BEFORE INSERT ON package_escrow_ledger
WHEN NEW.kind='release' AND EXISTS(
  SELECT 1 FROM stripe_package_financial_holds h JOIN package_payment_records r ON r.id=h.payment_id
    WHERE r.purchase_id=NEW.purchase_id AND h.resolved_at IS NULL)
BEGIN SELECT RAISE(ABORT,'stripe_package_reconciliation_required'); END;

CREATE TRIGGER block_stripe_package_risk_payout_insert BEFORE INSERT ON payouts
WHEN EXISTS(SELECT 1 FROM stripe_package_financial_holds h JOIN package_payment_records r ON r.id=h.payment_id
  WHERE r.teacher_id=NEW.teacher_id AND h.resolved_at IS NULL)
BEGIN SELECT RAISE(ABORT,'stripe_package_reconciliation_required'); END;

CREATE TRIGGER block_stripe_package_risk_payout_approval BEFORE UPDATE OF status ON payouts
WHEN NEW.status='paid' AND EXISTS(SELECT 1 FROM stripe_package_financial_holds h JOIN package_payment_records r ON r.id=h.payment_id
  WHERE r.teacher_id=NEW.teacher_id AND h.resolved_at IS NULL)
BEGIN SELECT RAISE(ABORT,'stripe_package_reconciliation_required'); END;

CREATE TRIGGER block_stripe_package_risk_allocation BEFORE INSERT ON stripe_transfer_allocations
WHEN EXISTS(SELECT 1 FROM stripe_package_financial_holds h JOIN package_payment_records r ON r.id=h.payment_id
  JOIN payouts po ON po.teacher_id=r.teacher_id WHERE po.id=NEW.payout_id AND h.resolved_at IS NULL)
BEGIN SELECT RAISE(ABORT,'stripe_package_reconciliation_required'); END;
