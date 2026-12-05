-- Editable plan details for the Super Admin (Admin > Subscriptions & Funding).
--
-- 1. Barangay plans: "Suggested for" text shown on the LGU plan cards.
-- 2. Resident plans (OpenUp Basic / Plus / Premium) move from code to this
--    table so the Super Admin can edit name, description, price, AI daily
--    limit, benefits, "Most popular" and availability. Price changes apply to
--    new subscriptions and to the next renewal -- never to a month already paid.
--
-- Run once in the Supabase SQL Editor.
ALTER TABLE "Subscription_Plan" ADD COLUMN IF NOT EXISTS suggested_for TEXT;

CREATE TABLE IF NOT EXISTS "Resident_Plan" (
  plan_key TEXT PRIMARY KEY CHECK (plan_key IN ('basic', 'plus', 'premium')),
  name TEXT NOT NULL,
  description TEXT,
  price NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  ai_daily_limit INT CHECK (ai_daily_limit IS NULL OR ai_daily_limit > 0),   -- NULL = unlimited
  features TEXT[] NOT NULL DEFAULT '{}',
  is_featured BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT resident_basic_is_free CHECK (plan_key <> 'basic' OR (price = 0 AND is_active))
);
ALTER TABLE "Resident_Plan" ENABLE ROW LEVEL SECURITY;

INSERT INTO "Resident_Plan" (plan_key, name, description, price, ai_daily_limit, features, is_featured) VALUES
  ('basic', 'OpenUp Basic', 'Essential mental wellness support, free for every resident.', 0, 25,
    ARRAY['Daily emotional check-in', 'Monthly wellness check-in', 'Personal journal', 'Community access', 'Basic wellness resources', 'Your wellness history', 'Crisis help & hotlines, always'], false),
  ('plus', 'OpenUp Plus', 'More tools to understand your wellness and build healthy habits.', 99, 200,
    ARRAY['Everything in Basic', 'Advanced wellness trends', 'Personalized wellness plans', 'Journal customization', 'Downloadable wellness reports', 'Custom reminders & goals'], true),
  ('premium', 'OpenUp Premium', 'The most complete set of insights, reports and reflection tools.', 199, NULL,
    ARRAY['Everything in Plus', 'Detailed wellness insights', 'Extended progress reports', 'More journaling & reflection tools', 'More personalization', 'Priority technical support'], false)
ON CONFLICT (plan_key) DO NOTHING;
