-- MeetWith Database Schema
-- Run this in your Supabase SQL Editor

-- Users table (synced from NextAuth)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  name TEXT,
  image TEXT,
  username TEXT UNIQUE,
  timezone TEXT DEFAULT 'America/Chicago',
  welcome_message TEXT DEFAULT 'Welcome! Please select a time that works for you.',
  brand_color TEXT DEFAULT 'violet',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Calendar accounts (Google, Apple, etc.)
CREATE TABLE IF NOT EXISTS calendar_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, -- 'google', 'apple', 'outlook'
  provider_account_id TEXT NOT NULL,
  account_email TEXT, -- The email associated with this calendar account
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  expires_at BIGINT,
  scope TEXT, -- OAuth scopes granted
  calendar_id TEXT DEFAULT 'primary', -- Specific calendar within the account
  calendar_name TEXT,
  is_primary BOOLEAN DEFAULT false,
  include_in_availability BOOLEAN DEFAULT true, -- Check this calendar for conflicts
  write_to_calendar BOOLEAN DEFAULT false, -- Create new events on this calendar
  disconnected_at TIMESTAMPTZ, -- Set on the first failed refresh, cleared on reconnect
  last_error TEXT, -- What Google said when the refresh failed
  last_refresh_at TIMESTAMPTZ, -- Last time the tokens were known to work
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, provider, provider_account_id, calendar_id)
);

-- Availability rules
CREATE TABLE IF NOT EXISTS availability_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  name TEXT DEFAULT 'Default',
  weekday INT NOT NULL CHECK (weekday >= 0 AND weekday <= 6), -- 0=Sunday, 6=Saturday
  start_time TEXT NOT NULL, -- HH:MM format
  end_time TEXT NOT NULL,   -- HH:MM format
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Event types (booking links)
CREATE TABLE IF NOT EXISTS event_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  duration_minutes INT NOT NULL DEFAULT 30,
  color TEXT DEFAULT 'violet',
  location_type TEXT DEFAULT 'google_meet', -- 'google_meet', 'zoom', 'phone', 'in_person'
  location_value TEXT, -- Zoom link, phone number, address
  buffer_before INT DEFAULT 0,
  buffer_after INT DEFAULT 0,
  min_notice_hours INT DEFAULT 4,
  max_future_days INT DEFAULT 60,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, slug)
);

-- Bookings
CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  event_type_id UUID REFERENCES event_types(id) ON DELETE SET NULL,
  external_event_id TEXT, -- Google Calendar event ID
  attendee_name TEXT NOT NULL,
  attendee_email TEXT NOT NULL,
  attendee_timezone TEXT,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  duration_minutes INT NOT NULL,
  status TEXT DEFAULT 'confirmed', -- 'pending', 'confirmed', 'cancelled', 'completed'
  location TEXT,
  notes TEXT,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_calendar_accounts_user ON calendar_accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_availability_rules_user ON availability_rules(user_id);
CREATE INDEX IF NOT EXISTS idx_event_types_user ON event_types(user_id);
CREATE INDEX IF NOT EXISTS idx_event_types_slug ON event_types(user_id, slug);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_start_time ON bookings(start_time);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);

-- Updated at trigger function
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply updated_at triggers (drop first to allow re-running)
DROP TRIGGER IF EXISTS update_users_updated_at ON users;
CREATE TRIGGER update_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS update_calendar_accounts_updated_at ON calendar_accounts;
CREATE TRIGGER update_calendar_accounts_updated_at
  BEFORE UPDATE ON calendar_accounts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS update_event_types_updated_at ON event_types;
CREATE TRIGGER update_event_types_updated_at
  BEFORE UPDATE ON event_types
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS update_bookings_updated_at ON bookings;
CREATE TRIGGER update_bookings_updated_at
  BEFORE UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Row Level Security (RLS)
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE availability_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;

-- Policies. All access comes from the Next.js backend using the service role,
-- so nothing is reachable with the anon key. These match what migration
-- 015_security_hardening.sql applies; a fresh database built from this file
-- must not be more permissive than an existing one that has been migrated.
CREATE POLICY "Service role manages users" ON users
  FOR ALL USING (auth.role() = 'service_role');
CREATE POLICY "Service role manages calendar_accounts" ON calendar_accounts
  FOR ALL USING (auth.role() = 'service_role');
CREATE POLICY "Service role manages availability_rules" ON availability_rules
  FOR ALL USING (auth.role() = 'service_role');
CREATE POLICY "Service role manages event_types" ON event_types
  FOR ALL USING (auth.role() = 'service_role');
CREATE POLICY "Service role manages bookings" ON bookings
  FOR ALL USING (auth.role() = 'service_role');

-- Owner notes (migration 017). Private notes-to-self written from inside the
-- app; no foreign key into users, so it sits outside the multi-tenant model.
CREATE TABLE IF NOT EXISTS owner_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_email TEXT NOT NULL,
  route TEXT,
  note TEXT NOT NULL,
  context JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS owner_notes_created_at_idx
  ON owner_notes (created_at);

ALTER TABLE owner_notes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role manages owner_notes" ON owner_notes
  FOR ALL USING (auth.role() = 'service_role');
