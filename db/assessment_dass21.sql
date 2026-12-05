-- Monthly Mental Wellness Check-In based on the DASS-21
-- (Lovibond & Lovibond, 1995; public-domain questionnaire).
--
-- Each check-in stays one row in "Assessment_Result" (nothing is overwritten):
--   instrument        'dass21' for the monthly DASS-21 check-in;
--                     'openup_v1' for earlier 15-item quick checks (0-15 scale).
--   mood_score        DASS-21 Depression score (raw x 2, 0-42) for dass21 rows
--   anxiety_score     DASS-21 Anxiety score (0-42)
--   stress_score      DASS-21 Stress score (0-42)
--   *_severity        normal | mild | moderate | severe | extremely_severe
--   period_month      'YYYY-MM' (Philippine time) -- one dass21 check-in per month
--   overall_band      kept for barangay-level aggregates (low | moderate | elevated)
--   safety_flag/score the separate safety question (not part of the DASS-21)
--
-- Individual item answers are NOT stored -- only the three scores -- so the
-- record holds the minimum needed (data minimisation).
--
-- Run once in the Supabase SQL Editor.
ALTER TABLE "Assessment_Result" ADD COLUMN IF NOT EXISTS instrument TEXT NOT NULL DEFAULT 'openup_v1';
ALTER TABLE "Assessment_Result" ADD COLUMN IF NOT EXISTS depression_severity TEXT;
ALTER TABLE "Assessment_Result" ADD COLUMN IF NOT EXISTS anxiety_severity TEXT;
ALTER TABLE "Assessment_Result" ADD COLUMN IF NOT EXISTS stress_severity TEXT;
ALTER TABLE "Assessment_Result" ADD COLUMN IF NOT EXISTS period_month TEXT;

-- One monthly DASS-21 check-in per resident per month, enforced by the database.
CREATE UNIQUE INDEX IF NOT EXISTS assessment_dass21_one_per_month
  ON "Assessment_Result" (user_id, period_month)
  WHERE instrument = 'dass21';
