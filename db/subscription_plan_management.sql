-- Full Super Admin control of subscription plans (Admin > Subscriptions).
--
-- Adds the plan details that were shown on plan cards but could not be edited,
-- plus snapshots so editing a plan never changes what someone already bought.
-- Safe to run more than once. Run in the Supabase SQL Editor.
--
-- Nothing here changes existing rows' values: new columns are NULL or take the
-- value the system already used (12-month LGU terms stay as they are, resident
-- plans stay monthly and auto-renewing).

-- 1. Barangay (LGU) plans ----------------------------------------------------
ALTER TABLE "Subscription_Plan"
  -- Counseling sessions the plan advertises. NULL = show the automatic
  -- estimate (Care Credits / average verified psychologist rate) as before.
  ADD COLUMN IF NOT EXISTS sessions_included INT,
  -- LGU modules included. NULL/empty = the standard core module list.
  ADD COLUMN IF NOT EXISTS modules TEXT[],
  -- Badge text shown when the plan is featured (default "Most Popular").
  ADD COLUMN IF NOT EXISTS badge_label TEXT,
  -- Renewal setting: can a barangay request this same plan again for its next term?
  ADD COLUMN IF NOT EXISTS is_renewable BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

DO $$ BEGIN
  ALTER TABLE "Subscription_Plan" ADD CONSTRAINT subscription_plan_sessions_ok
    CHECK (sessions_included IS NULL OR sessions_included >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Snapshot of the plan exactly as it was when the barangay requested it /
-- when the term started. price, care_credits and validity_months were already
-- copied; this keeps sessions, modules and benefits too.
ALTER TABLE "Subscription_Request"
  ADD COLUMN IF NOT EXISTS sessions_included INT,
  ADD COLUMN IF NOT EXISTS plan_snapshot JSONB;
ALTER TABLE "Subscription"
  ADD COLUMN IF NOT EXISTS sessions_included INT,
  ADD COLUMN IF NOT EXISTS plan_snapshot JSONB;

-- 2. Resident plans (OpenUp Basic / Plus / Premium) ---------------------------
ALTER TABLE "Resident_Plan"
  -- Length of one paid period. 1 = monthly (the current behaviour).
  ADD COLUMN IF NOT EXISTS duration_months INT NOT NULL DEFAULT 1,
  -- 'recurring' renews automatically each period; 'one_time' ends after one period.
  ADD COLUMN IF NOT EXISTS billing_type TEXT NOT NULL DEFAULT 'recurring',
  ADD COLUMN IF NOT EXISTS badge_label TEXT,
  ADD COLUMN IF NOT EXISTS suggested_for TEXT;

DO $$ BEGIN
  ALTER TABLE "Resident_Plan" ADD CONSTRAINT resident_plan_duration_ok CHECK (duration_months BETWEEN 1 AND 12);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "Resident_Plan" ADD CONSTRAINT resident_plan_billing_ok CHECK (billing_type IN ('recurring', 'one_time'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The featured plan's badge text (the resident page used to hard-code "Most popular").
UPDATE "Resident_Plan" SET badge_label = 'Most popular' WHERE badge_label IS NULL;

-- Snapshot of the resident plan on each payment (name, price, period, benefits).
ALTER TABLE "Resident_Subscription_Payment" ADD COLUMN IF NOT EXISTS plan_snapshot JSONB;

NOTIFY pgrst, 'reload schema';
