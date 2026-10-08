-- Migration: 022_add_inquiries
-- Date: 2026-10-08
-- Description: A visitor who would rather be contacted than pick a time
-- leaves an inquiry instead of a booking.
--
-- An inquiry sits beside bookings and is never a booking. It holds no time,
-- touches no calendar and takes no payment. It keeps who asked, how they want
-- to be reached (email, text or a phone call) and the detail for that
-- channel, anything they typed, and a copy of their intake answers in the
-- same {question, answer} shape bookings.intake_answers uses.
--
-- event_type_id is the service they were looking at or were suggested, when
-- there was one. status is for the owner: new, contacted or closed.

CREATE TABLE IF NOT EXISTS inquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type_id UUID REFERENCES event_types(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  contact_preference TEXT NOT NULL CHECK (contact_preference IN ('email', 'text', 'phone')),
  message TEXT,
  intake_answers JSONB,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'closed')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inquiries_user_created
  ON inquiries (user_id, created_at DESC);

DROP TRIGGER IF EXISTS update_inquiries_updated_at ON inquiries;
CREATE TRIGGER update_inquiries_updated_at
  BEFORE UPDATE ON inquiries
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

ALTER TABLE inquiries ENABLE ROW LEVEL SECURITY;

-- Read and written only by the server using the service role
CREATE POLICY "Service role manages inquiries" ON inquiries
  FOR ALL USING (auth.role() = 'service_role');
