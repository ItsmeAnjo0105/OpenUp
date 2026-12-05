-- Psychologist client workspace: PRIVATE progress notes and follow-up reminders.
--
-- These are separate from "Session_Note", which is a session summary the
-- resident can read. Rows here are only ever returned to the psychologist who
-- wrote them, for residents who are their clients (enforced by the API). No
-- resident, LGU or admin endpoint reads these tables, and the public database
-- roles have no access at all.
-- Safe to run more than once. Run in the Supabase SQL Editor.

CREATE TABLE IF NOT EXISTS "Client_Progress_Note" (
  note_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  psychologist_id BIGINT NOT NULL REFERENCES "Psychologist"(psychologist_id) ON DELETE CASCADE,
  resident_id BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  booking_id BIGINT REFERENCES "Booking"(booking_id) ON DELETE SET NULL,
  session_date DATE,
  title TEXT NOT NULL,
  observations TEXT,
  follow_up_plan TEXT,
  additional_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS client_progress_note_owner_idx ON "Client_Progress_Note"(psychologist_id, resident_id, session_date DESC);

CREATE TABLE IF NOT EXISTS "Client_Follow_Up" (
  follow_up_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  psychologist_id BIGINT NOT NULL REFERENCES "Psychologist"(psychologist_id) ON DELETE CASCADE,
  resident_id BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  due_date DATE NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  completed_at TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_follow_up_owner_idx ON "Client_Follow_Up"(psychologist_id, status, due_date);

ALTER TABLE "Client_Progress_Note" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Client_Follow_Up" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "Client_Progress_Note", "Client_Follow_Up" FROM anon, authenticated;
