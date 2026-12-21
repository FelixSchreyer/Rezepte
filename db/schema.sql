-- Gut & Grain — Supabase schema
-- Run this once in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- (On a project that already has these tables, run db/reset.sql first.)
--
-- Access model: people sign up with email + password, which creates a
-- `pending` members row. Nobody sees any data until an admin sets them to
-- `approved`. Every rule below is enforced here in Postgres, not only in the
-- UI. The first admin has to be made by hand — see the end of this file.

-- ---------- members (one row per person, keyed by their auth user id) ----------
create table if not exists public.members (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name text not null,
  role text not null check (role in ('member', 'patient')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  is_admin boolean not null default false,
  last_phase text,         -- this person's phase filter, and when they picked it
  last_phase_at bigint,
  current_phase text,      -- a patient's status ("How I'm doing"), and when it was set
  current_phase_at bigint,
  checkin_time text,       -- a patient's daily check-in reminder, local "HH:MM" (null = 20:00)
  tour_done_at bigint,     -- when this person finished or skipped the guided tour (null = not yet)
  joined_at bigint,
  created_at timestamptz not null default now()
);

-- ---------- access helpers ----------
-- `security definer` lets the policies below look up the caller's own
-- members row without the members policies recursing into themselves.
create or replace function public.is_approved()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.members where id = auth.uid() and status = 'approved'
  );
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.members where id = auth.uid() and status = 'approved' and is_admin
  );
$$;

alter table public.members enable row level security;

create policy "members: approved see everyone, others only themselves"
  on public.members for select
  using (id = auth.uid() or public.is_approved());

-- A new row always starts pending, never admin, and carries the email the
-- person actually signed up with.
create policy "members: insert own pending row only"
  on public.members for insert
  with check (
    id = auth.uid()
    and status = 'pending'
    and not is_admin
    and email = (auth.jwt() ->> 'email')
  );

-- Which columns may be updated is limited by the grants further down
-- (name, role and the phase columns) — status and is_admin are not among them.
create policy "members: update own row only"
  on public.members for update
  using (id = auth.uid())
  with check (id = auth.uid());

-- ---------- admin: approve / reject / revoke ----------
-- The only way to change anyone's status. Callable by approved admins only,
-- and not on themselves, so the last admin cannot lock everyone out.
create or replace function public.set_member_status(target uuid, new_status text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'only admins can change member status' using errcode = '42501';
  end if;
  if target = auth.uid() then
    raise exception 'admins cannot change their own status' using errcode = '42501';
  end if;
  if new_status not in ('approved', 'rejected') then
    raise exception 'invalid status: %', new_status using errcode = '22023';
  end if;
  update public.members set status = new_status where id = target;
end;
$$;

-- ---------- recipes ----------
create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  phases text[] not null,
  tags text[] not null,
  ingredients text[] not null,
  instructions text default '',
  prep_minutes int,
  servings int not null default 2 check (servings between 1 and 50),
  added_by uuid references auth.users(id) on delete set null,
  added_by_name text,
  photo_path text,          -- object in the recipe-photos storage bucket
  created_at bigint not null
);

alter table public.recipes enable row level security;

create policy "recipes: read by approved members"
  on public.recipes for select
  using (public.is_approved());

create policy "recipes: insert by approved members, as themselves"
  on public.recipes for insert
  with check (public.is_approved() and added_by = auth.uid());

-- Any approved member may edit a recipe or replace its photo. The grants
-- below keep who added it, and when, fixed.
create policy "recipes: approved members edit"
  on public.recipes for update
  using (public.is_approved())
  with check (public.is_approved());

-- Deleting is for whoever added the recipe, or an admin: it takes the
-- recipe's ratings and shopping-list entry with it (on delete cascade).
create policy "recipes: deleted by whoever added it, or an admin"
  on public.recipes for delete
  using (public.is_approved() and (added_by = auth.uid() or public.is_admin()));

-- ---------- ratings ----------
create table if not exists public.ratings (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  uid uuid not null references auth.users(id) on delete cascade,
  name text not null,
  stars int not null check (stars between 1 and 5),
  comment text default '',
  created_at bigint not null,
  unique (recipe_id, uid)
);

alter table public.ratings enable row level security;

create policy "ratings: read by approved members"
  on public.ratings for select
  using (public.is_approved());

create policy "ratings: insert own rating, approved members only"
  on public.ratings for insert
  with check (public.is_approved() and uid = auth.uid());

create policy "ratings: update own rating, approved members only"
  on public.ratings for update
  using (public.is_approved() and uid = auth.uid());

-- ---------- shopping list (one, shared by the family) ----------
-- Which recipes are planned, and for how many people. The ingredients are
-- worked out in the app from the recipes, so nothing here goes stale.
create table if not exists public.shopping_items (
  recipe_id uuid primary key references public.recipes(id) on delete cascade,
  people int not null default 2 check (people between 1 and 50),
  added_by uuid references auth.users(id) on delete set null,
  added_at bigint not null,
  -- Ingredient lines of the recipe ticked off as "have that already" when it
  -- was added; not counted on the list.
  left_out text[] not null default '{}'
);

