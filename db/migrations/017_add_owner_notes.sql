-- Migration: 017_add_owner_notes
-- Date: 2026-09-01
-- Description: Storage for private notes the owner leaves while using the app.
--
-- These are notes-to-self written from inside a live session, not user
-- feedback, so they are stored and pulled in a batch rather than mailed one
-- at a time the way /api/feedback does it.
--
-- The table stands on its own with no foreign key into users. Nothing about
-- it is part of the multi-tenant model, so a query bug that leaks rows across
-- tenants has no join that reaches these rows.

CREATE TABLE IF NOT EXISTS owner_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_email TEXT NOT NULL,
  route TEXT,
  note TEXT NOT NULL,
  context JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Reads are always "everything newer than the last pull", oldest first
CREATE INDEX IF NOT EXISTS owner_notes_created_at_idx
  ON owner_notes (created_at);

ALTER TABLE owner_notes ENABLE ROW LEVEL SECURITY;

-- Written only by the server using the service role. No anon access at all:
-- these are private working notes, and the anon key ships to every browser.
CREATE POLICY "Service role manages owner_notes" ON owner_notes
  FOR ALL USING (auth.role() = 'service_role');
