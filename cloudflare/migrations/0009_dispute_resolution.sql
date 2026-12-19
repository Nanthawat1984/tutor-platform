ALTER TABLE bookings ADD COLUMN dispute_outcome TEXT;
ALTER TABLE bookings ADD COLUMN dispute_resolved_by TEXT;
ALTER TABLE bookings ADD COLUMN dispute_resolved_at INTEGER;
ALTER TABLE bookings ADD COLUMN dispute_refunded_amount_satang INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN dispute_refunded_kind TEXT;
