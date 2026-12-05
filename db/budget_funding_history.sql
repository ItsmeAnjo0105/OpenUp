-- Itemized budget funding history for the LGU "Funding & Budget Analytics" page.
--
-- Until now an admin top-up (fund_barangay_budget) only increased
-- Budget.total_funded, so there was no record of WHEN or HOW MUCH each top-up
-- was. This adds a small append-only log and makes the same function write to it
-- inside the same transaction, so the log can never disagree with the total.
--
-- Plan allowances are already itemized in Subscription_Credit_Issuance, and
-- spending is itemized by the Care_Credit rows issued to residents, so neither
-- needs a new table. Funding/spending that happened before this file was run is
-- shown on the page as one "recorded before itemized history" line, so totals
-- always reconcile.
--
-- Barangay (LGU) accounts can only READ their own rows through the server; only
-- the Super Admin funding route writes here. RLS is on with no policies, like the
-- other tables (the server uses the service role).
--
-- Run once in the Supabase SQL Editor. Safe to re-run.

CREATE TABLE IF NOT EXISTS "Budget_Funding" (
  funding_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  barangay_id BIGINT NOT NULL REFERENCES "Barangay"(barangay_id),
  amount NUMERIC NOT NULL CHECK (amount > 0),
  source TEXT NOT NULL DEFAULT 'admin',
  funded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_budget_funding_barangay ON "Budget_Funding" (barangay_id, funded_at DESC);
ALTER TABLE "Budget_Funding" ENABLE ROW LEVEL SECURITY;

-- Same behaviour and signature as before (see db/budget_and_subscription.sql),
-- plus one log row per top-up.
CREATE OR REPLACE FUNCTION fund_barangay_budget(p_barangay_id INT, p_amount NUMERIC) RETURNS JSON
LANGUAGE plpgsql
AS $$
DECLARE
  v_budget RECORD;
  v_sub_status TEXT;
BEGIN
  SELECT status INTO v_sub_status FROM "Subscription" WHERE barangay_id = p_barangay_id;

  IF v_sub_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'SUBSCRIPTION_INACTIVE';
  END IF;

  INSERT INTO "Budget" (barangay_id, total_funded, total_spent)
  VALUES (p_barangay_id, p_amount, 0)
  ON CONFLICT (barangay_id) DO UPDATE SET total_funded = "Budget".total_funded + EXCLUDED.total_funded
  RETURNING * INTO v_budget;

  INSERT INTO "Budget_Funding" (barangay_id, amount, source) VALUES (p_barangay_id, p_amount, 'admin');

  RETURN row_to_json(v_budget);
END;
$$;
