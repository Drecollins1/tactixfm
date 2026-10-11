-- 053_fresh_legs_each_season.sql
--
-- EVERY PLAYER STARTS THE SEASON FRESH (chat 43).
--
-- WHICH FIELD IS THE HEALTH BAR
--
-- players has three things that could be mistaken for one: `freshness`, 0 to
-- 100, which is the bar a manager sees and what a match drains; `injured_for`,
-- a count of matches still to sit out; and `stamina`, which is an ABILITY,
-- part of how good the player is, and must never be touched. Only freshness
-- is reset here. Right now it runs from 47 to 100 across the squads.
--
-- Injuries are deliberately left alone. A man with two matches to serve still
-- has them in the new season, which is how football works and how every other
-- part of this game already treats him. Say the word and that changes, but it
-- is a rule, not an oversight.
--
-- WHY A TRIGGER, NOT A LINE IN apply_rollover
--
-- apply_rollover is three hundred lines, all-or-nothing, and has been edited
-- by hand in the SQL editor more than once -- the version running is not
-- necessarily the version in 004, which is exactly how save_advance came to
-- be invisible until it broke half time four times over (052). Replacing it
-- from a file could quietly undo those edits.
--
-- A trigger needs none of that, and gives three things for free:
--
--   ATOMIC       it runs inside the rollover's own transaction, so if the
--                rollover fails and rolls back, so does the reset. There is
--                no state where some clubs are fresh and others are not.
--   IDEMPOTENT   it fires only on the false-to-true transition. A retried
--                job, a repeated cron, or a manager refreshing cannot reset
--                anybody twice, and resetting twice would be harmless anyway.
--   UNFORGETTABLE  whatever starts a season in future -- the rollover, a
--                hand-written insert, a script -- gets it without remembering.
--
-- The rollover both UPDATES an existing season to active and INSERTS a new
-- active one, in different branches, so the trigger covers both.
--
-- It does not depend on anyone being online: /api/rollover is a Vercel cron
-- every five minutes, and the gate is Sunday 22:00 WAT.

create or replace function public.freshen_squads()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_woke integer;
begin
  -- only on the moment a season becomes the live one
  if not new.is_active then
    return new;
  end if;
  if tg_op = 'UPDATE' and coalesce(old.is_active, false) then
    return new;
  end if;

  update players
     set freshness = 100
   where freshness is distinct from 100;

  get diagnostics v_woke = row_count;
  raise notice 'season % starts: % players back to full freshness',
    new.season_number, v_woke;

  return new;
end;
$function$;

drop trigger if exists freshen_on_new_season on public.seasons;

create trigger freshen_on_new_season
  after insert or update of is_active on public.seasons
  for each row
  execute function public.freshen_squads();
