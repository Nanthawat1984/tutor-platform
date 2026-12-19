CREATE INDEX accounts_role_active_idx ON accounts (role, disabled_at);
CREATE INDEX bookings_created_at_idx ON bookings (created_at DESC, id DESC);
CREATE INDEX payments_paid_at_idx ON payments (paid_at DESC, id DESC)
  WHERE status = 'paid' AND paid_at IS NOT NULL;
