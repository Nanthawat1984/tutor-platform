CREATE TABLE financial_tax_reviews (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  actor_id TEXT NOT NULL REFERENCES accounts(id),
  booking_payment_id TEXT REFERENCES payments(id),
  package_payment_id TEXT REFERENCES package_payment_records(id),
  decision TEXT NOT NULL CHECK(decision IN ('correction_required','evidence_recorded')),
  reference TEXT NOT NULL CHECK(length(reference) BETWEEN 1 AND 200),
  note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 500),
  observed_refund_satang INTEGER NOT NULL CHECK(observed_refund_satang>=0),
  observed_principal_loss_satang INTEGER NOT NULL CHECK(observed_principal_loss_satang>=0),
  observed_tax_withheld_satang INTEGER NOT NULL CHECK(observed_tax_withheld_satang>0),
  created_at INTEGER NOT NULL DEFAULT(unixepoch()),
  CHECK((booking_payment_id IS NOT NULL)+(package_payment_id IS NOT NULL)=1)
) STRICT;
CREATE INDEX financial_tax_review_booking_idx ON financial_tax_reviews(booking_payment_id,created_at DESC);
CREATE INDEX financial_tax_review_package_idx ON financial_tax_reviews(package_payment_id,created_at DESC);
CREATE TRIGGER immutable_financial_tax_review BEFORE UPDATE ON financial_tax_reviews
BEGIN SELECT RAISE(ABORT,'immutable_financial_tax_review'); END;
