-- Gut & Grain — keep the eating history when a recipe is deleted, on a
-- project that already runs migrate-007. Safe to run more than once.
--
-- Run in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- (A fresh project gets all of this from schema.sql and does not need it.)
--
-- Until now, deleting a recipe deleted every "Cooked" of it too (on delete
-- cascade), and with them part of what the patient ate — the data the
-- pattern analysis works on. From now on the cook events stay; only their
-- link to the recipe is cleared. They keep their snapshot of ingredient
-- lines and dish traits, which is all the analysis needs.
-- (Events already deleted before this ran cannot be brought back.)

alter table public.cook_events alter column recipe_id drop not null;

-- Replace the foreign key, whatever it is called, with one that sets null.
do $$
declare c text;
begin
  for c in
    select con.conname
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any (con.conkey)
     where con.conrelid = 'public.cook_events'::regclass
       and con.contype = 'f'
       and att.attname = 'recipe_id'
  loop
    execute format('alter table public.cook_events drop constraint %I', c);
  end loop;
end $$;

alter table public.cook_events
  add constraint cook_events_recipe_id_fkey
  foreign key (recipe_id) references public.recipes(id) on delete set null;
