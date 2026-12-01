-- Privacy & Consent for Residents, Psychologists and LGU (barangay) accounts.
--
-- "User_Consent" holds exactly ONE row per user -- their current decision --
-- so logging in again never creates another record. Accepting, declining or
-- withdrawing updates that row in place.
--   status          accepted | declined | withdrawn
--   policy_version  the Privacy Policy version the decision applies to. When
--                   the server's PRIVACY_POLICY_VERSION changes, anyone whose
--                   accepted version differs is asked to consent again.
--   consented_at    when the user last ACCEPTED (null if they never have)
--   updated_at      last change to this row (any decision)
--
-- "User_Consent_Event" is the audit trail: one row per actual decision
-- (never per login), so there is a history of when consent was given,
-- declined, renewed for a new version, or withdrawn.
--
-- The server checks this table on every request from a resident,
-- psychologist or LGU account, so consent can't be bypassed from the browser.
--
-- Run once in the Supabase SQL Editor (Dashboard > SQL Editor > New query).
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS "User_Consent" (
  user_id BIGINT PRIMARY KEY REFERENCES "User"(user_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('resident', 'psychologist', 'lgu', 'admin')),
  status TEXT NOT NULL CHECK (status IN ('accepted', 'declined', 'withdrawn')),
  policy_version TEXT NOT NULL,
  consented_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "User_Consent_Event" (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('accepted', 'declined', 'withdrawn')),
  policy_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_user_consent_event_user
  ON "User_Consent_Event" (user_id, created_at DESC);

ALTER TABLE "User_Consent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User_Consent_Event" ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
