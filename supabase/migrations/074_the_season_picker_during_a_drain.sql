-- 074_the_season_picker_during_a_drain.sql
--
-- A SEASON MUST NOT BE BOTH FINISHED AND CURRENT AT THE SAME TIME.
--
-- seasons_for_club (059) builds its list of FINISHED seasons from
-- match_archive, and its one CURRENT season from the club's placing. That
-- was sound while the archive could only ever hold a season that was over:
-- the archive is written by a BEFORE DELETE trigger on matches, and the
-- only thing that deleted a season's matches was the rollover, in a single
-- statement, by which time the season was already closed.
--
-- 073 changed that. The rollover now drains the old season's matches in
-- batches across cron ticks, and the season stays ACTIVE until the drain
-- finishes and apply_rollover commits. So for the length of the drain the
-- archive holds some of the active season's matches -- and the function
-- returns that season twice: once as finished, once as current.
--
-- WHAT THAT LOOKS LIKE TO A MANAGER. /api/league-results sorts the list by
-- season number and takes the first, so which of the two duplicates it
-- picks is not defined. Pick the "finished" one and the page reads only
-- match_archive, which during a drain is only the part already deleted --
-- a season showing four rounds out of thirty-eight. And the season picker
-- lists "Season 11" twice.
--
-- Found by opening the real pages as a signed-in manager half way through a
-- drain (sim/manager-during-rollover.ts), which is the only way it would
-- have been found: every database-level assertion about the drain passed.
--
-- THE FIX. One clause: a season that is still active is never reported as
-- finished. It then appears exactly once, as current, and the current
-- branch of /api/league-results reads `matches` and `match_archive`
-- together -- complete at every instant of the drain, because the trigger
-- hands each match from one to the other atomically.
--
-- Nothing else changes. Outside a rollover the archive holds no row for an
-- active season, so the new clause excludes nothing.

create or replace function public.seasons_for_club(p_club uuid)
returns table (
  season_id uuid,
  season_number integer,
  league_id uuid,
  league_name text,
  is_current boolean
)
language sql
stable
set search_path to 'public'
as $function$
  -- seasons that are over, from the archive. season_id is checked because a
  -- friendly deleted after it was played lands here too, carrying none; and
  -- the active season is excluded because during a rollover drain its
  -- matches are in the archive while it is still being played (074).
  (
    select distinct on (a.season_id)
           a.season_id, a.season_number, a.league_id, a.league_name, false
      from match_archive a
     where (a.home_club_id = p_club or a.away_club_id = p_club)
       and a.season_id is not null
       and not exists (
         select 1 from seasons s where s.id = a.season_id and s.is_active
       )
     order by a.season_id, a.played_at desc
  )
  union all
  -- the season being played now: known from the club's placing, not from
  -- its results, so it is there on the Monday morning before a ball is
  -- kicked
  (
    select s.id,
           s.season_number,
           lc.league_id,
           l.name,
           true
      from seasons s
      join league_clubs lc on lc.club_id = p_club
      join leagues l on l.id = lc.league_id
     where s.is_active
     limit 1
  )
$function$;

revoke all on function public.seasons_for_club(uuid) from public, anon, authenticated;
-- same grant as 059: only the service key calls it, through /api/league-results
grant execute on function public.seasons_for_club(uuid) to service_role;
