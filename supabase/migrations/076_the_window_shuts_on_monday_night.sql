-- 076_the_window_shuts_on_monday_night.sql
--
-- APPLIED TO PRODUCTION 28 October 2026, by Ola, in the Club Empire SQL
-- editor (project wsqkmdopnqsipteswngx). Verified immediately after by
-- reading the rule back out of the live database one day at a time:
-- Sunday open from 09:15 and shut at 09:14, Monday open through 23:59,
-- Tuesday and Wednesday shut all day, Thursday open at 18:00 and 21:59
-- and shut at 17:59 and 22:00, Friday and Saturday shut. closes_at
-- answered Thursday 22:00 rather than the next Wednesday, which is the
-- 063 cap working again. Offers 453, transfers 709 and coins 4,533,444
-- were unchanged across the change, and the rollover was untouched.
--
-- Written down because 035 was not. Production had been hand-edited and
-- the folder never caught up, and reading the stale file is what sent
-- the first version of this work wrong. A migration sitting in this
-- folder is not evidence that production runs it. This line is.
--
-- THE TRANSFER WINDOW, CORRECTED -- AND THE TWO HALVES OF THE GAME MADE
-- TO AGREE ABOUT IT.
--
-- Ola's rule:
--
--   Sunday     open after the morning round, at the existing time
--   Monday     closes at the end of the day
--   Tue, Wed   shut
--   Thursday   the second window, at its existing times
--   otherwise  shut
--
-- WHAT WAS ACTUALLY THERE, read out of the live database rather than out
-- of this folder -- and the difference mattered.
--
-- Migration 035 in this repository says the window is Sunday from 09:15
-- plus all Monday and Tuesday, with no Thursday at all. I read that and
-- told Ola the browser was advertising a Thursday window the server
-- refused. The offers table said otherwise: 83 offers created on four
-- consecutive Thursdays, every one of them starting at exactly 18:00 and
-- none after 22:00. So pg_get_functiondef was asked, and the live
-- function is:
--
--   isodow between 1 and 2                          Monday, Tuesday
--   or isodow = 7 and time >= '09:15'               Sunday morning on
--   or isodow = 4 and time >= '18:00' and < '22:00' Thursday evening
--
-- The Thursday window is REAL and has been for at least a month. 035 is
-- stale: production was edited by hand and the file never caught up, the
-- same way matches, ai_offers_round and judge_swap_offer are hand-made.
-- The browser and the live database agreed with each other exactly --
-- Sunday 09:15 to Wednesday 00:00 plus Thursday evening, in both. The
-- only thing that disagreed was the file I trusted.
--
-- So THE ONLY BEHAVIOUR THIS CHANGES IS CLOSING TUESDAY. Sunday 09:15
-- and Thursday 18:00-22:00 are carried over from the live definition,
-- character for character.
--
-- AND IT FIXES A BUG THE THURSDAY WINDOW LEFT BEHIND. 063 capped every
-- offer at transfer_window_closes_at() so none outlives its window, and
-- that function still answers "the next Wednesday 00:00" because when it
-- was written there was one window. From a Thursday evening the next
-- Wednesday is six days away, so the cap never bites: all 83 Thursday
-- offers in the table expire on FRIDAY, hours after the window shut, as
-- inbox items that can only be rejected or withdrawn. Which is the exact
-- complaint 063 exists to prevent.
--
-- WAT IS THE SCHEDULE, and WAT is UTC+1 all year with no daylight saving,
-- so `at time zone 'Africa/Lagos'` is exact in March and October alike.
-- Nothing here reads the server's local time.
--
-- WHAT THIS DOES NOT TOUCH: prices, coins, squad limits, who may bid for
-- whom, the 24-hour offer life, or any other transfer mechanic. Only when
-- the window is open, when it next opens, and when it next shuts.

-- ---------------------------------------------------------------------
-- 1. IS IT OPEN?
--
-- The one rule. buy_player, sell_player, offer_for_star, make_offer and
-- respond_offer all call this, and so -- per migrations 063 and 065 -- do
-- the hand-made ai_offers_round and its companions. Redefining it here
-- moves every one of them at once, which is why there is still exactly
-- one version of the rule.
--
-- Monday "closes at 23:59" is read as the end of Monday: the whole of
-- isodow 1 is open and Tuesday 00:00 is shut. A close at 23:59:00 would
-- leave a dead minute that no manager could use and every clock would
-- round differently.

