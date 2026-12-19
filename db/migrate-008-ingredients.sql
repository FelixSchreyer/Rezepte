-- Gut & Grain — what was eaten, ingredient by ingredient, on a project that
-- already runs migrate-007. Safe to run more than once.
--
-- Run in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- (A fresh project gets all of this from schema.sql and does not need it.)

-- A cook event keeps the recipe's ingredient lines as they were when it was
-- cooked, so editing the recipe later doesn't change past meals.
alter table public.cook_events add column if not exists ingredients text[];

-- Events logged before this column existed: the recipe as it is now is the
-- best there is.
update public.cook_events e
   set ingredients = r.ingredients
  from public.recipes r
 where r.id = e.recipe_id and e.ingredients is null;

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

drop policy if exists "ingredient matches: approved members read" on public.ingredient_matches;
create policy "ingredient matches: approved members read"
  on public.ingredient_matches for select using (public.is_approved());
drop policy if exists "ingredient matches: approved members add" on public.ingredient_matches;
create policy "ingredient matches: approved members add"
  on public.ingredient_matches for insert with check (public.is_approved() and updated_by = auth.uid());
drop policy if exists "ingredient matches: approved members change" on public.ingredient_matches;
create policy "ingredient matches: approved members change"
  on public.ingredient_matches for update
  using (public.is_approved())
  with check (public.is_approved() and updated_by = auth.uid());

revoke all on public.ingredient_matches from anon, authenticated;
grant select, insert, update on public.ingredient_matches to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.ingredient_matches;
exception when duplicate_object then null;
end $$;
