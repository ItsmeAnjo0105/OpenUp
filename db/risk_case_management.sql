-- Barangay Resident Risk Monitoring & Case Management.
--
-- Risk_Alert       one row per real safety event (never duplicated: unique per
--                  source + source record). Sources are the existing, validated
--                  safety signals only -- never a mood check-in or AI emotion
--                  analysis on its own:
--                    psychologist_escalation  a licensed psychologist raised an emergency
--                    assessment_safety        the wellness check's self-harm question was answered "yes"
--                    crisis_queue             resident asked for urgent help; no psychologist free yet
--                    crisis_session           resident was urgently connected with a psychologist
--                    manual_flag              the barangay office flagged the resident
-- Risk_Case        one OPEN case per resident (alerts attach to it); tracks
--                  priority, status, assignment and follow-up due date.
-- Risk_Case_Event  the case history: every action, who did it, when.
-- Risk_Referral    a referral of a case to a verified psychologist, and their response.
--
-- Run once in the Supabase SQL Editor. Safe to re-run.

CREATE TABLE IF NOT EXISTS "Risk_Case" (
  case_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  barangay_id BIGINT NOT NULL REFERENCES "Barangay"(barangay_id),
  resident_id BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  priority TEXT NOT NULL CHECK (priority IN ('critical', 'high', 'moderate', 'low')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'under_review', 'follow_up_assigned', 'referred', 'awaiting_response', 'resolved', 'closed')),
  assigned_to TEXT,
  follow_up_due DATE,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  close_reason TEXT,
  due_reminder_sent_at TIMESTAMPTZ,
  stale_reminder_sent_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_risk_case_barangay ON "Risk_Case" (barangay_id, status, priority);
-- At most one open case per resident.
CREATE UNIQUE INDEX IF NOT EXISTS uq_risk_case_open_resident ON "Risk_Case" (resident_id)
  WHERE status NOT IN ('resolved', 'closed');

CREATE TABLE IF NOT EXISTS "Risk_Alert" (
  alert_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  barangay_id BIGINT NOT NULL REFERENCES "Barangay"(barangay_id),
  resident_id BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  case_id BIGINT REFERENCES "Risk_Case"(case_id) ON DELETE SET NULL,
  source TEXT NOT NULL CHECK (source IN ('psychologist_escalation', 'assessment_safety', 'crisis_queue', 'crisis_session', 'manual_flag')),
  source_ref TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('critical', 'high', 'moderate', 'low')),
  occurred_at TIMESTAMPTZ NOT NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, source_ref)
);
CREATE INDEX IF NOT EXISTS idx_risk_alert_barangay ON "Risk_Alert" (barangay_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS "Risk_Case_Event" (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id BIGINT NOT NULL REFERENCES "Risk_Case"(case_id) ON DELETE CASCADE,
  actor_user_id BIGINT,
  action TEXT NOT NULL,
  note TEXT,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_risk_case_event_case ON "Risk_Case_Event" (case_id, created_at);

CREATE TABLE IF NOT EXISTS "Risk_Referral" (
  referral_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id BIGINT NOT NULL REFERENCES "Risk_Case"(case_id) ON DELETE CASCADE,
  barangay_id BIGINT NOT NULL REFERENCES "Barangay"(barangay_id),
  resident_id BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  psychologist_id BIGINT NOT NULL REFERENCES "Psychologist"(psychologist_id),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  response_note TEXT,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_risk_referral_psych ON "Risk_Referral" (psychologist_id, status);
CREATE INDEX IF NOT EXISTS idx_risk_referral_case ON "Risk_Referral" (case_id);

ALTER TABLE "Risk_Case" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Risk_Alert" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Risk_Case_Event" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Risk_Referral" ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
