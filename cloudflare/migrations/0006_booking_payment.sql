CREATE TABLE students (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  level TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX students_parent_idx ON students (parent_id, id);

CREATE TABLE schedules (
  id TEXT PRIMARY KEY NOT NULL,
  course_id TEXT NOT NULL REFERENCES courses(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time TEXT NOT NULL CHECK (end_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  start_date TEXT NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  end_date TEXT,
  is_recurring INTEGER NOT NULL DEFAULT 1 CHECK (is_recurring IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  CHECK (end_time > start_time),
  CHECK (end_date IS NULL OR end_date >= start_date)
) STRICT;

CREATE INDEX schedules_course_idx ON schedules (course_id, is_active, day_of_week);

CREATE TABLE bookings (
  id TEXT PRIMARY KEY NOT NULL,
  course_id TEXT NOT NULL REFERENCES courses(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  parent_id TEXT NOT NULL REFERENCES accounts(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  booking_date TEXT NOT NULL CHECK (booking_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time TEXT NOT NULL CHECK (end_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled', 'completed')),
  total_price_satang INTEGER NOT NULL CHECK (total_price_satang >= 0),
  notes TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (end_time > start_time)
) STRICT;

CREATE INDEX bookings_parent_idx ON bookings (parent_id, booking_date DESC);
CREATE INDEX bookings_teacher_slot_idx ON bookings (teacher_id, booking_date, start_time, end_time);
CREATE UNIQUE INDEX bookings_active_slot_idx
  ON bookings (teacher_id, booking_date, start_time, end_time)
  WHERE status IN ('pending', 'confirmed');

CREATE TABLE payments (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id),
  parent_id TEXT NOT NULL REFERENCES accounts(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  amount_satang INTEGER NOT NULL CHECK (amount_satang >= 0),
  platform_fee_satang INTEGER NOT NULL CHECK (platform_fee_satang >= 0 AND platform_fee_satang <= amount_satang),
  net_amount_satang INTEGER NOT NULL CHECK (net_amount_satang = amount_satang - platform_fee_satang),
  method TEXT NOT NULL CHECK (method IN ('stripe_checkout', 'promptpay', 'credit_card', 'truemoney', 'bank_transfer')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'awaiting_review', 'paid', 'failed', 'refunded', 'cancelled')),
  idempotency_key TEXT NOT NULL UNIQUE,
  provider_ref TEXT UNIQUE,
  escrow_processed INTEGER NOT NULL DEFAULT 0 CHECK (escrow_processed IN (0, 1)),
  paid_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX payments_parent_idx ON payments (parent_id, created_at DESC);
CREATE INDEX payments_teacher_idx ON payments (teacher_id, created_at DESC);

CREATE TABLE attendance (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL REFERENCES bookings(id),
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  session_date TEXT NOT NULL CHECK (session_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'late', 'excused', 'pending')),
  notes TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (booking_id, session_date)
) STRICT;

CREATE TABLE wallet_ledger (
  id TEXT PRIMARY KEY NOT NULL,
  teacher_id TEXT NOT NULL REFERENCES accounts(id),
  payment_id TEXT NOT NULL REFERENCES payments(id),
  kind TEXT NOT NULL CHECK (kind IN ('escrow_hold', 'escrow_release')),
  bucket TEXT NOT NULL CHECK (bucket IN ('pending', 'available')),
  amount_satang INTEGER NOT NULL CHECK (amount_satang <> 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (payment_id, kind, bucket)
) STRICT;

CREATE INDEX wallet_ledger_teacher_idx ON wallet_ledger (teacher_id, bucket, created_at);
