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
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  notification_preferences JSONB DEFAULT '{"marketing": false, "reminders": true, "cancellations": true, "email_confirmations": true}'::jsonb,
  password_hash TEXT, -- Bcrypt hash, only set for email/password users
  auth_provider TEXT DEFAULT 'google', -- 'google' or 'email'
  email_verified BOOLEAN DEFAULT false,
  stripe_account_id TEXT, -- Stripe Connect account, for users who accept paid bookings
  stripe_account_status TEXT, -- 'pending', 'active', 'restricted'
  stripe_onboarding_completed BOOLEAN DEFAULT false,
  business_name TEXT, -- shown on the booking page and in emails instead of name when set
  show_live_status BOOLEAN NOT NULL DEFAULT false -- /api/public/status answers only when true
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
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  disconnected_at TIMESTAMPTZ, -- Set on the first failed refresh, cleared on reconnect
  last_error TEXT, -- What Google said when the refresh failed
  last_refresh_at TIMESTAMPTZ, -- Last time the tokens were known to work
  UNIQUE(user_id, provider, provider_account_id, calendar_id)
);

-- Availability rules
CREATE TABLE IF NOT EXISTS availability_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  name TEXT DEFAULT 'Default',
  weekday INTEGER NOT NULL CHECK (weekday >= 0 AND weekday <= 6), -- 0=Sunday, 6=Saturday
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
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  color TEXT DEFAULT 'violet',
  location_type TEXT DEFAULT 'google_meet', -- 'google_meet', 'zoom', 'phone', 'in_person'
  location_value TEXT, -- Zoom link, phone number, address
  buffer_before INTEGER DEFAULT 0,
  buffer_after INTEGER DEFAULT 0,
  min_notice_hours INTEGER DEFAULT 4,
  max_future_days INTEGER DEFAULT 60,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  sort_index INTEGER DEFAULT 0,
  is_recurring BOOLEAN DEFAULT false,
  recurrence_type TEXT, -- 'daily', 'weekly', 'biweekly', 'monthly'
  recurrence_days INTEGER[], -- days of week for weekly recurrence, 0=Sunday
  recurrence_end_type TEXT DEFAULT 'count', -- 'count', 'date', 'never'
  recurrence_count INTEGER DEFAULT 4,
  recurrence_end_date TIMESTAMPTZ,
  is_paid BOOLEAN DEFAULT false,
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents >= 0), -- price in cents, e.g. 5000 = $50.00
  currency TEXT DEFAULT 'usd',
  stripe_price_id TEXT,
  deliverable TEXT, -- one line on what the buyer gets
  delivery_time TEXT, -- how long delivery takes, as the owner wrote it
  monthly_fee_cents INTEGER CHECK (monthly_fee_cents IS NULL OR monthly_fee_cents >= 0), -- stated fee only, nothing charges it yet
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
  duration_minutes INTEGER NOT NULL,
  status TEXT DEFAULT 'confirmed', -- 'pending', 'confirmed', 'cancelled', 'completed'
  location TEXT,
  notes TEXT,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  cancellation_token TEXT UNIQUE, -- Guest self-cancel link
  follow_up_draft TEXT,
  external_status TEXT DEFAULT 'pending', -- 'pending', 'created', 'failed', 'not_applicable'
  external_error TEXT,
  external_retry_count INTEGER DEFAULT 0,
  reminder_sent BOOLEAN DEFAULT false,
  reschedule_token TEXT UNIQUE, -- Guest self-reschedule link
  rescheduled_from_id UUID REFERENCES bookings(id),
  reschedule_count INTEGER DEFAULT 0,
  series_id UUID, -- FK to booking_series added below, once that table exists
  series_index INTEGER, -- 1-based position within the series
  payment_id UUID, -- FK to payments added below, once that table exists
  payment_status TEXT, -- Mirrors payments.status for quick lookup
  hold_expires_at TIMESTAMPTZ, -- While a paid booking is pending, when its held time is released
  intake_answers JSONB, -- [{question, answer}] as the visitor saw them, kept even if the questions change
  link_code TEXT -- the short link code the visit arrived through, when there was one
);

