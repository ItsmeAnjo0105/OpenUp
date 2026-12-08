-- Final-defense panel recommendations.
--   1. LGU role-based access: LGU Administrator, GAD Personnel, SK Personnel
--   2. Barangay wellness programs (managed by the LGU Administrator; GAD and SK
--      help with gender- and youth-focused programs)
--   3. Resident appointment rescheduling requests (with a required reason)
--   4. Rescheduling policies the Super Admin can change
--
-- Safe to run more than once. Run in the Supabase SQL Editor. Nothing existing
-- is renamed or removed: every current LGU account becomes an LGU Administrator.

-- 1. LGU roles -----------------------------------------------------------------
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS lgu_role TEXT,                      -- 'admin' | 'gad' | 'sk' (role = 'lgu' only)
  ADD COLUMN IF NOT EXISTS created_by INT REFERENCES "User"(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS invite_token_hash TEXT,             -- sha256 of the one-time setup link token
  ADD COLUMN IF NOT EXISTS invite_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ;

DO $$ BEGIN
  ALTER TABLE "User" ADD CONSTRAINT user_lgu_role_ok
    CHECK (lgu_role IS NULL OR (role = 'lgu' AND lgu_role IN ('admin', 'gad', 'sk')));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Every existing barangay login is the barangay's LGU Administrator.
UPDATE "User" SET lgu_role = 'admin' WHERE role = 'lgu' AND lgu_role IS NULL;

-- One LGU Administrator per barangay (GAD and SK personnel can be several).
CREATE UNIQUE INDEX IF NOT EXISTS user_one_lgu_admin_per_barangay
  ON "User"(barangay_id) WHERE role = 'lgu' AND lgu_role = 'admin';

-- 2. Barangay wellness programs ------------------------------------------------
CREATE TABLE IF NOT EXISTS "Wellness_Program" (
  program_id BIGSERIAL PRIMARY KEY,
  barangay_id BIGINT NOT NULL REFERENCES "Barangay"(barangay_id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  focus TEXT NOT NULL DEFAULT 'general' CHECK (focus IN ('general', 'gender', 'youth')),
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'ongoing', 'completed', 'cancelled')),
  start_date DATE,
  end_date DATE,
  venue TEXT,
  target_participants INT CHECK (target_participants IS NULL OR target_participants >= 0),
  actual_participants INT CHECK (actual_participants IS NULL OR actual_participants >= 0),
  outcome_notes TEXT,            -- aggregated outcomes only, never resident names
  created_by INT REFERENCES "User"(user_id) ON DELETE SET NULL,
  updated_by INT REFERENCES "User"(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wellness_program_barangay ON "Wellness_Program"(barangay_id, start_date DESC);
ALTER TABLE "Wellness_Program" ENABLE ROW LEVEL SECURITY;

-- 3. Rescheduling requests -----------------------------------------------------
CREATE TABLE IF NOT EXISTS "Reschedule_Request" (
  request_id BIGSERIAL PRIMARY KEY,
  booking_id BIGINT NOT NULL REFERENCES "Booking"(booking_id) ON DELETE CASCADE,
  resident_id INT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  psychologist_id BIGINT NOT NULL,
  original_schedule TIMESTAMPTZ NOT NULL,
  requested_schedule TIMESTAMPTZ NOT NULL,
  reason_code TEXT NOT NULL CHECK (reason_code IN ('personal', 'work_school', 'health', 'family', 'transportation', 'emergency', 'conflict', 'other')),
  reason_details TEXT,
  was_paid BOOLEAN NOT NULL DEFAULT false,
  urgent BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn', 'expired')),
  decision_note TEXT,
  decided_by INT REFERENCES "User"(user_id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  final_schedule TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT reschedule_other_needs_details CHECK (reason_code <> 'other' OR length(trim(coalesce(reason_details, ''))) >= 3)
);
-- One open request per appointment.
CREATE UNIQUE INDEX IF NOT EXISTS reschedule_one_pending_per_booking ON "Reschedule_Request"(booking_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS reschedule_by_psychologist ON "Reschedule_Request"(psychologist_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS reschedule_by_resident ON "Reschedule_Request"(resident_id, created_at DESC);
ALTER TABLE "Reschedule_Request" ENABLE ROW LEVEL SECURITY;

-- 4. Rescheduling policies (Super Admin > Settings) -----------------------------
INSERT INTO "Platform_Setting" (key, value, description, updated_at) VALUES
  ('reschedule_max_requests', '2', 'Rescheduling: maximum requests per appointment', now()),
  ('reschedule_min_hours', '24', 'Rescheduling: minimum hours before the appointment to request a change', now()),
  ('reschedule_require_approval', 'true', 'Rescheduling: psychologist must approve (false = approve automatically when the time is free)', now()),
  ('reschedule_allow_urgent', 'true', 'Rescheduling: allow urgent requests inside the minimum notice (marked Urgent for the psychologist)', now())
ON CONFLICT (key) DO NOTHING;

NOTIFY pgrst, 'reload schema';