-- ---------------------------------------------------------------------
-- WHAT PRODUCTION WAS RUNNING BEFORE THIS FILE, recorded verbatim.
--
-- Read with pg_get_functiondef on 28 October 2026, because migration 035
-- in this folder is stale and reading it is what sent me wrong. This is
-- the "before" that the change below is a change FROM. It is not 035.
--
--   CREATE OR REPLACE FUNCTION public.transfer_window_open()
--    RETURNS boolean
--    LANGUAGE sql
--    STABLE
--   AS $function$
--     select extract(isodow from (now() at time zone 'Africa/Lagos')) between 1 and 2
--         or (extract(isodow from (now() at time zone 'Africa/Lagos')) = 7
--             and (now() at time zone 'Africa/Lagos')::time >= time '09:15')
--         or (extract(isodow from (now() at time zone 'Africa/Lagos')) = 4
--             and (now() at time zone 'Africa/Lagos')::time >= time '18:00'
--             and (now() at time zone 'Africa/Lagos')::time < time '22:00')
--   $function$
--
--   CREATE OR REPLACE FUNCTION public.transfer_window_closes_at()
--    RETURNS timestamp with time zone
--    LANGUAGE sql
--    STABLE
--    SET search_path TO 'public'
--   AS $function$
--     with lagos as (select now() at time zone 'Africa/Lagos' as t)
--     select (
--       date_trunc('day', (select t from lagos))
--       + make_interval(days => case ((3 - extract(isodow from (select t from lagos))::int + 7) % 7)
--                                 when 0 then 7
--                                 else ((3 - extract(isodow from (select t from lagos))::int + 7) % 7)
--                               end)
--     ) at time zone 'Africa/Lagos'
--   $function$
--
-- The diff from that to this is: `between 1 and 2` becomes `= 1`, and
-- closes_at learns there are two windows. Sunday 09:15 and Thursday
-- 18:00-22:00 are copied across unchanged. transfer_window_open() also
-- gains `set search_path to 'public'`, which the live one lacks and
-- every other function here has.
--
-- WHO ELSE OBEYS IT, confirmed rather than assumed:
--
--   ai_offers_round   read live. Its first statement is
--                     `if not transfer_window_open() then return ...
--                     'window shut'`. It inserts into offers, so the
--                     expiry cap below covers the computer clubs too.
--   respond_offer     063, lines 145-161: `reject` and `withdraw` return
--                     BEFORE the gate, so they still work when the window
--                     is shut -- deliberately, so an inbox can be
--                     emptied. `accept`, `counter`, `raise` and `pay` all
--                     fall through to it and are refused.
--   buy_player, sell_player, offer_for_star, make_offer
--                     each raise WINDOW_CLOSED or WINDOW_SHUT before
--                     doing anything.
--
-- And across 453 production offers spanning a month, not one accept,
-- payment or counter carries a decided_at from a moment when the window
-- was shut. The gate holds today; this only moves where it is.
--
-- ---------------------------------------------------------------------
-- THE INSTANT IS A PARAMETER, so the boundaries can be tested.
--
-- A rule written against now() can only be tested at whatever time the
-- test happens to run, and the two moments that matter here -- Monday
-- 23:59 and Tuesday 00:00 -- are an hour of the week each. So the rule
-- takes the instant, and the no-argument version every caller already
-- uses passes it now(). One definition, two doors.

create or replace function public.transfer_window_open_at(p_at timestamptz)
returns boolean language sql immutable set search_path to 'public' as $$
  with l as (select (p_at at time zone 'Africa/Lagos') as t)
  select
    -- Sunday, once the staggered 08:00 round is over (last kickoff 08:54)
    (extract(isodow from (select t from l)) = 7
       and (select t from l)::time >= time '09:15')
    -- all of Monday, up to and including 23:59:59
    or extract(isodow from (select t from l)) = 1
    -- Thursday evening, the second window
    or (extract(isodow from (select t from l)) = 4
       and (select t from l)::time >= time '18:00'
       and (select t from l)::time <  time '22:00')
$$;

create or replace function public.transfer_window_open()
returns boolean language sql stable set search_path to 'public' as $$
  select public.transfer_window_open_at(now())
$$;

