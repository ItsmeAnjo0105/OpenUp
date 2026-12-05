-- Sign-up: birthdate + Terms and Conditions acceptance.
--
-- birthdate          required for new Resident and Psychologist sign-ups
--                    (residents 15+, psychologists 21+, checked by the server).
--                    Nullable so existing accounts keep working. It is never
--                    returned by any public endpoint.
-- terms_accepted_at  when the person ticked "By signing up, you agree to our
--                    Terms and Conditions and Privacy Policy".
--
-- Run once in the Supabase SQL Editor.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS birthdate DATE;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;

-- Defence in depth: no future birthdates, nothing older than 120 years.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_birthdate_sane') THEN
    ALTER TABLE "User" ADD CONSTRAINT user_birthdate_sane
      CHECK (birthdate IS NULL OR (birthdate <= CURRENT_DATE AND birthdate >= DATE '1900-01-01'));
  END IF;
END $$;
