-- Private psychologist ratings & feedback, and psychologist reports.
--
-- Who can see what
--  - Residents submit; they never read ratings/feedback back (not even their own).
--  - Only Super Admins (role 'admin') read individual feedback, reports and evidence,
--    through the server (service role). RLS is on with NO policies, so the
--    anon/authenticated keys can't read or write these tables directly.
--  - Psychologists never see who rated or reported them.
-- Written feedback, report descriptions and admin notes are encrypted by the
-- server (MESSAGE_ENCRYPTION_KEY) before they are stored.

-- 1) Rating & feedback: one per completed session (also records a "skip").
CREATE TABLE IF NOT EXISTS "Session_Feedback" (
  feedback_id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id      BIGINT NOT NULL UNIQUE REFERENCES "Booking"(booking_id) ON DELETE CASCADE,
  psychologist_id BIGINT NOT NULL REFERENCES "Psychologist"(psychologist_id) ON DELETE CASCADE,
  resident_id     BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  rating          SMALLINT CHECK (rating BETWEEN 1 AND 5),
  feedback        TEXT,
  skipped         BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (skipped OR rating IS NOT NULL OR feedback IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS session_feedback_psych_idx ON "Session_Feedback"(psychologist_id, created_at DESC);

-- 2) Reports about a psychologist (separate from ratings).
CREATE TABLE IF NOT EXISTS "Psychologist_Report" (
  report_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reference_no    TEXT NOT NULL UNIQUE,
  booking_id      BIGINT NOT NULL REFERENCES "Booking"(booking_id) ON DELETE CASCADE,
  psychologist_id BIGINT NOT NULL REFERENCES "Psychologist"(psychologist_id) ON DELETE CASCADE,
  resident_id     BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  reason          TEXT NOT NULL CHECK (reason IN (
                    'unprofessional', 'inappropriate_language', 'harassment', 'privacy_violation',
                    'personal_requests', 'no_show', 'misconduct', 'other')),
  description     TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'under_review', 'resolved', 'dismissed')),
  action_taken    TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (booking_id, resident_id)
);
CREATE INDEX IF NOT EXISTS psych_report_status_idx ON "Psychologist_Report"(status, created_at DESC);

-- Evidence files (screenshots / documents) in the private bucket below.
CREATE TABLE IF NOT EXISTS "Psychologist_Report_Evidence" (
  evidence_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_id   BIGINT NOT NULL REFERENCES "Psychologist_Report"(report_id) ON DELETE CASCADE,
  file_path   TEXT NOT NULL,
  file_name   TEXT NOT NULL,
  mime_type   TEXT NOT NULL,
  size_bytes  INTEGER NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Full history of each report: submitted, viewed, status changes, private notes.
CREATE TABLE IF NOT EXISTS "Psychologist_Report_Action" (
  action_id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_id     BIGINT NOT NULL REFERENCES "Psychologist_Report"(report_id) ON DELETE CASCADE,
  actor_user_id BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL,
  action        TEXT NOT NULL CHECK (action IN ('submitted', 'viewed', 'status_changed', 'note', 'evidence_opened')),
  from_status   TEXT,
  to_status     TEXT,
  note          TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS psych_report_action_idx ON "Psychologist_Report_Action"(report_id, created_at);

ALTER TABLE "Session_Feedback" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Psychologist_Report" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Psychologist_Report_Evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Psychologist_Report_Action" ENABLE ROW LEVEL SECURITY;

-- Private bucket for report evidence: no public URLs; Super Admins open files
-- through short-lived signed links from the server. 10 MB, PDF/JPG/PNG only.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('report-evidence', 'report-evidence', false, 10485760,
        ARRAY['application/pdf', 'image/jpeg', 'image/png'])
ON CONFLICT (id) DO NOTHING;
