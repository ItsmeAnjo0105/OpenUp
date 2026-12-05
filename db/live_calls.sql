-- Live calls: incoming-call log, group session audio calls (participant
-- statuses, join/leave times) and richer emergency escalations.
-- Safe to run more than once. Run in the Supabase SQL Editor.

-- 1. Every ring (1:1 and group) and how it ended.
CREATE TABLE IF NOT EXISTS "Call_Log" (
  call_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('booking', 'group')),
  ref_id       BIGINT NOT NULL,                       -- booking_id or group_session_id
  caller_id    BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL,
  callee_id    BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL,
  status       TEXT NOT NULL DEFAULT 'ringing' CHECK (status IN ('ringing', 'accepted', 'declined', 'missed', 'ended')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  answered_at  TIMESTAMPTZ,
  ended_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS call_log_ref_idx ON "Call_Log"(kind, ref_id, created_at DESC);
ALTER TABLE "Call_Log" ENABLE ROW LEVEL SECURITY;

-- 2. Group sessions: length, when the host started / ended the audio call.
ALTER TABLE "Group_Session" ADD COLUMN IF NOT EXISTS duration_minutes INT NOT NULL DEFAULT 90;
ALTER TABLE "Group_Session" ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
ALTER TABLE "Group_Session" ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ;

-- 3. Each registered resident's status for the call, and attendance times.
ALTER TABLE "Group_Session_Participant" ADD COLUMN IF NOT EXISTS invite_status TEXT NOT NULL DEFAULT 'invited';
DO $$ BEGIN
  ALTER TABLE "Group_Session_Participant" ADD CONSTRAINT gsp_invite_status_check
    CHECK (invite_status IN ('invited', 'accepted', 'declined', 'joined', 'missed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE "Group_Session_Participant" ADD COLUMN IF NOT EXISTS responded_at TIMESTAMPTZ;
ALTER TABLE "Group_Session_Participant" ADD COLUMN IF NOT EXISTS call_joined_at TIMESTAMPTZ;  -- first time they entered the call
ALTER TABLE "Group_Session_Participant" ADD COLUMN IF NOT EXISTS call_left_at TIMESTAMPTZ;    -- last time they left it
ALTER TABLE "Group_Session_Participant" ADD COLUMN IF NOT EXISTS call_seconds INT NOT NULL DEFAULT 0; -- total time in the call

-- 4. Emergency escalations: the reason and details the psychologist recorded.
ALTER TABLE "Emergency_Escalation" ADD COLUMN IF NOT EXISTS reason TEXT;
ALTER TABLE "Emergency_Escalation" ADD COLUMN IF NOT EXISTS immediate_danger BOOLEAN;
ALTER TABLE "Emergency_Escalation" ADD COLUMN IF NOT EXISTS location TEXT;
ALTER TABLE "Emergency_Escalation" ADD COLUMN IF NOT EXISTS source TEXT;  -- 'call' when raised from the call panel
