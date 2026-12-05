-- Progressive support for voice journal recommendations (server/recommendations.js).
--   support_level   1 = self-care, 2 = recurring distress (gentle support option),
--                   3 = explicit safety concern
--   feeling_phrase  "Based on your recent entry, you may be feeling ..."
--   support_message a short warm note shown above the recommendations
-- Recommendation status (todo / done / saved) is kept inside the existing
-- recommendations JSON on each entry, so no new table is needed.
--
-- Run once in the Supabase SQL Editor. Safe to re-run.

ALTER TABLE "Voice_Journal" ADD COLUMN IF NOT EXISTS support_level SMALLINT;
ALTER TABLE "Voice_Journal" ADD COLUMN IF NOT EXISTS feeling_phrase TEXT;
ALTER TABLE "Voice_Journal" ADD COLUMN IF NOT EXISTS support_message TEXT;

NOTIFY pgrst, 'reload schema';
