-- Gut & Grain — the "To cook" shortlist, on a project that already runs
-- schema.sql from before it. Safe to run more than once.
--
-- Run in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- (A fresh project gets all of this from schema.sql and does not need it.)
--
-- A recipe goes on it whenever it is added to the shopping list, and stays
-- after the list is cleared, so after shopping the family still knows what
-- the groceries were for. The app hides an entry once the recipe has been
-- cooked since added_at (cook_events), and anyone can remove one by hand.
-- Run this BEFORE the app version that uses it goes live: until then that
-- version can't add recipes to the shopping list.

create table if not exists public.planned_recipes (
  recipe_id uuid primary key references public.recipes(id) on delete cascade,
  added_by uuid references auth.users(id) on delete set null,
  added_at bigint not null
);

alter table public.planned_recipes enable row level security;

drop policy if exists "planned: approved members read" on public.planned_recipes;
create policy "planned: approved members read"
  on public.planned_recipes for select using (public.is_approved());
drop policy if exists "planned: approved members add" on public.planned_recipes;
create policy "planned: approved members add"
  on public.planned_recipes for insert with check (public.is_approved());
drop policy if exists "planned: approved members change" on public.planned_recipes;
create policy "planned: approved members change"
  on public.planned_recipes for update using (public.is_approved()) with check (public.is_approved());
drop policy if exists "planned: approved members remove" on public.planned_recipes;
create policy "planned: approved members remove"
  on public.planned_recipes for delete using (public.is_approved());

revoke all on public.planned_recipes from anon, authenticated;
grant select, insert, update, delete on public.planned_recipes to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.planned_recipes;
exception when duplicate_object then null;
end $$;
