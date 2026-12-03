-- Email-verified registration + Google sign-in.
--
-- Email sign-up no longer creates the account immediately. The details are
-- held in "Registration_Verification" (one row per email, replaced on each
-- new attempt) with a hashed 6-digit code that expires after 5 minutes.
-- The "User" row is only created once the code is verified, so an
-- unverified address never becomes an account.
--
-- Google sign-in: "User".google_uid links an account to its Google identity
-- (unique, so one Google account can never create two users), and
-- auth_provider records how the account was created.
--
-- Run once in the Supabase SQL Editor. Safe to re-run.

CREATE TABLE IF NOT EXISTS "Registration_Verification" (
  email TEXT PRIMARY KEY,                 -- lower-cased
  code_hash TEXT NOT NULL,                -- sha256, never the plain code
  payload JSONB NOT NULL,                 -- name, role, barangay_id, password_hash, psychologist fields
  attempts INT NOT NULL DEFAULT 0,        -- wrong guesses for the current code
  expires_at TIMESTAMPTZ NOT NULL,
  last_sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE "Registration_Verification" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS google_uid TEXT,
  ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'password';

CREATE UNIQUE INDEX IF NOT EXISTS uniq_user_google_uid
  ON "User" (google_uid) WHERE google_uid IS NOT NULL;

NOTIFY pgrst, 'reload schema';
