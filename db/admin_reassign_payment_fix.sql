-- Admin reassignment: never rewrite a payment the resident has already made.
--
-- The previous version re-priced the Payment whenever the booking was
-- 'confirmed' -- i.e. exactly when it was already PAID -- silently changing the
-- amount on a completed payment record, while an unpaid 'awaiting_payment'
-- booking kept the old psychologist's price.
--
-- Now:
--   * a PENDING (unpaid) payment is re-priced to the new psychologist's rate,
--     so the resident pays the right amount;
--   * a PAID / REFUNDED / CANCELLED payment is left exactly as it is (the
--     amount paid, fee and payout stay on record).
-- Everything else (row lock, terminal check, verified check, unique-slot index)
-- is unchanged.
--
-- Run once in the Supabase SQL Editor.
CREATE OR REPLACE FUNCTION admin_reassign_booking(
  p_booking_id INT,
  p_new_psychologist_id INT
) RETURNS JSON
LANGUAGE plpgsql
AS $$
DECLARE
  v_booking RECORD;
  v_new_price NUMERIC;
BEGIN
  SELECT * INTO v_booking FROM "Booking" WHERE booking_id = p_booking_id FOR UPDATE;

  IF v_booking IS NULL THEN
    RAISE EXCEPTION 'BOOKING_NOT_FOUND';
  END IF;

  IF v_booking.status IN ('cancelled', 'declined', 'reschedule_rejected') THEN
    RAISE EXCEPTION 'ALREADY_TERMINAL';
  END IF;

  SELECT session_price INTO v_new_price
  FROM "Psychologist"
  WHERE psychologist_id = p_new_psychologist_id AND is_verified = true;

  IF v_new_price IS NULL THEN
    RAISE EXCEPTION 'NEW_PSYCHOLOGIST_NOT_FOUND_OR_UNVERIFIED';
  END IF;

  UPDATE "Booking" SET psychologist_id = p_new_psychologist_id WHERE booking_id = p_booking_id;

  UPDATE "Payment"
  SET amount = v_new_price,
      platform_fee = ROUND(v_new_price * 0.2, 2),
      psychologist_payout = ROUND(v_new_price * 0.8, 2)
  WHERE booking_id = p_booking_id AND status = 'pending';

  SELECT * INTO v_booking FROM "Booking" WHERE booking_id = p_booking_id;
  RETURN json_build_object('booking', row_to_json(v_booking));
END;
$$;
