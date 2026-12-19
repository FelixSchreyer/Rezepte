-- Gut & Grain — ingredients left off the shopping list, on a project that
-- already runs migrate-003. Safe to run more than once.
--
-- Run in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- (A fresh project gets all of this from schema.sql and does not need it.)
--
-- When a recipe goes on the list, the ingredients ticked off in it ("have
-- that already") are stored with the entry, as the recipe's own ingredient
-- lines, and not counted on the list. Run this BEFORE the app version that
-- uses it goes live: that version sends the column whenever something was
-- ticked, and the save fails while the column is missing.

alter table public.shopping_items
  add column if not exists left_out text[] not null default '{}';
