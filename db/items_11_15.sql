-- Items 11-15: barangay contact number, Care Credit issuing records,
-- downloadable resources, AI Companion psychologist requests / trusted-person
-- alerts, and subscription & session earnings settings.
-- Safe to run more than once. Run in the Supabase SQL Editor.

-- 14. The barangay's official contact number (replaces "Contact name" in onboarding).
--     Existing account names (User.name) are kept as they are.
ALTER TABLE "Barangay" ADD COLUMN IF NOT EXISTS contact_number TEXT;

-- 13. Who issued each Care Credit, and a transaction reference.
ALTER TABLE "Care_Credit" ADD COLUMN IF NOT EXISTS issued_by BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL;
ALTER TABLE "Care_Credit" ADD COLUMN IF NOT EXISTS reference TEXT;
CREATE INDEX IF NOT EXISTS care_credit_reference_idx ON "Care_Credit"(reference);

-- 13. "Every resident" issues only to ACTIVE resident accounts (deactivated or
--     suspended accounts no longer receive credits). Same budget checks as before.
CREATE OR REPLACE FUNCTION allocate_care_credits_bulk(p_barangay_id INT, p_amount NUMERIC) RETURNS JSON
LANGUAGE plpgsql
AS $$
DECLARE
  v_sub_status TEXT;
  v_budget RECORD;
  v_count INT;
  v_total NUMERIC;
BEGIN
  SELECT status INTO v_sub_status FROM "Subscription" WHERE barangay_id = p_barangay_id;
  IF v_sub_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'SUBSCRIPTION_INACTIVE';
  END IF;

  SELECT * INTO v_budget FROM "Budget" WHERE barangay_id = p_barangay_id FOR UPDATE;
  IF v_budget IS NULL THEN
    RAISE EXCEPTION 'NO_BUDGET_FOR_BARANGAY';
  END IF;

  SELECT count(*) INTO v_count FROM "User"
  WHERE barangay_id = p_barangay_id AND role = 'resident' AND lower(COALESCE(status, 'active')) = 'active';

  IF v_count = 0 THEN
    RETURN json_build_object('credits_issued', 0, 'total_amount', 0);
  END IF;

  v_total := p_amount * v_count;

  IF (v_budget.total_funded - v_budget.total_spent) < v_total THEN
    RAISE EXCEPTION 'INSUFFICIENT_BUDGET';
  END IF;

  UPDATE "Budget" SET total_spent = total_spent + v_total WHERE budget_id = v_budget.budget_id;

  INSERT INTO "Care_Credit" (barangay_id, resident_id, amount, status)
  SELECT p_barangay_id, user_id, p_amount, 'available'
  FROM "User" WHERE barangay_id = p_barangay_id AND role = 'resident' AND lower(COALESCE(status, 'active')) = 'active';

  RETURN json_build_object('credits_issued', v_count, 'total_amount', v_total);
END;
$$;

-- 11. AI Crisis Companion -> "Connect to Psychologist" requests.
CREATE TABLE IF NOT EXISTS "Assistance_Request" (
  request_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  resident_id     BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  psychologist_id BIGINT NOT NULL REFERENCES "Psychologist"(psychologist_id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  urgency         TEXT NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal', 'critical')),
  source          TEXT NOT NULL DEFAULT 'ai_companion',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS assistance_request_psych_idx ON "Assistance_Request"(psychologist_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS assistance_request_resident_idx ON "Assistance_Request"(resident_id, created_at DESC);
ALTER TABLE "Assistance_Request" ENABLE ROW LEVEL SECURITY;

-- 11. Critical-distress incidents found in AI Companion conversations (no
--     message text is stored here, only that it happened and how serious).
CREATE TABLE IF NOT EXISTS "Crisis_Incident" (
  incident_id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  conversation_id BIGINT,
  level           TEXT NOT NULL CHECK (level IN ('concern', 'critical')),
  detected_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crisis_incident_user_idx ON "Crisis_Incident"(user_id, detected_at DESC);
ALTER TABLE "Crisis_Incident" ENABLE ROW LEVEL SECURITY;

-- 11. Trusted person: consent to be notified, and whether to notify automatically
--     when a critical situation is detected.
ALTER TABLE "Trusted_Contact" ADD COLUMN IF NOT EXISTS notify_consent BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Trusted_Contact" ADD COLUMN IF NOT EXISTS notify_consent_at TIMESTAMPTZ;
ALTER TABLE "Trusted_Contact" ADD COLUMN IF NOT EXISTS auto_notify_critical BOOLEAN NOT NULL DEFAULT false;

-- 11. Every notification attempt to a trusted person and its real outcome.
ALTER TABLE "Crisis_Alert" ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE "Crisis_Alert" ADD COLUMN IF NOT EXISTS channel TEXT;          -- 'email' | 'sms'
ALTER TABLE "Crisis_Alert" ADD COLUMN IF NOT EXISTS error TEXT;
ALTER TABLE "Crisis_Alert" ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
ALTER TABLE "Crisis_Alert" ADD COLUMN IF NOT EXISTS incident_id BIGINT;
ALTER TABLE "Crisis_Alert" ADD COLUMN IF NOT EXISTS automatic BOOLEAN NOT NULL DEFAULT false;
DO $$ BEGIN
  ALTER TABLE "Crisis_Alert" ADD CONSTRAINT crisis_alert_status_check CHECK (status IN ('pending', 'sent', 'failed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 15. Financial settings (Super Admin), each change recorded.
--     session_commission_pct            platform share of each session payment (was a fixed 20 %)
--     care_credit_peso_value            how many pesos one Care Credit is worth (deducted from LGU subscription revenue)
--     subscription_other_deduction_pct  other deductions on subscription payments, e.g. payment gateway fees
--     session_other_deduction_pct       other deductions on psychologist session payouts
INSERT INTO "Platform_Setting"(key, value, description) VALUES
  ('session_commission_pct', '20', 'Platform commission on each counseling session payment (%)'),
  ('care_credit_peso_value', '1', 'Peso value of one Care Credit, deducted from LGU subscription revenue'),
  ('subscription_other_deduction_pct', '0', 'Other deductions on subscription payments, e.g. payment gateway fees (%)'),
  ('session_other_deduction_pct', '0', 'Other deductions on psychologist session earnings (%)')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS "Financial_Setting_Change" (
  change_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key         TEXT NOT NULL,
  old_value   TEXT,
  new_value   TEXT NOT NULL,
  changed_by  BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL,
  reason      TEXT,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE "Financial_Setting_Change" ENABLE ROW LEVEL SECURITY;

-- 15. New session payments use the configured commission (the database
--     functions that create payments still write 20 %; this sets the real
--     split from the setting). Payments already recorded keep their split.
CREATE OR REPLACE FUNCTION apply_session_commission() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE v_pct NUMERIC;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.amount IS NOT DISTINCT FROM OLD.amount THEN RETURN NEW; END IF;
  IF NEW.status IN ('paid', 'refunded') AND TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
  SELECT NULLIF(value, '')::NUMERIC INTO v_pct FROM "Platform_Setting" WHERE key = 'session_commission_pct';
  IF v_pct IS NULL OR v_pct < 0 OR v_pct > 100 THEN v_pct := 20; END IF;
  NEW.platform_fee := ROUND(NEW.amount * v_pct / 100, 2);
  NEW.psychologist_payout := NEW.amount - NEW.platform_fee;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS payment_commission_trg ON "Payment";
CREATE TRIGGER payment_commission_trg BEFORE INSERT OR UPDATE OF amount ON "Payment"
  FOR EACH ROW EXECUTE FUNCTION apply_session_commission();
