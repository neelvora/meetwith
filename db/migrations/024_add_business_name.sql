-- Migration: 024_add_business_name
-- Date: 2026-10-08
-- Description: The name the public booking page and the emails carry when
-- the owner sets one.
--
-- When business_name is empty, the page and the emails use the owner's own
-- name, exactly as before.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS business_name TEXT;