alter table public.shopping_items enable row level security;

create policy "shopping: approved members read"
  on public.shopping_items for select using (public.is_approved());
create policy "shopping: approved members add"
  on public.shopping_items for insert with check (public.is_approved());
create policy "shopping: approved members change"
  on public.shopping_items for update using (public.is_approved()) with check (public.is_approved());
create policy "shopping: approved members remove"
  on public.shopping_items for delete using (public.is_approved());

-- ---------- cook events ("Cooked" on a recipe) ----------
-- What was eaten when: a "Cooked" counts as eaten by the patient. Anyone may
-- log one; only whoever logged it may move or remove it (Undo).
-- Deleting a recipe keeps its cook events (recipe_id becomes null): they are
-- the eating history, and their snapshots are all the analysis needs.
create table if not exists public.cook_events (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid references public.recipes(id) on delete set null,
  cooked_at bigint not null,
  cooked_by uuid references auth.users(id) on delete set null,
  ingredients text[],      -- the recipe's ingredient lines when it was cooked
  traits text[],           -- its dish traits then; null = not estimated yet
  created_at bigint not null
);

alter table public.cook_events enable row level security;

create policy "cook events: approved members read"
  on public.cook_events for select using (public.is_approved());
create policy "cook events: approved members add, as themselves"
  on public.cook_events for insert with check (public.is_approved() and cooked_by = auth.uid());
create policy "cook events: change own"
  on public.cook_events for update
  using (public.is_approved() and cooked_by = auth.uid())
  with check (public.is_approved() and cooked_by = auth.uid());
create policy "cook events: remove own"
  on public.cook_events for delete using (public.is_approved() and cooked_by = auth.uid());

-- ---------- check-ins (how the patient was doing, one row per day) ----------
-- `day` is the patient's local date ("2026-11-10"); `phase` is their phase
-- status at the time, which keeps the phase history alongside.
create table if not exists public.checkins (
  id uuid primary key default gen_random_uuid(),
  uid uuid not null references auth.users(id) on delete cascade,
  day text not null check (day ~ '^\d{4}-\d{2}-\d{2}$'),
  state text not null check (state in ('good', 'medium', 'poor')),
  phase text,
  created_at bigint not null,
  unique (uid, day)
);

alter table public.checkins enable row level security;

-- Health data: readable by the patient only. The dashboard bypasses RLS,
-- so they can still be looked at there for debugging.
create policy "checkins: read own only"
  on public.checkins for select using (public.is_approved() and uid = auth.uid());
create policy "checkins: insert own"
  on public.checkins for insert with check (public.is_approved() and uid = auth.uid());
create policy "checkins: update own"
  on public.checkins for update
  using (public.is_approved() and uid = auth.uid())
  with check (public.is_approved() and uid = auth.uid());

-- ---------- ingredient matches ----------
-- Cleaned-up ingredient line ("spring onion") -> entry of the ingredient
-- dictionary (data/ingredients.json, from Open Food Facts), for the lines the
-- dictionary can't match by itself: chosen by the AI, or corrected by an
-- admin. off_id null = no ingredient (e.g. "to serve"), or the AI found none.
create table if not exists public.ingredient_matches (
  key text primary key,
  off_id text,
  source text not null check (source in ('llm', 'manual')),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at bigint not null
);

alter table public.ingredient_matches enable row level security;

create policy "ingredient matches: approved members read"
  on public.ingredient_matches for select using (public.is_approved());
create policy "ingredient matches: approved members add"
  on public.ingredient_matches for insert with check (public.is_approved() and updated_by = auth.uid());
create policy "ingredient matches: approved members change"
  on public.ingredient_matches for update
  using (public.is_approved())
  with check (public.is_approved() and updated_by = auth.uid());

-- ---------- recipe traits ----------
-- Per recipe: which of the app's dish traits (DISH_TRAITS in src/config.js —
-- fatty, spicy, …) apply, for the pattern analysis. Estimated by the AI or
-- corrected by an admin. `basis` is a fingerprint of the recipe the AI saw;
-- when the recipe changes, the app asks again (a manual correction stays).
create table if not exists public.recipe_traits (
  recipe_id uuid primary key references public.recipes(id) on delete cascade,
  traits text[] not null default '{}',
  basis text not null default '',
  source text not null check (source in ('llm', 'manual')),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at bigint not null
);

alter table public.recipe_traits enable row level security;

create policy "recipe traits: approved members read"
  on public.recipe_traits for select using (public.is_approved());
create policy "recipe traits: approved members add"
  on public.recipe_traits for insert with check (public.is_approved() and updated_by = auth.uid());
create policy "recipe traits: approved members change"
  on public.recipe_traits for update
  using (public.is_approved())
  with check (public.is_approved() and updated_by = auth.uid());

