-- Gut & Grain — table privileges for the daily-checkin Edge Function, on a
-- project that already runs migrate-007. Safe to run more than once.
--
-- Run in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- (A fresh project gets all of this from schema.sql and does not need it.)
--
-- The function uses the service-role key. service_role skips RLS, but it
-- still needs table privileges, and not every Supabase project grants them
-- by default. Without these, every run fails with "permission denied for
-- table push_subscriptions" and no reminder goes out.

grant usage on schema public to service_role;
grant select, update, delete on public.push_subscriptions to service_role;
grant select on public.members, public.checkins to service_role;
