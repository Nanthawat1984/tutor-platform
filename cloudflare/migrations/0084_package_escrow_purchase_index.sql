-- Release/refund/tax reconciliation repeatedly aggregates by purchase.
CREATE INDEX package_escrow_purchase_release_idx ON package_escrow_ledger(purchase_id,kind,bucket);
