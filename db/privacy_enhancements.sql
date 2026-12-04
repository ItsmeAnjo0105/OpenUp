-- Privacy & data protection enhancements.
--
-- 1. Privacy_Policy_Version  -- every policy version is kept. The admin drafts,
--    then publishes; a version marked requires_reconsent asks everyone to agree
--    again, a minor version does not. Consent records keep the version text they
--    accepted, so old versions and their acceptances stay auditable.
-- 2. User_Consent.optional_consents -- separate, optional permissions that a
--    user can grant or withdraw without losing access to OpenUp:
--      ai_companion   messages to the AI Crisis Companion are processed by an AI service
--      share_wellness psychologists the user books can see their mood check-ins
--                     and assessment results
-- 3. Data_Request -- a user's request to access, correct or delete their data,
--    or for privacy help. Handled by an admin; nothing is deleted automatically.
-- 4. Audit_Log -- append-only record of sensitive actions (who, role, action,
--    which record, when, success/failure). A trigger blocks UPDATE and DELETE so
--    entries cannot be altered or removed, even by the server.
--
-- Run once in the Supabase SQL Editor. Safe to re-run.

CREATE TABLE IF NOT EXISTS "Privacy_Policy_Version" (
  version_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  version TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL DEFAULT 'OpenUp Privacy Policy',
  summary_of_changes TEXT,
  content TEXT NOT NULL,
  effective_date DATE,
  requires_reconsent BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  published_by BIGINT
);
CREATE INDEX IF NOT EXISTS idx_policy_version_published ON "Privacy_Policy_Version" (published_at DESC) WHERE status = 'published';

ALTER TABLE "User_Consent"
  ADD COLUMN IF NOT EXISTS optional_consents JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE "User_Consent_Event"
  ADD COLUMN IF NOT EXISTS details JSONB;
ALTER TABLE "User_Consent_Event" DROP CONSTRAINT IF EXISTS "User_Consent_Event_action_check";
ALTER TABLE "User_Consent_Event" DROP CONSTRAINT IF EXISTS user_consent_event_action_check;
ALTER TABLE "User_Consent_Event" ADD CONSTRAINT user_consent_event_action_check
  CHECK (action IN ('accepted', 'declined', 'withdrawn', 'optional_updated'));

CREATE TABLE IF NOT EXISTS "Data_Request" (
  request_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  request_type TEXT NOT NULL CHECK (request_type IN ('access', 'correction', 'deletion', 'assistance')),
  details TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_review', 'completed', 'rejected', 'cancelled')),
  admin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolved_by BIGINT
);
CREATE INDEX IF NOT EXISTS idx_data_request_user ON "Data_Request" (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_data_request_status ON "Data_Request" (status, created_at);

CREATE TABLE IF NOT EXISTS "Audit_Log" (
  log_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id BIGINT,
  actor_role TEXT,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure')),
  status_code INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON "Audit_Log" (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON "Audit_Log" (actor_user_id, created_at DESC);

-- Append-only: entries can be added, never changed or removed.
CREATE OR REPLACE FUNCTION audit_log_is_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Audit log entries cannot be modified or deleted';
END;
$$;
DROP TRIGGER IF EXISTS trg_audit_log_append_only ON "Audit_Log";
CREATE TRIGGER trg_audit_log_append_only
  BEFORE UPDATE OR DELETE ON "Audit_Log"
  FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();

ALTER TABLE "Privacy_Policy_Version" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Data_Request" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Audit_Log" ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
