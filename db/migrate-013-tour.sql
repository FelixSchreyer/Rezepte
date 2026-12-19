-- Gut & Grain — remembers who has seen the guided tour, on a project that
-- already runs schema.sql from before that. Safe to run more than once.
--
-- Run in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- (A fresh project gets all of this from schema.sql and does not need it.)
--
-- tour_done_at: when this person finished or skipped the guided tour that a
-- new patient gets on their first visit (see src/ui/tour.js). null = not yet,
-- so a patient who joined before this migration sees the tour once too.
-- Until this has run, the app remembers it per device instead.

alter table public.members
  add column if not exists tour_done_at bigint;

grant update (tour_done_at) on public.members to authenticated;
