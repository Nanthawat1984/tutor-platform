ALTER TABLE bookings ADD COLUMN reschedule_count INTEGER NOT NULL DEFAULT 0 CHECK (reschedule_count >= 0);
ALTER TABLE bookings ADD COLUMN late_reschedule INTEGER NOT NULL DEFAULT 0 CHECK (late_reschedule IN (0, 1));
