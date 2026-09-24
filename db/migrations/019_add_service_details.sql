-- Migration: 019_add_service_details
-- Date: 2026-09-24
-- Description: Let an event type describe a fixed-price service.
--
-- Migration 014 already gave event types a price (is_paid, price_cents,
-- currency). A service also needs to say what the buyer gets and how long it
-- takes to deliver, and the business model adds a small monthly fee on top of
-- the one-time price. All three are owner-edited text or minor units, never
-- anything written into source.
--
-- monthly_fee_cents is the stated fee only. Nothing charges it yet; the
-- recurring billing mechanism is separate work.

ALTER TABLE event_types
  ADD COLUMN IF NOT EXISTS deliverable TEXT,
  ADD COLUMN IF NOT EXISTS delivery_time TEXT,
  ADD COLUMN IF NOT EXISTS monthly_fee_cents INTEGER;

ALTER TABLE event_types
  DROP CONSTRAINT IF EXISTS event_types_price_cents_check,
  ADD CONSTRAINT event_types_price_cents_check
    CHECK (price_cents IS NULL OR price_cents >= 0),
  DROP CONSTRAINT IF EXISTS event_types_monthly_fee_cents_check,
  ADD CONSTRAINT event_types_monthly_fee_cents_check
    CHECK (monthly_fee_cents IS NULL OR monthly_fee_cents >= 0);
