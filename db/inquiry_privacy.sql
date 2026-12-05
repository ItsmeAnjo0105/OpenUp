-- Resident Messages privacy (see server/inquiryPrivacy.js).
--
-- identity_shared      the resident chose to show their name to THIS psychologist
--                      (after reviewing the conditions). Default: anonymous.
--                      A booked session always identifies the resident to their
--                      psychologist, whatever this says.
-- identity_shared_at   when they last turned it on (kept for the record).
-- resident_cleared_at  "Delete chat for you": the resident no longer sees messages
--                      up to this time. The psychologist's copy is kept, because
--                      counseling communication is part of their professional record.
--
-- Run once in the Supabase SQL Editor. Until it is run, the app keeps the old
-- behaviour (names visible, no delete-for-you).
ALTER TABLE "Inquiry_Thread" ADD COLUMN IF NOT EXISTS identity_shared BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Inquiry_Thread" ADD COLUMN IF NOT EXISTS identity_shared_at TIMESTAMPTZ;
ALTER TABLE "Inquiry_Thread" ADD COLUMN IF NOT EXISTS resident_cleared_at TIMESTAMPTZ;
