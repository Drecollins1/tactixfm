-- 036_clubs_can_be_deleted.sql
--
-- Tactix FM: a deleted club must not block the Sunday rollover (chat 42).
--
-- WHY THIS EXISTS
--
-- Season 7 would not roll over. The scheduler called /api/rollover every five
-- minutes and got HTTP 400 every time, and the error went nowhere. Ola had
-- finished 3rd in Silver, so for the first time ever the rollover had to
-- CREATE a division (Gold League 1), and to make room it deleted two AI clubs.
--
-- One of those clubs was named in a row of `transfers` -- the table the club
-- news feed reads, filled since migration 017 and now also by the club-to-club
-- offers shipped last week. Its foreign keys were plain `references`, so
-- Postgres refused the delete, and because apply_rollover is one all-or-nothing
-- statement the WHOLE season rollover was rolled back. Nothing was wrong with
-- the rollover logic; a single news row held the season hostage.
--
-- A transfer is history. If a club is deleted the record of the move should
-- survive with a blank on that side, not prevent the deletion.
--
-- WHAT WAS ALREADY DONE BY HAND
--
-- from_club_id and to_club_id were changed to `on delete set null` directly in
-- the Supabase SQL Editor on 4 October 2026, and rollover-direct.ts --apply
-- then completed the season: 3 leagues, 1,140 fixtures, 22 new AI clubs.
-- For those two columns this file is only a RECORD, so a rebuilt database
-- behaves the same. Re-running it is a no-op.
--
-- WHAT IS NEW HERE
--
-- `highest_bidder_club_id` is a THIRD reference to clubs, from the auction
-- fields, and it was NOT part of the hand fix. Every one of the 181 rows is
-- null today, so it cannot block anything yet -- but the first real auction bid
-- by a club that is later deleted would break Sunday again in exactly the same
-- way. This closes it before it can happen.
--
-- HOW IT WORKS
--
-- The block finds every foreign key on `transfers` that points at `clubs`,
-- whatever it is called, and rebuilds any that is not already `on delete set
-- null`. Driving it off the catalogue rather than hard-coded constraint names
-- means it is correct even if a name differs, and safe to run twice.
--
-- All three columns already hold nulls (51 / 122 / 181 rows), so none of them
-- is NOT NULL and `set null` cannot fail at delete time.

do $$
declare
  fk record;
begin
  for fk in
    select con.conname,
           att.attname as column_name,
           con.confdeltype
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
      join pg_class frel on frel.oid = con.confrelid
      cross join unnest(con.conkey) as k(attnum)
      join pg_attribute att on att.attrelid = rel.oid and att.attnum = k.attnum
     where con.contype = 'f'
       and nsp.nspname = 'public'
       and rel.relname = 'transfers'
       and frel.relname = 'clubs'
  loop
    if fk.confdeltype = 'n' then
      raise notice 'transfers.% already survives its club being deleted', fk.column_name;
    else
      execute format('alter table public.transfers drop constraint %I', fk.conname);
      execute format(
        'alter table public.transfers
           add constraint %I foreign key (%I) references public.clubs (id) on delete set null',
        fk.conname, fk.column_name);
      raise notice 'transfers.% now survives its club being deleted', fk.column_name;
    end if;
  end loop;
end $$;
