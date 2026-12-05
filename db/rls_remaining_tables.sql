-- Two tables were created without enabling Row Level Security in their own
-- migration (db/group_session_capacity.sql and db/inquiry_messages.sql).
-- The server uses the service role, which bypasses RLS, so the app is
-- unaffected; this just stops the public anon key from reading them directly,
-- matching every other table (RLS on, no policies = only the server can access).
--
-- Run once in the Supabase SQL Editor. Safe to re-run.
ALTER TABLE "Group_Session_Participant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Inquiry_Message" ENABLE ROW LEVEL SECURITY;
