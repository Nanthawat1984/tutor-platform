ALTER TABLE stripe_package_retained_settlements ADD COLUMN frozen_available_cash_debit_satang INTEGER NOT NULL DEFAULT 0 CHECK(frozen_available_cash_debit_satang>=0);
ALTER TABLE stripe_package_retained_settlements ADD COLUMN retained_cash_entitlement_satang INTEGER NOT NULL DEFAULT 0 CHECK(retained_cash_entitlement_satang>=0);
ALTER TABLE stripe_package_retained_settlements ADD COLUMN residual_basis_ready INTEGER NOT NULL DEFAULT 0 CHECK(residual_basis_ready IN (0,1));
CREATE TRIGGER immutable_package_retained_loss_basis BEFORE UPDATE OF frozen_available_cash_debit_satang,
  retained_cash_entitlement_satang,residual_basis_ready ON stripe_package_retained_settlements
BEGIN SELECT RAISE(ABORT,'immutable_package_retained_loss_basis'); END;

CREATE TABLE stripe_package_retained_loss_adjustments (
  payment_id TEXT PRIMARY KEY NOT NULL REFERENCES package_payment_records(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  observed_cash_refund_satang INTEGER NOT NULL CHECK(observed_cash_refund_satang>=0),
  observed_principal_loss_satang INTEGER NOT NULL CHECK(observed_principal_loss_satang>=0),
  refund_debit_satang INTEGER NOT NULL CHECK(refund_debit_satang>=0),
  dispute_debit_satang INTEGER NOT NULL CHECK(dispute_debit_satang>=0),
  updated_at INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
