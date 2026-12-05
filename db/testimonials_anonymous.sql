-- Anonymous Testimonials: residents' posts and comments appear as "Anonymous
-- Resident" to everyone browsing; the real author stays in user_id for
-- ownership, moderation and accountability (the API never returns it, and only
-- a Super Admin identity lookup -- which is audit-logged -- reveals it).
--
-- Reuses "Testimonial" and "Testimonial_Comment"; adds reports and "This helped me"
-- reactions. Safe to run more than once. Run in the Supabase SQL Editor.

-- Posts: optional title + category, and a moderation status.
--   visible: everyone sees it (anonymously)
--   held:    possible safety concern; only the author and moderators see it until reviewed
--   hidden:  hidden by a moderator; only the author (with a note) and moderators see it
ALTER TABLE "Testimonial" ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE "Testimonial" ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE "Testimonial" ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'visible';
ALTER TABLE "Testimonial" ADD COLUMN IF NOT EXISTS moderated_by BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL;
ALTER TABLE "Testimonial" ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMPTZ;
ALTER TABLE "Testimonial" ADD COLUMN IF NOT EXISTS flagged BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Testimonial" ADD COLUMN IF NOT EXISTS flag_reason TEXT;
DO $$ BEGIN
  ALTER TABLE "Testimonial" ADD CONSTRAINT testimonial_status_check CHECK (status IN ('visible','held','hidden'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "Testimonial" ADD CONSTRAINT testimonial_category_check CHECK (category IS NULL OR category IN
    ('personal_journey','mental_health_experience','small_victories','lessons_learned','words_of_encouragement','supporting_others'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Comments get the same status and a report flag.
ALTER TABLE "Testimonial_Comment" ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'visible';
ALTER TABLE "Testimonial_Comment" ADD COLUMN IF NOT EXISTS flagged BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Testimonial_Comment" ADD COLUMN IF NOT EXISTS moderated_by BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL;
ALTER TABLE "Testimonial_Comment" ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMPTZ;
DO $$ BEGIN
  ALTER TABLE "Testimonial_Comment" ADD CONSTRAINT testimonial_comment_status_check CHECK (status IN ('visible','held','hidden'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- "This helped me": one per resident per post. Only counts are ever shown.
CREATE TABLE IF NOT EXISTS "Testimonial_Reaction" (
  testimonial_id BIGINT NOT NULL REFERENCES "Testimonial"(testimonial_id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (testimonial_id, user_id)
);

-- Reports on posts (comment_id NULL) or comments. The reporter is stored for
-- abuse prevention but never shown to the reported resident or other residents.
CREATE TABLE IF NOT EXISTS "Testimonial_Report" (
  report_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  testimonial_id BIGINT NOT NULL REFERENCES "Testimonial"(testimonial_id) ON DELETE CASCADE,
  comment_id BIGINT REFERENCES "Testimonial_Comment"(comment_id) ON DELETE CASCADE,
  reporter_id BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('harassment','inappropriate','personal_info','harmful','spam','other')),
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  resolution TEXT,
  resolved_by BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS testimonial_report_open_idx ON "Testimonial_Report"(status, testimonial_id);
CREATE INDEX IF NOT EXISTS testimonial_comment_post_idx ON "Testimonial_Comment"(testimonial_id);

-- Only the server (service role) reads or writes these tables. RLS is on with no
-- policies, and the public API roles get no direct table access at all, so the
-- author column can't be read through the database API from a browser.
ALTER TABLE "Testimonial" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Testimonial_Comment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Testimonial_Reaction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Testimonial_Report" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "Testimonial", "Testimonial_Comment", "Testimonial_Reaction", "Testimonial_Report" FROM anon, authenticated;