-- Booking analytics events
CREATE TABLE IF NOT EXISTS booking_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type VARCHAR(50) NOT NULL, -- 'page_view', 'slot_selected', 'intake_started', 'link_open', 'booking_created', 'booking_cancelled'
  event_data JSONB DEFAULT '{}'::jsonb,
  referrer TEXT,
  user_agent TEXT,
  ip_address VARCHAR(45), -- supports IPv6
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Per-user scheduling settings (buffer time, notice, daily limits)
CREATE TABLE IF NOT EXISTS user_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  buffer_time INTEGER DEFAULT 0, -- Minutes between meetings
  min_notice INTEGER DEFAULT 4, -- Minimum hours notice required
  daily_limit INTEGER DEFAULT 0, -- Max meetings per day, 0 = unlimited
  max_future_days INTEGER DEFAULT 60,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Webhooks configured by users
CREATE TABLE IF NOT EXISTS webhooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  events TEXT[] NOT NULL DEFAULT ARRAY['booking.created', 'booking.cancelled'],
  secret TEXT, -- Optional secret for signing webhook payloads
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Webhook delivery log
CREATE TABLE IF NOT EXISTS webhook_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id UUID REFERENCES webhooks(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  response_status INTEGER,
  response_body TEXT,
  delivered_at TIMESTAMPTZ DEFAULT NOW(),
  success BOOLEAN DEFAULT false
);

-- Booking series (groups of related recurring bookings)
CREATE TABLE IF NOT EXISTS booking_series (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type_id UUID REFERENCES event_types(id) ON DELETE SET NULL,
  recurrence_type TEXT NOT NULL, -- 'daily', 'weekly', 'biweekly', 'monthly'
  recurrence_days INTEGER[], -- days of week for weekly recurrence
  attendee_name TEXT NOT NULL,
  attendee_email TEXT NOT NULL,
  attendee_timezone TEXT DEFAULT 'America/Chicago',
  notes TEXT,
  total_occurrences INTEGER NOT NULL,
  active_occurrences INTEGER NOT NULL DEFAULT 0,
  status TEXT DEFAULT 'active', -- 'active', 'cancelled', 'completed'
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Payment transactions for paid event types
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  event_type_id UUID REFERENCES event_types(id) ON DELETE SET NULL,
  stripe_payment_intent_id TEXT UNIQUE,
  stripe_checkout_session_id TEXT UNIQUE,
  stripe_customer_id TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT DEFAULT 'usd',
  status TEXT DEFAULT 'pending', -- 'pending', 'succeeded', 'failed', 'refunded'
  payer_email TEXT,
  payer_name TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ,
  metadata JSONB DEFAULT '{}'::jsonb
);

-- Beta signups. Double opt-in: a row only counts once the address owner
-- clicks the emailed confirmation link, so an attacker cannot add an
-- address they do not control.
CREATE TABLE IF NOT EXISTS beta_signups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  normalized_email TEXT NOT NULL,
  name TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  confirmed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

-- Intake questions (migration 021). Owner-written questions on the booking
-- page; each option can suggest one service and say why.
CREATE TABLE IF NOT EXISTS intake_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL,
  sort_index INTEGER DEFAULT 0,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS intake_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES intake_questions(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  event_type_id UUID REFERENCES event_types(id) ON DELETE SET NULL,
  reason TEXT, -- one sentence shown to the visitor when this option decides the suggestion
  sort_index INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Inquiries (migration 022). A visitor who asked to be contacted instead of
-- booking a time. Beside bookings, never a booking: no time, calendar or payment.
CREATE TABLE IF NOT EXISTS inquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type_id UUID REFERENCES event_types(id) ON DELETE SET NULL, -- the service they looked at or were suggested
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  contact_preference TEXT NOT NULL CHECK (contact_preference IN ('email', 'text', 'phone')),
  message TEXT,
  intake_answers JSONB, -- [{question, answer}] as the visitor saw them
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'closed')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  link_code TEXT -- the short link code the visit arrived through, when there was one
);

-- Short links (migration 023). One per card or campaign. Opening one is
-- counted in booking_events as 'link_open'; this table only lists the links.
CREATE TABLE IF NOT EXISTS short_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE, -- the part after /l/ in the short URL
  label TEXT NOT NULL, -- the card or campaign, as the owner named it
  event_type_id UUID REFERENCES event_types(id) ON DELETE SET NULL, -- null opens the questions
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Migration history
CREATE TABLE IF NOT EXISTS migrations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  executed_at TIMESTAMPTZ DEFAULT NOW()
);

-- bookings.series_id and bookings.payment_id point at tables defined above
-- but created after bookings, so their foreign keys are added here instead
-- of inline.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bookings_series_id_fkey'
  ) THEN
    ALTER TABLE bookings
      ADD CONSTRAINT bookings_series_id_fkey
      FOREIGN KEY (series_id) REFERENCES booking_series(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bookings_payment_id_fkey'
  ) THEN
    ALTER TABLE bookings
      ADD CONSTRAINT bookings_payment_id_fkey
      FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Two bookings for one host can never overlap while either is pending or
