-- Role-specific Privacy Policy versions.
--
-- Barangay Administrators (role 'lgu') get their own "Barangay Administrator
-- Privacy & Confidentiality Agreement", versioned separately from the policy
-- residents and psychologists agree to. Each policy version now says who it
-- is for:
--   general  residents and psychologists (the existing policy, e.g. 2.0)
--   lgu      Barangay Administrators (versions named like "LGU-1.0")
-- Existing versions become 'general'. Version names stay unique across both.
--
-- Run once in the Supabase SQL Editor after db/privacy_enhancements.sql.
-- Safe to re-run.

ALTER TABLE "Privacy_Policy_Version"
  ADD COLUMN IF NOT EXISTS audience TEXT NOT NULL DEFAULT 'general';
ALTER TABLE "Privacy_Policy_Version" DROP CONSTRAINT IF EXISTS privacy_policy_version_audience_check;
ALTER TABLE "Privacy_Policy_Version" ADD CONSTRAINT privacy_policy_version_audience_check
  CHECK (audience IN ('general', 'lgu'));

DROP INDEX IF EXISTS idx_policy_version_published;
CREATE INDEX IF NOT EXISTS idx_policy_version_published
  ON "Privacy_Policy_Version" (audience, published_at DESC) WHERE status = 'published';

NOTIFY pgrst, 'reload schema';
