CREATE TABLE parent_wallet_transactions (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT NOT NULL REFERENCES accounts(id),
  kind TEXT NOT NULL CHECK (kind IN ('refund', 'credit', 'spend', 'reversal', 'adjust')),
  amount_satang INTEGER NOT NULL CHECK (amount_satang <> 0),
  balance_after_satang INTEGER NOT NULL,
  payment_id TEXT REFERENCES payments(id),
  booking_id TEXT REFERENCES bookings(id),
  note TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

INSERT INTO parent_wallet_transactions (
  id, parent_id, kind, amount_satang, balance_after_satang, payment_id, booking_id, note, idempotency_key, created_at
)
SELECT id, parent_id, kind, amount_satang,
  sum(amount_satang) OVER (
    PARTITION BY parent_id ORDER BY created_at, id
    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
  ),
  payment_id, (SELECT booking_id FROM payments WHERE payments.id = parent_wallet_ledger.payment_id),
  NULL, 'legacy:' || id, created_at
FROM parent_wallet_ledger;

CREATE INDEX parent_wallet_transactions_parent_idx
  ON parent_wallet_transactions (parent_id, created_at DESC);