-- confirmed, whatever the availability check concluded a moment earlier.
CREATE EXTENSION IF NOT EXISTS btree_gist;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bookings_no_double_booking'
  ) THEN
    ALTER TABLE bookings
      ADD CONSTRAINT bookings_no_double_booking
      EXCLUDE USING gist (user_id WITH =, tstzrange(start_time, end_time) WITH &&)
      WHERE (status IN ('pending', 'confirmed'));
  END IF;
END $$;

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_calendar_accounts_user ON calendar_accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_availability_rules_user ON availability_rules(user_id);
CREATE INDEX IF NOT EXISTS idx_event_types_user ON event_types(user_id);
CREATE INDEX IF NOT EXISTS idx_event_types_slug ON event_types(user_id, slug);
CREATE INDEX IF NOT EXISTS idx_event_types_sort_index ON event_types(user_id, sort_index);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_start_time ON bookings(start_time);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_cancellation_token ON bookings(cancellation_token);
CREATE INDEX IF NOT EXISTS idx_bookings_external_status ON bookings(external_status) WHERE external_status = 'failed' OR external_status = 'pending';
CREATE INDEX IF NOT EXISTS idx_bookings_reminder_query ON bookings(status, reminder_sent, start_time) WHERE status = 'confirmed' AND reminder_sent = false;
CREATE INDEX IF NOT EXISTS idx_bookings_reschedule_token ON bookings(reschedule_token);
CREATE INDEX IF NOT EXISTS idx_bookings_series_id ON bookings(series_id);
CREATE INDEX IF NOT EXISTS idx_bookings_payment_id ON bookings(payment_id);
CREATE INDEX IF NOT EXISTS idx_bookings_hold_expires_at ON bookings(hold_expires_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_booking_events_user_id ON booking_events(user_id);
CREATE INDEX IF NOT EXISTS idx_booking_events_event_type ON booking_events(event_type);
CREATE INDEX IF NOT EXISTS idx_booking_events_created_at ON booking_events(created_at);
CREATE INDEX IF NOT EXISTS idx_booking_events_booking_id ON booking_events(booking_id);
CREATE INDEX IF NOT EXISTS idx_user_settings_user ON user_settings(user_id);
CREATE INDEX IF NOT EXISTS idx_users_email_auth ON users(email, auth_provider);
CREATE INDEX IF NOT EXISTS idx_webhooks_user ON webhooks(user_id);
CREATE INDEX IF NOT EXISTS idx_webhooks_active ON webhooks(user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_webhook_logs_webhook ON webhook_logs(webhook_id);
CREATE INDEX IF NOT EXISTS idx_webhook_logs_time ON webhook_logs(delivered_at);
CREATE INDEX IF NOT EXISTS idx_booking_series_user_id ON booking_series(user_id);
CREATE INDEX IF NOT EXISTS idx_booking_series_status ON booking_series(status);
CREATE INDEX IF NOT EXISTS idx_payments_user_id ON payments(user_id);
CREATE INDEX IF NOT EXISTS idx_payments_booking_id ON payments(booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
CREATE INDEX IF NOT EXISTS idx_payments_stripe_payment_intent ON payments(stripe_payment_intent_id);
CREATE INDEX IF NOT EXISTS idx_payments_stripe_checkout ON payments(stripe_checkout_session_id);
CREATE INDEX IF NOT EXISTS beta_signups_token_hash_idx ON beta_signups(token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS beta_signups_normalized_email_idx ON beta_signups(normalized_email);
CREATE INDEX IF NOT EXISTS beta_signups_pending_idx ON beta_signups(created_at) WHERE confirmed_at IS NULL;
CREATE INDEX IF NOT EXISTS owner_notes_created_at_idx ON owner_notes(created_at);
CREATE INDEX IF NOT EXISTS idx_intake_questions_user_sort ON intake_questions(user_id, sort_index);
CREATE INDEX IF NOT EXISTS idx_intake_options_question_sort ON intake_options(question_id, sort_index);
CREATE INDEX IF NOT EXISTS idx_inquiries_user_created ON inquiries(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_short_links_user_created ON short_links(user_id, created_at DESC);

-- Updated at trigger function
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER
SECURITY INVOKER
SET search_path = public
AS $$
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

DROP TRIGGER IF EXISTS update_webhooks_updated_at ON webhooks;
CREATE TRIGGER update_webhooks_updated_at
  BEFORE UPDATE ON webhooks
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS update_intake_questions_updated_at ON intake_questions;
CREATE TRIGGER update_intake_questions_updated_at
  BEFORE UPDATE ON intake_questions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS update_inquiries_updated_at ON inquiries;
CREATE TRIGGER update_inquiries_updated_at
  BEFORE UPDATE ON inquiries
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS update_short_links_updated_at ON short_links;
CREATE TRIGGER update_short_links_updated_at
  BEFORE UPDATE ON short_links
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Daily stats view for the analytics dashboard
CREATE OR REPLACE VIEW booking_daily_stats
WITH (security_invoker = true)
AS
SELECT
  user_id,
  DATE(created_at AT TIME ZONE 'UTC') as date,
  event_type,
  COUNT(*) as event_count
FROM booking_events
WHERE created_at >= NOW() - INTERVAL '30 days'
GROUP BY user_id, DATE(created_at AT TIME ZONE 'UTC'), event_type
ORDER BY date DESC;

-- Row Level Security (RLS)
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE availability_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE beta_signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE owner_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE inquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE short_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE migrations ENABLE ROW LEVEL SECURITY;

-- Policies. All access comes from the Next.js backend using the service role,
-- so nothing is reachable with the anon key. These match what migration
-- 015_security_hardening.sql applies; a fresh database built from this file
-- must not be more permissive than an existing one that has been migrated.
DROP POLICY IF EXISTS "Service role manages users" ON users;
CREATE POLICY "Service role manages users" ON users
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages calendar_accounts" ON calendar_accounts;
CREATE POLICY "Service role manages calendar_accounts" ON calendar_accounts
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages availability_rules" ON availability_rules;
CREATE POLICY "Service role manages availability_rules" ON availability_rules
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages event_types" ON event_types;
CREATE POLICY "Service role manages event_types" ON event_types
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages bookings" ON bookings;
CREATE POLICY "Service role manages bookings" ON bookings
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages booking_events" ON booking_events;
CREATE POLICY "Service role manages booking_events" ON booking_events
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Allow public insert booking events" ON booking_events;
CREATE POLICY "Allow public insert booking events" ON booking_events
  FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Service role manages user_settings" ON user_settings;
CREATE POLICY "Service role manages user_settings" ON user_settings
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages webhooks" ON webhooks;
CREATE POLICY "Service role manages webhooks" ON webhooks
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages webhook_logs" ON webhook_logs;
CREATE POLICY "Service role manages webhook_logs" ON webhook_logs
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Users can view their own booking series" ON booking_series;
CREATE POLICY "Users can view their own booking series" ON booking_series
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can create their own booking series" ON booking_series;
CREATE POLICY "Users can create their own booking series" ON booking_series
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own booking series" ON booking_series;
CREATE POLICY "Users can update their own booking series" ON booking_series
  FOR UPDATE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own booking series" ON booking_series;
CREATE POLICY "Users can delete their own booking series" ON booking_series
  FOR DELETE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can view their own payments" ON payments;
CREATE POLICY "Users can view their own payments" ON payments
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can create their own payments" ON payments;
CREATE POLICY "Users can create their own payments" ON payments
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own payments" ON payments;
CREATE POLICY "Users can update their own payments" ON payments
  FOR UPDATE USING (auth.uid() = user_id);

-- Written only by the server using the service role. No anon access at all:
-- the pending list is a list of email addresses and must not be readable.
DROP POLICY IF EXISTS "Service role manages beta_signups" ON beta_signups;
CREATE POLICY "Service role manages beta_signups" ON beta_signups
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages owner_notes" ON owner_notes;
CREATE POLICY "Service role manages owner_notes" ON owner_notes
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages intake_questions" ON intake_questions;
CREATE POLICY "Service role manages intake_questions" ON intake_questions
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages intake_options" ON intake_options;
CREATE POLICY "Service role manages intake_options" ON intake_options
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages inquiries" ON inquiries;
CREATE POLICY "Service role manages inquiries" ON inquiries
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages short_links" ON short_links;
CREATE POLICY "Service role manages short_links" ON short_links
  FOR ALL USING (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages migrations" ON migrations;
CREATE POLICY "Service role manages migrations" ON migrations
  FOR ALL USING (auth.role() = 'service_role');
