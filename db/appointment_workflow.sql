-- Appointment request -> psychologist approval -> resident payment workflow.
--
-- Builds on the existing "Booking" and "Payment" rows (no new appointment
-- table). Booking.status now follows:
--
--   pending              resident requested; waiting for the psychologist ("Pending Approval")
--   awaiting_payment     psychologist accepted; slot held until payment_due_at
--   reschedule_proposed  psychologist suggested proposed_schedule; resident must answer
--   reschedule_accepted  resident accepted the new time; awaiting payment (if not yet paid)
--   reschedule_rejected  resident rejected the new time; slot released
--   confirmed            payment completed (or legacy paid/credit bookings)
--   declined             psychologist declined (decline_reason)
--   cancelled            cancelled by a party, or released when the payment deadline passed
-- "Completed" stays the existing completed_at marker on a confirmed booking.
--
-- Payment is created when the psychologist accepts (status 'pending') and
-- only becomes 'paid' through a Care Credit or a PayMongo payment verified
-- with PayMongo -- never on the accept itself. receipt_no is the resident's
-- confirmation reference.
--
-- Run once in the Supabase SQL Editor. Safe to re-run. Existing bookings keep
-- their current status.

ALTER TABLE "Booking"
  ADD COLUMN IF NOT EXISTS consultation_mode TEXT,
  ADD COLUMN IF NOT EXISTS reason TEXT,
  ADD COLUMN IF NOT EXISTS decline_reason TEXT,
  ADD COLUMN IF NOT EXISTS proposed_schedule TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS proposed_note TEXT,
  ADD COLUMN IF NOT EXISTS payment_due_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
  ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ;

ALTER TABLE "Booking" DROP CONSTRAINT IF EXISTS booking_consultation_mode_check;
ALTER TABLE "Booking" ADD CONSTRAINT booking_consultation_mode_check
  CHECK (consultation_mode IS NULL OR consultation_mode IN ('online', 'face_to_face'));

ALTER TABLE "Booking" DROP CONSTRAINT IF EXISTS "Booking_status_check";
ALTER TABLE "Booking" DROP CONSTRAINT IF EXISTS booking_status_check;
ALTER TABLE "Booking" ADD CONSTRAINT booking_status_check CHECK (status IN (
  'pending', 'awaiting_payment', 'confirmed', 'declined',
  'reschedule_proposed', 'reschedule_accepted', 'reschedule_rejected', 'cancelled'
));

ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS paymongo_checkout_session_id TEXT,  -- from db/paymongo_checkout.sql, in case it was never run
  ADD COLUMN IF NOT EXISTS receipt_no TEXT,
  ADD COLUMN IF NOT EXISTS paymongo_payment_id TEXT,
  ADD COLUMN IF NOT EXISTS payment_method TEXT,
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_payment_receipt_no ON "Payment" (receipt_no) WHERE receipt_no IS NOT NULL;

-- One active appointment per psychologist per time. Declined, cancelled and
-- rejected-reschedule bookings no longer hold their slot.
DROP INDEX IF EXISTS booking_psychologist_schedule_unique;
CREATE UNIQUE INDEX booking_psychologist_schedule_unique
  ON "Booking" (psychologist_id, schedule)
  WHERE status NOT IN ('cancelled', 'declined', 'reschedule_rejected');

CREATE INDEX IF NOT EXISTS idx_booking_payment_due
  ON "Booking" (payment_due_at) WHERE status IN ('awaiting_payment', 'reschedule_accepted');

