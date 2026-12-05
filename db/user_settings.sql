-- Settings for every role (see server/userSettings.js).
--
-- 1. Display preferences saved on the account, so they follow the user across
--    devices and survive logging out and back in.
-- 2. "Report a Problem": what a user reports from Settings > Support. Only the
--    Super Admin can read them (GET /admin/problem-reports).
--
-- Run once in the Supabase SQL Editor.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'en';
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'system';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_language_valid') THEN
    ALTER TABLE "User" ADD CONSTRAINT user_language_valid CHECK (language IN ('en', 'fil', 'ceb'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_theme_valid') THEN
    ALTER TABLE "User" ADD CONSTRAINT user_theme_valid CHECK (theme IN ('light', 'dark', 'system'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "Problem_Report" (
  report_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id INT REFERENCES "User"(user_id) ON DELETE SET NULL,
  reporter_role TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('bug', 'account', 'appointment', 'payment', 'content', 'privacy', 'other')),
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  page TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  admin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS problem_report_status_idx ON "Problem_Report" (status, created_at DESC);
ALTER TABLE "Problem_Report" ENABLE ROW LEVEL SECURITY; -- only the server (service role) reads/writes it
