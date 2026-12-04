-- Notification center: categories, topics, archive, de-duplication and per-user
-- preferences, on the EXISTING "Notification" table (no second system).
--
--   category   urgent | action_required | update | success | reminder
--   topic      what it is about (appointments, payments, messages, safety ...);
--              used for filtering and for preferences
--   priority   high | normal (urgent safety/security alerts are high)
--   dedupe_key optional; one notification per (user, dedupe_key), so a repeated
--              event (e.g. a reminder job running twice) never duplicates it
--   archived_at / read_at
-- Notification_Preference: one row per user; topics they turned off. Mandatory
-- topics (safety, security, account and privacy notices) are always delivered.
--
-- Run once in the Supabase SQL Editor. Safe to re-run.

ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'update';
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS topic TEXT NOT NULL DEFAULT 'general';
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS dedupe_key TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

ALTER TABLE "Notification" DROP CONSTRAINT IF EXISTS notification_category_check;
ALTER TABLE "Notification" ADD CONSTRAINT notification_category_check
  CHECK (category IN ('urgent', 'action_required', 'update', 'success', 'reminder'));
ALTER TABLE "Notification" DROP CONSTRAINT IF EXISTS notification_priority_check;
ALTER TABLE "Notification" ADD CONSTRAINT notification_priority_check
  CHECK (priority IN ('high', 'normal'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_user_dedupe
  ON "Notification" (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notification_user_created
  ON "Notification" (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_user_unread
  ON "Notification" (user_id) WHERE read = false AND archived_at IS NULL;

CREATE TABLE IF NOT EXISTS "Notification_Preference" (
  user_id BIGINT PRIMARY KEY REFERENCES "User"(user_id) ON DELETE CASCADE,
  disabled_topics TEXT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE "Notification_Preference" ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
