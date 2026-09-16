-- 021_free_club_of_deleted_manager.sql
--
-- Club Empire: what happens to a club when its manager is deleted (chat 40).
-- Run in the Supabase SQL Editor on 16 September 2026.
-- This file is a RECORD of what is in the database.
--
-- Migration 020 gave managers a foreign key to auth.users with ON DELETE
-- CASCADE, and that surfaced a hole: deleting a manager left his CLUB with
-- claimed_by pointing at somebody who no longer existed. That club would sit
-- in a league playing fixtures, counted as managed, and claimable by nobody.
--
-- THE DECISION (Ola's): free the club, but strip back anything the old manager
-- bought. Deleting the club instead would tear a hole in a running season --
-- every other club in that league would lose a scheduled opponent.
--
-- What the next manager inherits, and what he does not:
--   - the players and the league record: KEPT. The fixtures are already
--     played; there is no honest way to undo them.
--   - the ground: back to level 1. Nobody inherits something that was paid
--     for, which matters more once coins can be bought with money.
--   - the coins: they live on the MANAGER, not the club, so they leave with
--     him. The next signup starts with the normal amount, automatically.
--   - the name: setup_completed_at is cleared, so the next manager makes his
--     own choice rather than living with somebody else's one-time rename.
--
-- Until somebody claims it, the club still shows the old owner's name in the
-- league table. Left deliberately: resetting it would mean inventing a name
-- that does not clash with the other nineteen, which is more machinery than
-- the problem deserves.
--
-- Tested on a local Postgres: deleting the login removed the manager, freed
-- the club, dropped the ground from 3 to 1, and cleared the naming. The squad
-- and the record survived.

create or replace function public.free_club_of_deleted_manager() returns trigger
language plpgsql set search_path to 'public' as $free$
begin
  update clubs
     set claimed_by = null,
         stadium_level = 1,
         setup_completed_at = null
   where claimed_by = old.id;
  return old;
end;
$free$;

drop trigger if exists free_club_on_manager_delete on public.managers;
create trigger free_club_on_manager_delete
after delete on public.managers
for each row execute function public.free_club_of_deleted_manager();
