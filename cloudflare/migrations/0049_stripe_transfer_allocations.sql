-- Immutable transfer instructions are persisted before an external API request.
CREATE TABLE stripe_transfer_allocations (
  id TEXT PRIMARY KEY NOT NULL,
  payout_id TEXT NOT NULL REFERENCES payouts(id),
  payment_id TEXT NOT NULL REFERENCES payments(id),
  account_id TEXT NOT NULL,
  charge_id TEXT NOT NULL,
  amount_satang INTEGER NOT NULL CHECK(amount_satang > 0),
  livemode INTEGER NOT NULL CHECK(livemode IN (0,1)),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sent')),
  transfer_id TEXT UNIQUE,
  created_at INTEGER NOT NULL DEFAULT(unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
  UNIQUE(payout_id,payment_id)
) STRICT;
CREATE INDEX stripe_transfer_allocations_payment_idx ON stripe_transfer_allocations(payment_id,status);

CREATE TRIGGER immutable_stripe_transfer_allocation BEFORE UPDATE OF
  payout_id,payment_id,account_id,charge_id,amount_satang,livemode ON stripe_transfer_allocations
BEGIN SELECT RAISE(ABORT,'immutable_stripe_transfer_allocation'); END;

CREATE TABLE stripe_transfer_recoveries (
  id TEXT PRIMARY KEY NOT NULL,
  allocation_id TEXT NOT NULL REFERENCES stripe_transfer_allocations(id),
  event_id TEXT NOT NULL REFERENCES stripe_events(id),
  amount_satang INTEGER NOT NULL CHECK(amount_satang > 0),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','recovered')),
  reversal_id TEXT UNIQUE,
  created_at INTEGER NOT NULL DEFAULT(unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
  UNIQUE(allocation_id,event_id)
) STRICT;
CREATE INDEX stripe_transfer_recoveries_allocation_idx ON stripe_transfer_recoveries(allocation_id,status);

CREATE TRIGGER immutable_stripe_transfer_recovery BEFORE UPDATE OF
  allocation_id,event_id,amount_satang ON stripe_transfer_recoveries
BEGIN SELECT RAISE(ABORT,'immutable_stripe_transfer_recovery'); END;
