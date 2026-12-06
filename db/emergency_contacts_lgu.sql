-- Barangay emergency contacts managed by the Barangay Admin, verified by the
-- Super Admin. Safe to run more than once. Run in the Supabase SQL Editor.
--
-- status          verified  -> shown to residents (when active)
--                 pending   -> new contact waiting for Super Admin approval (not shown yet)
--                 rejected  -> not approved (reason kept)
-- pending_changes an edit to a VERIFIED contact waiting for approval; residents
--                 keep seeing the current verified details until it is approved.
-- is_active       false = hidden from residents at once (e.g. a number no longer works)

ALTER TABLE "Emergency_Contact" ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'other';
DO $$ BEGIN
  ALTER TABLE "Emergency_Contact" ADD CONSTRAINT emergency_contact_category_check
    CHECK (category IN ('health_center', 'emergency_team', 'barangay_hall', 'mental_health', 'police', 'fire', 'hospital', 'other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE "Emergency_Contact" ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Emergency_Contact" ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'verified';
DO $$ BEGIN
  ALTER TABLE "Emergency_Contact" ADD CONSTRAINT emergency_contact_status_check CHECK (status IN ('verified', 'pending', 'rejected'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE "Emergency_Contact" ADD COLUMN IF NOT EXISTS pending_changes JSONB;
ALTER TABLE "Emergency_Contact" ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE "Emergency_Contact" ADD COLUMN IF NOT EXISTS created_by BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL;
ALTER TABLE "Emergency_Contact" ADD COLUMN IF NOT EXISTS updated_by BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL;
ALTER TABLE "Emergency_Contact" ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
ALTER TABLE "Emergency_Contact" ADD COLUMN IF NOT EXISTS verified_by BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL;
ALTER TABLE "Emergency_Contact" ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS emergency_contact_barangay_idx ON "Emergency_Contact"(barangay_id, status, is_active);

-- Every add / edit / approval / rejection / (de)activation, with who and when.
CREATE TABLE IF NOT EXISTS "Emergency_Contact_Change" (
  change_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  contact_id  BIGINT REFERENCES "Emergency_Contact"(contact_id) ON DELETE SET NULL,
  barangay_id BIGINT,
  action      TEXT NOT NULL,           -- created | edited | edit_submitted | approved | rejected | activated | deactivated | deleted
  actor_id    BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL,
  actor_role  TEXT,
  details     JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS emergency_contact_change_idx ON "Emergency_Contact_Change"(contact_id, created_at DESC);
ALTER TABLE "Emergency_Contact_Change" ENABLE ROW LEVEL SECURITY;
