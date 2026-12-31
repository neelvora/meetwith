-- Migration: 025_add_show_live_status
-- Date: 2026-12-30
-- Description: Whether /api/public/status/[username] answers for this user.
--
-- Off for everyone until they turn on "Show my live status" in settings.
-- While it is off, the endpoint answers the same as for a username that does
-- not exist, so it does not show who has an account.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS show_live_status BOOLEAN NOT NULL DEFAULT false;
