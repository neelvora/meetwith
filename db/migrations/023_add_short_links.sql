-- Migration: 023_add_short_links
-- Date: 2026-10-08
-- Description: A short link per card or campaign, so the owner can tell
-- which printed card or QR code a visit came from.
--
-- Each link has a code (the part after /l/ in the short URL) and a label the
-- owner chooses. event_type_id is the service the link opens. When it is null
-- the link opens the intake questions instead.
--
-- Opening a link is recorded in booking_events as a 'link_open' row, the same
-- table every other count on the booking page uses. This table only says
-- which links exist.
--
-- bookings.link_code and inquiries.link_code hold the code a visit arrived
-- through, when there was one and it matched one of the owner's links, so a
-- booking or inquiry can be traced back to the card.

CREATE TABLE IF NOT EXISTS short_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  event_type_id UUID REFERENCES event_types(id) ON DELETE SET NULL,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_short_links_user_created
  ON short_links (user_id, created_at DESC);

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS link_code TEXT;

ALTER TABLE inquiries
  ADD COLUMN IF NOT EXISTS link_code TEXT;

DROP TRIGGER IF EXISTS update_short_links_updated_at ON short_links;
CREATE TRIGGER update_short_links_updated_at
  BEFORE UPDATE ON short_links
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

ALTER TABLE short_links ENABLE ROW LEVEL SECURITY;

-- Read and written only by the server using the service role
CREATE POLICY "Service role manages short_links" ON short_links
  FOR ALL USING (auth.role() = 'service_role');
