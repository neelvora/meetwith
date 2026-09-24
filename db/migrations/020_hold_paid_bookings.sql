-- Migration: 020_hold_paid_bookings
-- Date: 2026-09-24
-- Description: Hold a time while its payment is pending, and let the database
-- refuse a second booking for the same time.
--
-- A paid booking is inserted as status 'pending' with hold_expires_at set to
-- when its Stripe Checkout session expires. Until then the time is taken;
-- once the hold passes it is released. The exclusion constraint is the
-- backstop for the availability check: two requests that both pass it at the
-- same moment cannot both insert.

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS hold_expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_bookings_hold_expires_at
  ON bookings (hold_expires_at)
  WHERE status = 'pending';

ALTER TABLE bookings
  DROP CONSTRAINT IF EXISTS bookings_no_double_booking,
  ADD CONSTRAINT bookings_no_double_booking
    EXCLUDE USING gist (
      user_id WITH =,
      tstzrange(start_time, end_time) WITH &&
    )
    WHERE (status IN ('pending', 'confirmed'));
