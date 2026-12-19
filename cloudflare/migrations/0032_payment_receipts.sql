ALTER TABLE payments ADD COLUMN receipt_number TEXT;
ALTER TABLE payments ADD COLUMN receipt_issued_at INTEGER;

CREATE UNIQUE INDEX payments_receipt_number_unique ON payments (receipt_number)
  WHERE receipt_number IS NOT NULL;
