-- Gut & Grain — the daily check-ins are readable by the patient only, on a
-- project that already runs migrate-007. Safe to run more than once.
--
-- Run in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- (A fresh project gets all of this from schema.sql and does not need it.)
--
-- Check-ins are health data. Before this, every approved member could read
-- them. Writing was already limited to your own. The Supabase dashboard
-- (Table Editor, SQL Editor) bypasses these rules, so they stay visible
-- there for debugging; the daily-checkin Edge Function uses the
-- service-role key and is not affected either.

drop policy if exists "checkins: approved members read" on public.checkins;
drop policy if exists "checkins: read own only" on public.checkins;
create policy "checkins: read own only"
  on public.checkins for select using (public.is_approved() and uid = auth.uid());
