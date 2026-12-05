-- Resident personal subscriptions: OpenUp Basic (free), Plus (P99/mo), Premium (P199/mo).
-- See server/residentSubscriptions.js. Completely separate from the barangay
-- (LGU) subscription and Care Credits: nothing here touches Budget, Care_Credit,
-- Booking or Payment.
--
-- Run once in the Supabase SQL Editor.

-- One row per resident: their current personal plan. No row (or an expired one)
-- means OpenUp Basic. Past periods live in the payment and event tables below.
CREATE TABLE IF NOT EXISTS "Resident_Subscription" (
  subscription_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  resident_id INT NOT NULL UNIQUE REFERENCES "User"(user_id) ON DELETE CASCADE,
  plan TEXT NOT NULL CHECK (plan IN ('plus', 'premium')),
  price NUMERIC(10,2) NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending_payment', 'active', 'past_due', 'expired', 'cancelled')),
  auto_renew BOOLEAN NOT NULL DEFAULT true,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
  pending_plan TEXT CHECK (pending_plan IN ('plus')),   -- a downgrade that starts next period
  started_at TIMESTAMPTZ,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,                      -- = expiration date
  next_billing_date TIMESTAMPTZ,
  grace_until TIMESTAMPTZ,                             -- renewal unpaid: access kept until this time
  cancelled_at TIMESTAMPTZ,
  renewal_reminder_for TIMESTAMPTZ,                    -- period end the reminder was sent for
  payment_method TEXT,                                 -- 'demo' | 'paymongo'
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every charge: first payment, renewals and upgrades. Never deleted.
CREATE TABLE IF NOT EXISTS "Resident_Subscription_Payment" (
  payment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  resident_id INT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  plan TEXT NOT NULL CHECK (plan IN ('plus', 'premium')),
  kind TEXT NOT NULL CHECK (kind IN ('new', 'renewal', 'upgrade')),
  amount NUMERIC(10,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'cancelled')),
  period_start TIMESTAMPTZ,
  period_end TIMESTAMPTZ,
  payment_method TEXT,                                 -- 'demo' | 'paymongo'
  reference TEXT UNIQUE,                               -- receipt / reference number once paid
  paymongo_checkout_session_id TEXT,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS resident_sub_payment_resident_idx ON "Resident_Subscription_Payment" (resident_id, created_at DESC);

-- Plain-language history: subscribed, upgraded, downgrade scheduled, cancelled, renewed, expired...
CREATE TABLE IF NOT EXISTS "Resident_Subscription_Event" (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  resident_id INT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  from_plan TEXT,
  to_plan TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS resident_sub_event_resident_idx ON "Resident_Subscription_Event" (resident_id, created_at DESC);

-- Only the server (service role) reads and writes these tables.
ALTER TABLE "Resident_Subscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Resident_Subscription_Payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Resident_Subscription_Event" ENABLE ROW LEVEL SECURITY;
