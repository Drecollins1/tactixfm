-- 059_the_season_picker_knows_about_now.sql
--
-- TWO FAULTS IN seasons_for_club, ONE OF THEM MINE.
--
-- Ola, after the season 9 rollover: the picker showed a blank entry and
-- defaulted to season 8 while season 9 was active.
--
-- FAULT ONE: A FRIENDLY IS NOT A SEASON.
--
-- The "current season" branch reads:
--
--     from matches m
--    where (m.home_club_id = p_club or m.away_club_id = p_club)
--      and m.status = 'completed'
--
-- Da Newbreed FC played a friendly on 11 October. It is completed, it
-- belongs to that club -- and since 055 it carries season_id NULL, because
-- a friendly belongs to no competition. So `distinct on (m.season_id)`
-- returned one row with a null season, a null number and a null league,
-- flagged is_current. That is the blank entry.
--
-- It is a fault I introduced. 055 set season_id to null to stop the
-- rollover deleting a friendly out from under two managers, and I checked
-- what read season_id in the ENGINE -- simulate-due, playMatch, liveMatch,
-- none of which care. I did not check what read it on the SCREENS. This is
-- the one place that did.
--
-- FAULT TWO: THE SEASON BEING PLAYED NOW HAD TO WAIT FOR A RESULT.
--
-- That branch only ever saw a season through a COMPLETED match, so between
-- the rollover and the first final whistle a manager's current season did
-- not exist as far as the picker was concerned. Every Monday morning of
-- every season, for the whole game. It is why the picker fell back to
-- season 8: that was the only season it could see.
--
-- A club's current season is not something to be inferred from its
-- results. It is the active season, and the league it has been placed in,
-- both of which are known the moment the rollover finishes.
--
-- Nothing else changes: past seasons still come from match_archive, which
-- is what 048 built it for.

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
  -- friendly deleted after it was played lands here too, carrying none.
  (
    select distinct on (a.season_id)
           a.season_id, a.season_number, a.league_id, a.league_name, false
      from match_archive a
     where (a.home_club_id = p_club or a.away_club_id = p_club)
       and a.season_id is not null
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
grant execute on function public.seasons_for_club(uuid) to service_role;
