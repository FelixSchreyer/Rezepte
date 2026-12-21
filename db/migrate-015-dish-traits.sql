-- Gut & Grain — dish traits (fatty, spicy, …) for the pattern analysis, on a
-- project that already runs migrate-008. Safe to run more than once.
--
-- Run in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- (A fresh project gets all of this from schema.sql and does not need it.)
-- Run this BEFORE the app version that uses it goes live: until then that
-- version can't log "Cooked".

-- A cook event keeps the recipe's dish traits as they were when it was
-- cooked, like its ingredient lines. null = not estimated yet at the time
-- (the analysis then uses the recipe's current traits).
alter table public.cook_events add column if not exists traits text[];

-- ---------- recipe traits ----------
-- Per recipe: which of the app's dish traits (DISH_TRAITS in src/config.js)
-- apply. Estimated by the AI or corrected by an admin. `basis` is a
-- fingerprint of the recipe the AI saw; when the recipe changes, the app
-- asks again (a manual correction stays).
create table if not exists public.recipe_traits (
  recipe_id uuid primary key references public.recipes(id) on delete cascade,
  traits text[] not null default '{}',
  basis text not null default '',
  source text not null check (source in ('llm', 'manual')),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at bigint not null
);

alter table public.recipe_traits enable row level security;

drop policy if exists "recipe traits: approved members read" on public.recipe_traits;
create policy "recipe traits: approved members read"
  on public.recipe_traits for select using (public.is_approved());
drop policy if exists "recipe traits: approved members add" on public.recipe_traits;
create policy "recipe traits: approved members add"
  on public.recipe_traits for insert with check (public.is_approved() and updated_by = auth.uid());
drop policy if exists "recipe traits: approved members change" on public.recipe_traits;
create policy "recipe traits: approved members change"
  on public.recipe_traits for update
  using (public.is_approved())
  with check (public.is_approved() and updated_by = auth.uid());

revoke all on public.recipe_traits from anon, authenticated;
grant select, insert, update on public.recipe_traits to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.recipe_traits;
exception when duplicate_object then null;
end $$;
