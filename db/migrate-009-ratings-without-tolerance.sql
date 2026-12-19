-- Gut & Grain — ratings without tolerance, on a project that already runs
-- schema.sql from before this change. Safe to run more than once.
--
-- !! This deletes every tolerance answer ever given on a rating
-- !! ("Well tolerated" / "Mixed" / "Poorly tolerated"). There is no undo.
--
-- Ratings are about taste now; how the patient was doing is the daily
-- check-in (checkins, see migrate-007).
--
-- Run in: Supabase Dashboard -> SQL Editor -> New query -> Run — right after
-- the app version without tolerance is live: the old version sends the
-- column, the new one doesn't, so ratings can't be saved in between.

alter table public.ratings drop column if exists tolerance;
