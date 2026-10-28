-- ROLLBACK FOR 076 -- the production functions exactly as they were.
--
-- NOT A MIGRATION. This file is never applied as part of a deployment.
-- It exists so that undoing 076 is a paste rather than an archaeology
-- exercise, which is the lesson of 035: the repository's copy of
-- transfer_window_open() had been stale for weeks and nobody could tell
-- by reading it.
--
-- These two definitions were read out of the live Club Empire database
-- with pg_get_functiondef on 28 October 2026, immediately before 076 was
-- applied. They are character for character what was running.
--
-- TO ROLL BACK: run everything below in the Club Empire SQL editor. It
-- restores Tuesday, puts closes_at back to "the next Wednesday", and
-- leaves the three new _at(timestamptz) functions in place, harmless and
-- uncalled. Drop those too if you want nothing of 076 left:
--
--   drop function if exists public.transfer_window_open_at(timestamptz);
--   drop function if exists public.transfer_window_closes_at(timestamptz);
--   drop function if exists public.transfer_window_opens_at(timestamptz);
--   drop function if exists public.transfer_window_opens_at();
--
-- Note the LAST one: transfer_window_opens_at() did not exist before 076.
-- /api/market calls it, so drop it only after the application has been
-- reverted too, or the market page loses its countdown (it degrades to
-- no time rather than an error -- windowTimes() returns null on error --
-- but there is no reason to leave it broken).
--
-- WHAT THIS DOES NOT UNDO: nothing, because 076 changes nothing else. It
-- creates and replaces functions and sets grants. It writes no row, adds
-- no column and drops no table. Offers, coins and transfers are
-- untouched by both the migration and this rollback.

create or replace function public.transfer_window_open()
 returns boolean
 language sql
 stable
as $function$
  select extract(isodow from (now() at time zone 'Africa/Lagos')) between 1 and 2
      or (extract(isodow from (now() at time zone 'Africa/Lagos')) = 7
          and (now() at time zone 'Africa/Lagos')::time >= time '09:15')
      or (extract(isodow from (now() at time zone 'Africa/Lagos')) = 4
          and (now() at time zone 'Africa/Lagos')::time >= time '18:00'
          and (now() at time zone 'Africa/Lagos')::time < time '22:00')
$function$;

create or replace function public.transfer_window_closes_at()
 returns timestamp with time zone
 language sql
 stable
 set search_path to 'public'
as $function$
  with lagos as (select now() at time zone 'Africa/Lagos' as t)
  select (
    date_trunc('day', (select t from lagos))
    + make_interval(days => case ((3 - extract(isodow from (select t from lagos))::int + 7) % 7)
                              when 0 then 7
                              else ((3 - extract(isodow from (select t from lagos))::int + 7) % 7)
                            end)
  ) at time zone 'Africa/Lagos'
$function$;

-- The grants 076 set are deliberately NOT undone. Before it, these two
-- carried Postgres's default of EXECUTE to PUBLIC, which no caller needs:
-- /api/market uses the service key and nothing in app/, components/ or
-- lib/ calls them from a browser. Leaving them locked down is the safer
-- half of 076 and costs nothing to keep.
--
-- Check afterwards -- this should read false on a Tuesday and true on a
-- Thursday evening:
--
--   select transfer_window_open(), transfer_window_closes_at();
