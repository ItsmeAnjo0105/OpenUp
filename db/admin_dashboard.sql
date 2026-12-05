-- Super Admin dashboard: lets emergency escalations be tracked to resolution.
-- Emergency_Escalation already records who raised it (psychologist), for which
-- booking (resident) and the psychologist's note. This adds the response state.
-- Safe to run more than once. Run in the Supabase SQL Editor.

ALTER TABLE "Emergency_Escalation" ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'new';
ALTER TABLE "Emergency_Escalation" ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'critical';
ALTER TABLE "Emergency_Escalation" ADD COLUMN IF NOT EXISTS admin_note TEXT;
ALTER TABLE "Emergency_Escalation" ADD COLUMN IF NOT EXISTS updated_by BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL;
ALTER TABLE "Emergency_Escalation" ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
ALTER TABLE "Emergency_Escalation" ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;

DO $$ BEGIN
  ALTER TABLE "Emergency_Escalation" ADD CONSTRAINT emergency_escalation_status_check
    CHECK (status IN ('new', 'under_review', 'assigned', 'resolved'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "Emergency_Escalation" ADD CONSTRAINT emergency_escalation_priority_check
    CHECK (priority IN ('critical', 'high', 'moderate'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS emergency_escalation_status_idx ON "Emergency_Escalation"(status, created_at DESC);
ALTER TABLE "Emergency_Escalation" ENABLE ROW LEVEL SECURITY;
