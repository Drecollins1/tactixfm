-- 061_daily_rest_lockdown.sql
--
-- Tactix FM: close the one table Supabase's advisor flagged.
-- Run in the Supabase SQL Editor. This file is a RECORD of what is in
-- the database.
--
-- WHY. daily_rest was created by hand alongside apply_overnight_rest()
-- rather than by a migration, so it never got the lockdown every other
-- bookkeeping table here has. Of the twenty-four tables in public it
-- was the only one with rls_enabled = false, which means anyone holding
-- the publishable key -- and that key ships in the browser bundle, so
-- that is anyone at all -- could write to it.
--
-- Reading it leaks nothing: a date, a timestamp and a count. The damage
-- is in writing. The table is how the night's rest claims the day, so
-- deleting a row lets the rest apply again and hands every club another
-- third of its missing fitness, as often as the attacker likes; and
-- inserting tomorrow's date stops it applying at all. Either one moves
-- every player's legs in a live season.
--
-- No policies are added. service_role bypasses RLS, the rest is applied
-- by apply_overnight_rest() through the server's key, and nothing in
-- the client has ever read this table -- there is not one reference to
-- it outside the installer that created it. Enabled with no policy is
-- therefore closed to everybody but the server, which is the same
-- lockdown adverts, alerts, offers, team_talks and the rest already
-- have.

-- RUN THIS ON ITS OWN, FIRST. It is the whole fix.
alter table public.daily_rest enable row level security;

-- ---------------------------------------------------------------------
-- AND THE FUNCTION THAT WRITES IT, run as its own statement.
--
-- apply_overnight_rest() was created by hand with the table and no
-- migration ever revoked it, so it still carries Postgres's default of
-- EXECUTE to PUBLIC -- which the publishable key holds. Its signature
-- was checked rather than assumed: pg_proc says no arguments, and
-- restore_lineups(uuid) beside it is already locked down by 009.
--
-- Closing the table was the fix that mattered, because the day-claim
-- row is what stops the rest applying twice. This closes the door as
-- well as the window, and matches what the other forty-odd functions
-- in this project already have.

revoke all on function public.apply_overnight_rest() from public, anon, authenticated;
grant execute on function public.apply_overnight_rest() to service_role;

-- Check afterwards: this should return no rows.
--
--   select c.relname
--   from pg_class c join pg_namespace n on n.oid = c.relnamespace
--   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