-- ---------------------------------------------------------------------
-- 2. WHEN DOES THE CURRENT ONE SHUT?
--
-- Used by offer_dies_with_the_window (063) to cap an offer's expiry, so
-- no bid outlives the window it was made in. It used to compute "the next
-- Wednesday 00:00" because there was only ever one window; with two, the
-- answer is the next close of either, whichever comes first.
--
-- Asked while the window is shut it gives the close of the NEXT one,
-- which is the safe direction: an offer inserted by some path that did
-- not check still cannot outlive a window.

create or replace function public.transfer_window_closes_at(p_at timestamptz)
returns timestamptz language sql immutable set search_path to 'public' as $win$
  with l as (select (p_at at time zone 'Africa/Lagos') as t),
  -- the end of each window, in WAT: Tuesday 00:00 ends Sunday-Monday,
  -- Thursday 22:00 ends the evening one
  ends as (select * from (values (2, time '00:00'), (4, time '22:00')) as e(dow, at)),
  nexts as (
    select date_trunc('day', (select t from l))
           + make_interval(days =>
               ((e.dow - extract(isodow from (select t from l))::int + 7) % 7) + k * 7)
           + e.at as when_local
      from ends e, generate_series(0, 1) k
  )
  select min(when_local at time zone 'Africa/Lagos')
    from nexts
   where when_local > (select t from l)
$win$;

create or replace function public.transfer_window_closes_at()
returns timestamptz language sql stable set search_path to 'public' as $$
  select public.transfer_window_closes_at(now())
$$;

-- ---------------------------------------------------------------------
-- 3. AND WHEN DOES THE NEXT ONE OPEN?
--
-- New. The market page used to tell a manager "It opens again on Sunday
-- morning", which was a hard-coded sentence and is now wrong half the
-- time -- on a Tuesday the next opening is Thursday evening. The page
-- asks the database instead, so the two cannot drift again.
--
-- While a window is OPEN this returns the opening of the NEXT one, so a
-- caller can always say when the following one begins.

create or replace function public.transfer_window_opens_at(p_at timestamptz)
returns timestamptz language sql immutable set search_path to 'public' as $win$
  with l as (select (p_at at time zone 'Africa/Lagos') as t),
  opens as (select * from (values (7, time '09:15'), (4, time '18:00')) as o(dow, at)),
  nexts as (
    select date_trunc('day', (select t from l))
           + make_interval(days =>
               ((o.dow - extract(isodow from (select t from l))::int + 7) % 7) + k * 7)
           + o.at as when_local
      from opens o, generate_series(0, 1) k
  )
  select min(when_local at time zone 'Africa/Lagos')
    from nexts
   where when_local > (select t from l)
$win$;

create or replace function public.transfer_window_opens_at()
returns timestamptz language sql stable set search_path to 'public' as $$
  select public.transfer_window_opens_at(now())
$$;

-- ---------------------------------------------------------------------
-- GRANTS, IN PAIRS, which is the rule 065 wrote down after 063 revoked
-- without granting: "Taking the first line without the second is how you
-- close a door on your own server."
--
-- transfer_window_open() has never been revoked from anything, so it
-- still carries Postgres's default of EXECUTE to PUBLIC -- any browser
-- key could call it. Nothing does: /api/market calls it with the service
-- key, and the only other mentions in app/, components/ and lib/ are
-- comments. Checked before revoking, because tightening a grant is a
-- behaviour change even when it is an improvement.

revoke all on function public.transfer_window_open() from public, anon, authenticated;
grant execute on function public.transfer_window_open() to service_role;

revoke all on function public.transfer_window_open_at(timestamptz) from public, anon, authenticated;
grant execute on function public.transfer_window_open_at(timestamptz) to service_role;

revoke all on function public.transfer_window_closes_at() from public, anon, authenticated;
grant execute on function public.transfer_window_closes_at() to service_role;

revoke all on function public.transfer_window_closes_at(timestamptz) from public, anon, authenticated;
grant execute on function public.transfer_window_closes_at(timestamptz) to service_role;

revoke all on function public.transfer_window_opens_at() from public, anon, authenticated;
grant execute on function public.transfer_window_opens_at() to service_role;

revoke all on function public.transfer_window_opens_at(timestamptz) from public, anon, authenticated;
grant execute on function public.transfer_window_opens_at(timestamptz) to service_role;