-- ---------- push subscriptions (one per device with reminders on) ----------
-- Read by the daily-checkin Edge Function with the service-role key; each
-- person only ever sees their own rows. The function and the cron job that
-- calls it are set up as described in supabase/functions/daily-checkin.
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  uid uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  tz text not null default 'Europe/Berlin',
  last_sent_day text,
  created_at bigint not null
);

alter table public.push_subscriptions enable row level security;

create policy "push: own rows only"
  on public.push_subscriptions for all
  using (uid = auth.uid())
  with check (uid = auth.uid() and public.is_approved());

-- ---------- "To cook" shortlist (shared by the family) ----------
-- Every recipe added to the shopping list, kept after the list is cleared.
-- The app hides an entry once the recipe was cooked since added_at.
create table if not exists public.planned_recipes (
  recipe_id uuid primary key references public.recipes(id) on delete cascade,
  added_by uuid references auth.users(id) on delete set null,
  added_at bigint not null
);

alter table public.planned_recipes enable row level security;

create policy "planned: approved members read"
  on public.planned_recipes for select using (public.is_approved());
create policy "planned: approved members add"
  on public.planned_recipes for insert with check (public.is_approved());
create policy "planned: approved members change"
  on public.planned_recipes for update using (public.is_approved()) with check (public.is_approved());
create policy "planned: approved members remove"
  on public.planned_recipes for delete using (public.is_approved());

-- ---------- table privileges ----------
-- RLS policies above decide *which rows*; these grants decide whether a role
-- may touch a table or column at all. Some Supabase projects grant everything
-- to anon/authenticated by default, others nothing — so start from nothing
-- and grant exactly what the app needs. `anon` (not signed in) gets nothing.
revoke all on public.members, public.recipes, public.ratings, public.shopping_items, public.planned_recipes,
  public.cook_events, public.checkins, public.push_subscriptions, public.ingredient_matches,
  public.recipe_traits
  from anon, authenticated;

grant usage on schema public to authenticated;
grant select, insert on public.members to authenticated;
grant update (name, role, last_phase, last_phase_at, current_phase, current_phase_at, checkin_time, tour_done_at) on public.members to authenticated;
grant select, insert on public.recipes to authenticated;
grant update (title, phases, tags, ingredients, instructions, prep_minutes, servings, photo_path) on public.recipes to authenticated;
grant delete on public.recipes to authenticated;
grant select, insert, update on public.ratings to authenticated;
grant select, insert, update, delete on public.shopping_items to authenticated;
grant select, insert, update, delete on public.planned_recipes to authenticated;
grant select, insert, delete on public.cook_events to authenticated;
grant update (cooked_at) on public.cook_events to authenticated;
grant select, insert, update on public.checkins to authenticated;
grant select, insert, update on public.ingredient_matches to authenticated;
grant select, insert, update on public.recipe_traits to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- The daily-checkin Edge Function runs as service_role. That role skips RLS
-- but still needs table privileges, which not every project grants it.
grant usage on schema public to service_role;
grant select, update, delete on public.push_subscriptions to service_role;
grant select on public.members, public.checkins to service_role;

revoke execute on function public.set_member_status(uuid, text) from public, anon;
grant execute on function public.set_member_status(uuid, text) to authenticated;

-- ---------- recipe photos (Supabase Storage) ----------
-- A private bucket: photos are only reachable through short-lived signed
-- URLs, which only approved members can create. Uploads go into a folder
-- named after the uploader's user id. The app shrinks photos before upload;
-- the 5 MB cap is a backstop.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recipe-photos', 'recipe-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "recipe photos: read by approved members"
  on storage.objects for select to authenticated
  using (bucket_id = 'recipe-photos' and public.is_approved());

create policy "recipe photos: approved members upload into their own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'recipe-photos'
    and public.is_approved()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Cleaning up after a deleted recipe. Its photo may have been uploaded by
-- someone else, so this isn't tied to the uploader's folder — instead only
-- a photo that no recipe uses any more can be deleted.
create policy "recipe photos: approved members delete unused ones"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'recipe-photos'
    and public.is_approved()
    and not exists (select 1 from public.recipes r where r.photo_path = storage.objects.name)
  );

-- ---------- realtime (so all devices see changes live) ----------
alter publication supabase_realtime add table public.members;
alter publication supabase_realtime add table public.recipes;
alter publication supabase_realtime add table public.ratings;
alter publication supabase_realtime add table public.shopping_items;
alter publication supabase_realtime add table public.planned_recipes;
alter publication supabase_realtime add table public.cook_events;
alter publication supabase_realtime add table public.checkins;
alter publication supabase_realtime add table public.ingredient_matches;
alter publication supabase_realtime add table public.recipe_traits;

-- ---------- the first admin ----------
-- Register in the app first, then run this once with your own email.
-- Every later admin can be made the same way.
--
--   update public.members
--      set status = 'approved', is_admin = true
--    where email = 'you@example.com';
