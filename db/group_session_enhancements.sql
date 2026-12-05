-- Group Sessions: session type, description, location, cancellation details and
-- real attendance. Extends the existing tables (no new tables).
-- Safe to run more than once. Run in the Supabase SQL Editor.

ALTER TABLE "Group_Session" ADD COLUMN IF NOT EXISTS session_type TEXT NOT NULL DEFAULT 'online';
ALTER TABLE "Group_Session" ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE "Group_Session" ADD COLUMN IF NOT EXISTS location TEXT;          -- where to meet, for face-to-face sessions
ALTER TABLE "Group_Session" ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
ALTER TABLE "Group_Session" ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE "Group_Session" ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE "Group_Session" ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
DO $$ BEGIN
  ALTER TABLE "Group_Session" ADD CONSTRAINT group_session_type_check CHECK (session_type IN ('online', 'face_to_face'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Attendance: NULL = not recorded yet, true = attended, false = did not attend.
ALTER TABLE "Group_Session_Participant" ADD COLUMN IF NOT EXISTS attended BOOLEAN;
ALTER TABLE "Group_Session_Participant" ADD COLUMN IF NOT EXISTS attendance_marked_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS group_session_host_idx ON "Group_Session"(psychologist_id, schedule);
ALTER TABLE "Group_Session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Group_Session_Participant" ENABLE ROW LEVEL SECURITY;
