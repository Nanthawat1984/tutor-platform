CREATE TABLE stripe_financial_observations (
  event_id TEXT PRIMARY KEY NOT NULL REFERENCES stripe_events(id),
  payment_id TEXT NOT NULL REFERENCES payments(id),
  kind TEXT NOT NULL CHECK (kind IN ('refund', 'dispute')),
  provider_object_id TEXT NOT NULL,
  amount_satang INTEGER NOT NULL CHECK (amount_satang > 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX stripe_financial_observations_payment_idx ON stripe_financial_observations(payment_id, kind);

-- Holds are cleared only after refund/dispute ledger adjustments and any transfer
-- reversals are reconciled. Recording an event alone cannot release the hold.
CREATE TABLE stripe_financial_holds (
  payment_id TEXT NOT NULL REFERENCES payments(id),
  kind TEXT NOT NULL CHECK (kind IN ('refund', 'dispute')),
  event_id TEXT NOT NULL REFERENCES stripe_events(id),
  resolved_at INTEGER,
  PRIMARY KEY (payment_id, kind)
) STRICT;

CREATE TRIGGER apply_stripe_financial_observation AFTER INSERT ON stripe_financial_observations
BEGIN
  INSERT INTO stripe_financial_holds(payment_id,kind,event_id)
    VALUES(NEW.payment_id,NEW.kind,NEW.event_id)
    ON CONFLICT(payment_id,kind) DO UPDATE SET event_id=excluded.event_id,resolved_at=NULL;
  UPDATE payments SET
    refund_amount_satang=MAX(refund_amount_satang,NEW.amount_satang),
    refund_destination='stripe',
    status=CASE WHEN NEW.amount_satang=amount_satang AND status='paid' THEN 'refunded' ELSE status END,
    updated_at=unixepoch()
    WHERE id=NEW.payment_id AND NEW.kind='refund' AND payment_provider='stripe';
END;

CREATE TRIGGER block_stripe_risk_payout_insert BEFORE INSERT ON payouts
WHEN EXISTS (SELECT 1 FROM stripe_financial_holds h JOIN payments p ON p.id=h.payment_id
  WHERE p.teacher_id=NEW.teacher_id AND h.resolved_at IS NULL)
BEGIN SELECT RAISE(ABORT,'stripe_financial_reconciliation_required'); END;

CREATE TRIGGER block_stripe_risk_payout_approval BEFORE UPDATE OF status ON payouts
WHEN NEW.status='paid' AND EXISTS (
  SELECT 1 FROM stripe_financial_holds h JOIN payments p ON p.id=h.payment_id
  WHERE p.teacher_id=NEW.teacher_id AND h.resolved_at IS NULL)
BEGIN SELECT RAISE(ABORT,'stripe_financial_reconciliation_required'); END;

CREATE TRIGGER block_stripe_risk_escrow_release BEFORE INSERT ON wallet_ledger
WHEN NEW.kind='escrow_release' AND EXISTS (
  SELECT 1 FROM stripe_financial_holds h WHERE h.payment_id=NEW.payment_id AND h.resolved_at IS NULL)
BEGIN SELECT RAISE(ABORT,'stripe_financial_reconciliation_required'); END;
