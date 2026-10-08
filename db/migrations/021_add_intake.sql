-- Migration: 021_add_intake
-- Date: 2026-10-08
-- Description: Short intake questions on the booking page that point a
-- visitor to one service, and a place to keep what the visitor answered.
--
-- The owner writes the questions and their answer options. Each option can
-- name the service it suggests and one sentence on why, so the questions, the
-- options and the mapping all live here and never in source.
--
-- bookings.intake_answers is a copy of the question and answer text at the
-- time of booking, an array of {question, answer}. It is a snapshot on
-- purpose: editing or deleting a question later does not change what a past
-- visitor said.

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
  reason TEXT,
  sort_index INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_intake_questions_user_sort
  ON intake_questions (user_id, sort_index);

CREATE INDEX IF NOT EXISTS idx_intake_options_question_sort
  ON intake_options (question_id, sort_index);

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS intake_answers JSONB;

DROP TRIGGER IF EXISTS update_intake_questions_updated_at ON intake_questions;
CREATE TRIGGER update_intake_questions_updated_at
  BEFORE UPDATE ON intake_questions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

ALTER TABLE intake_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake_options ENABLE ROW LEVEL SECURITY;

-- Read and written only by the server using the service role
CREATE POLICY "Service role manages intake_questions" ON intake_questions
  FOR ALL USING (auth.role() = 'service_role');

CREATE POLICY "Service role manages intake_options" ON intake_options
  FOR ALL USING (auth.role() = 'service_role');