-- Is this instant already taken for the psychologist (by a held booking, or
-- by a new time another booking's resident is being asked to accept)?
DROP FUNCTION IF EXISTS appointment_slot_taken(INT, TIMESTAMPTZ, INT);
CREATE OR REPLACE FUNCTION appointment_slot_taken(p_psychologist_id BIGINT, p_at TIMESTAMPTZ, p_ignore_booking BIGINT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM "Booking"
    WHERE psychologist_id = p_psychologist_id
      AND booking_id <> COALESCE(p_ignore_booking, -1)
      AND (
        (schedule = p_at AND status NOT IN ('cancelled', 'declined', 'reschedule_rejected'))
        OR (proposed_schedule = p_at AND status = 'reschedule_proposed')
      )
  );
$$;

DROP FUNCTION IF EXISTS appointment_receipt_no(INT);
CREATE OR REPLACE FUNCTION appointment_receipt_no(p_payment_id BIGINT) RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT 'OU-' || to_char(now() AT TIME ZONE 'Asia/Manila', 'YYYYMMDD') || '-' || lpad(p_payment_id::text, 6, '0');
$$;

-- Psychologist accepts a pending request: hold the slot until p_due_at and
-- open a pending Payment. NOT confirmed -- that only happens after payment.
CREATE OR REPLACE FUNCTION accept_appointment_request(p_booking_id INT, p_psychologist_id INT, p_due_at TIMESTAMPTZ)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_b RECORD; v_price NUMERIC; v_pay RECORD;
BEGIN
  SELECT * INTO v_b FROM "Booking" WHERE booking_id = p_booking_id FOR UPDATE;
  IF v_b.booking_id IS NULL THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF v_b.psychologist_id <> p_psychologist_id THEN RAISE EXCEPTION 'NOT_YOUR_BOOKING'; END IF;
  IF v_b.status <> 'pending' THEN RAISE EXCEPTION 'BOOKING_NOT_PENDING'; END IF;
  IF v_b.schedule <= now() THEN RAISE EXCEPTION 'SLOT_IN_PAST'; END IF;

  SELECT session_price INTO v_price FROM "Psychologist" WHERE psychologist_id = p_psychologist_id;
  IF v_price IS NULL THEN RAISE EXCEPTION 'NO_SESSION_PRICE'; END IF;

  -- Requests made before this workflow may already hold a reserved Care
  -- Credit: those are paid by it, as before.
  IF v_b.care_credit_id IS NOT NULL THEN
    UPDATE "Care_Credit" SET status = 'used' WHERE credit_id = v_b.care_credit_id;
    INSERT INTO "Payment" (booking_id, amount, platform_fee, psychologist_payout, status, payment_method, paid_at)
    VALUES (p_booking_id, v_price, ROUND(v_price * 0.2, 2), ROUND(v_price * 0.8, 2), 'paid', 'care_credit', now())
    RETURNING * INTO v_pay;
    UPDATE "Payment" SET receipt_no = appointment_receipt_no(v_pay.payment_id) WHERE payment_id = v_pay.payment_id RETURNING * INTO v_pay;
    UPDATE "Booking" SET status = 'confirmed', accepted_at = now(), confirmed_at = now(), status_changed_at = now()
      WHERE booking_id = p_booking_id RETURNING * INTO v_b;
    RETURN json_build_object('booking', row_to_json(v_b), 'payment', row_to_json(v_pay), 'confirmed', true);
  END IF;

  UPDATE "Payment" SET status = 'cancelled' WHERE booking_id = p_booking_id AND status = 'pending';
  INSERT INTO "Payment" (booking_id, amount, platform_fee, psychologist_payout, status)
  VALUES (p_booking_id, v_price, ROUND(v_price * 0.2, 2), ROUND(v_price * 0.8, 2), 'pending')
  RETURNING * INTO v_pay;
  UPDATE "Booking" SET status = 'awaiting_payment', accepted_at = now(), payment_due_at = LEAST(p_due_at, v_b.schedule),
    status_changed_at = now()
    WHERE booking_id = p_booking_id RETURNING * INTO v_b;
  RETURN json_build_object('booking', row_to_json(v_b), 'payment', row_to_json(v_pay), 'confirmed', false);
END;
$$;

CREATE OR REPLACE FUNCTION decline_appointment_request(p_booking_id INT, p_psychologist_id INT, p_reason TEXT)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE v_b RECORD;
BEGIN
  SELECT * INTO v_b FROM "Booking" WHERE booking_id = p_booking_id FOR UPDATE;
  IF v_b.booking_id IS NULL THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF v_b.psychologist_id <> p_psychologist_id THEN RAISE EXCEPTION 'NOT_YOUR_BOOKING'; END IF;
  IF v_b.status <> 'pending' THEN RAISE EXCEPTION 'BOOKING_NOT_PENDING'; END IF;
  IF v_b.care_credit_id IS NOT NULL THEN
    UPDATE "Care_Credit" SET status = 'available' WHERE credit_id = v_b.care_credit_id;
  END IF;
  UPDATE "Booking" SET status = 'declined', decline_reason = p_reason, care_credit_id = NULL, status_changed_at = now()
    WHERE booking_id = p_booking_id RETURNING * INTO v_b;
  RETURN json_build_object('booking', row_to_json(v_b));
END;
$$;

-- Psychologist suggests another time. Nothing is confirmed until the resident accepts.
CREATE OR REPLACE FUNCTION propose_appointment_reschedule(p_booking_id INT, p_psychologist_id INT, p_new TIMESTAMPTZ, p_note TEXT)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE v_b RECORD;
BEGIN
  SELECT * INTO v_b FROM "Booking" WHERE booking_id = p_booking_id FOR UPDATE;
  IF v_b.booking_id IS NULL THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF v_b.psychologist_id <> p_psychologist_id THEN RAISE EXCEPTION 'NOT_YOUR_BOOKING'; END IF;
  IF v_b.status NOT IN ('pending', 'awaiting_payment', 'reschedule_accepted', 'confirmed') THEN RAISE EXCEPTION 'CANNOT_RESCHEDULE'; END IF;
  IF v_b.completed_at IS NOT NULL THEN RAISE EXCEPTION 'CANNOT_RESCHEDULE'; END IF;
  IF p_new <= now() THEN RAISE EXCEPTION 'SLOT_IN_PAST'; END IF;
  IF p_new = v_b.schedule THEN RAISE EXCEPTION 'SAME_TIME'; END IF;
  IF appointment_slot_taken(p_psychologist_id, p_new, p_booking_id) THEN RAISE EXCEPTION 'SLOT_TAKEN'; END IF;
  -- An unpaid checkout for the old time is void; a new one opens if the resident accepts.
  UPDATE "Payment" SET status = 'cancelled' WHERE booking_id = p_booking_id AND status = 'pending';
  UPDATE "Booking" SET status = 'reschedule_proposed', proposed_schedule = p_new, proposed_note = p_note,
    payment_due_at = NULL, status_changed_at = now()
    WHERE booking_id = p_booking_id RETURNING * INTO v_b;
  RETURN json_build_object('booking', row_to_json(v_b));
END;
$$;

-- Resident answers a proposed time. Accept: the booking moves to the new
-- time and waits for payment (or is confirmed again if it was already paid).
CREATE OR REPLACE FUNCTION respond_appointment_reschedule(p_booking_id INT, p_resident_id INT, p_accept BOOLEAN, p_due_at TIMESTAMPTZ)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE v_b RECORD; v_price NUMERIC; v_paid BOOLEAN; v_pay RECORD;
BEGIN
  SELECT * INTO v_b FROM "Booking" WHERE booking_id = p_booking_id FOR UPDATE;
  IF v_b.booking_id IS NULL THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF v_b.resident_id <> p_resident_id THEN RAISE EXCEPTION 'NOT_YOUR_BOOKING'; END IF;
  IF v_b.status <> 'reschedule_proposed' THEN RAISE EXCEPTION 'NO_PROPOSAL'; END IF;

  IF NOT p_accept THEN
    IF v_b.care_credit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Payment" WHERE booking_id = p_booking_id AND status = 'paid') THEN
      UPDATE "Care_Credit" SET status = 'available' WHERE credit_id = v_b.care_credit_id;
    END IF;
    UPDATE "Booking" SET status = 'reschedule_rejected', status_changed_at = now()
      WHERE booking_id = p_booking_id RETURNING * INTO v_b;
    RETURN json_build_object('booking', row_to_json(v_b), 'accepted', false);
  END IF;

  IF v_b.proposed_schedule <= now() THEN RAISE EXCEPTION 'SLOT_IN_PAST'; END IF;
  IF appointment_slot_taken(v_b.psychologist_id, v_b.proposed_schedule, p_booking_id) THEN RAISE EXCEPTION 'SLOT_TAKEN'; END IF;
  v_paid := EXISTS (SELECT 1 FROM "Payment" WHERE booking_id = p_booking_id AND status = 'paid');

  IF v_paid THEN
    UPDATE "Booking" SET schedule = proposed_schedule, proposed_schedule = NULL, status = 'confirmed',
      rescheduled_at = now(), status_changed_at = now()
      WHERE booking_id = p_booking_id RETURNING * INTO v_b;
    RETURN json_build_object('booking', row_to_json(v_b), 'accepted', true, 'already_paid', true);
  END IF;

  SELECT session_price INTO v_price FROM "Psychologist" WHERE psychologist_id = v_b.psychologist_id;
  INSERT INTO "Payment" (booking_id, amount, platform_fee, psychologist_payout, status)
  VALUES (p_booking_id, v_price, ROUND(v_price * 0.2, 2), ROUND(v_price * 0.8, 2), 'pending')
  RETURNING * INTO v_pay;
  UPDATE "Booking" SET schedule = proposed_schedule, proposed_schedule = NULL, status = 'reschedule_accepted',
    payment_due_at = LEAST(p_due_at, proposed_schedule), rescheduled_at = now(), status_changed_at = now()
    WHERE booking_id = p_booking_id RETURNING * INTO v_b;
  RETURN json_build_object('booking', row_to_json(v_b), 'payment', row_to_json(v_pay), 'accepted', true, 'already_paid', false);
END;
$$;

-- Resident pays an accepted appointment with one of their Care Credits.
CREATE OR REPLACE FUNCTION pay_appointment_with_credit(p_booking_id INT, p_resident_id INT)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE v_b RECORD; v_credit INT; v_pay RECORD;
BEGIN
  SELECT * INTO v_b FROM "Booking" WHERE booking_id = p_booking_id FOR UPDATE;
  IF v_b.booking_id IS NULL THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;
  IF v_b.resident_id <> p_resident_id THEN RAISE EXCEPTION 'NOT_YOUR_BOOKING'; END IF;
  IF v_b.status NOT IN ('awaiting_payment', 'reschedule_accepted') THEN RAISE EXCEPTION 'NOT_AWAITING_PAYMENT'; END IF;
  IF v_b.payment_due_at IS NOT NULL AND v_b.payment_due_at < now() THEN RAISE EXCEPTION 'PAYMENT_EXPIRED'; END IF;

  SELECT * INTO v_pay FROM "Payment" WHERE booking_id = p_booking_id AND status = 'pending' ORDER BY payment_id DESC LIMIT 1 FOR UPDATE;
  IF v_pay.payment_id IS NULL THEN RAISE EXCEPTION 'NO_PENDING_PAYMENT'; END IF;

  SELECT credit_id INTO v_credit FROM "Care_Credit"
    WHERE resident_id = p_resident_id AND status = 'available' ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF v_credit IS NULL THEN RAISE EXCEPTION 'NO_CREDIT'; END IF;

  UPDATE "Care_Credit" SET status = 'used' WHERE credit_id = v_credit;
  UPDATE "Payment" SET status = 'paid', payment_method = 'care_credit', paid_at = now(), receipt_no = appointment_receipt_no(v_pay.payment_id)
    WHERE payment_id = v_pay.payment_id RETURNING * INTO v_pay;
  UPDATE "Booking" SET status = 'confirmed', care_credit_id = v_credit, confirmed_at = now(), payment_due_at = NULL, status_changed_at = now()
    WHERE booking_id = p_booking_id RETURNING * INTO v_b;
  RETURN json_build_object('booking', row_to_json(v_b), 'payment', row_to_json(v_pay));
END;
$$;

-- Marks a PayMongo payment paid (after the server verified it with PayMongo)
-- and confirms the appointment. Idempotent: a payment already paid is
-- returned as-is, so a payment is never processed twice.
CREATE OR REPLACE FUNCTION confirm_appointment_payment(p_payment_id INT, p_paymongo_payment_id TEXT)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE v_pay RECORD; v_b RECORD; v_confirmed BOOLEAN := false;
BEGIN
  SELECT * INTO v_pay FROM "Payment" WHERE payment_id = p_payment_id FOR UPDATE;
  IF v_pay.payment_id IS NULL THEN RAISE EXCEPTION 'PAYMENT_NOT_FOUND'; END IF;
  IF v_pay.status = 'paid' THEN
    SELECT * INTO v_b FROM "Booking" WHERE booking_id = v_pay.booking_id;
    RETURN json_build_object('payment', row_to_json(v_pay), 'booking', row_to_json(v_b), 'newly_paid', false, 'newly_confirmed', false);
  END IF;
  UPDATE "Payment" SET status = 'paid', payment_method = 'paymongo', paymongo_payment_id = p_paymongo_payment_id,
    paid_at = now(), receipt_no = appointment_receipt_no(p_payment_id)
    WHERE payment_id = p_payment_id RETURNING * INTO v_pay;
  SELECT * INTO v_b FROM "Booking" WHERE booking_id = v_pay.booking_id FOR UPDATE;
  IF v_b.status IN ('awaiting_payment', 'reschedule_accepted', 'confirmed') THEN
    UPDATE "Booking" SET status = 'confirmed', confirmed_at = COALESCE(confirmed_at, now()), payment_due_at = NULL, status_changed_at = now()
      WHERE booking_id = v_b.booking_id RETURNING * INTO v_b;
    v_confirmed := true;
  END IF;
  RETURN json_build_object('payment', row_to_json(v_pay), 'booking', row_to_json(v_b), 'newly_paid', true, 'newly_confirmed', v_confirmed);
END;
$$;

NOTIFY pgrst, 'reload schema';
