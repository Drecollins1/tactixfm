-- 005_live_matches.sql
--
-- Club Empire: live matches (full_time_at column + finish_matches function).
-- Run in the Supabase SQL Editor on 11 September 2026 (chat 39).
-- This file is a RECORD of what is in the database. Running it again is safe,
-- but nothing runs it automatically.
--
-- Used by: lib/playMatch.ts (finishDueMatches) via app/api/simulate-due.
--
-- How a match now flows:
--   scheduled -> in_progress (being played by the engine, a few seconds)
--             -> live        (result saved, revealed in real time on the
--                             match page: 1 match minute = 5 seconds)
--             -> completed   (finish_matches(), at full_time_at)
--
-- finish_matches() marks every live match past its full time as completed
-- AND adds its points to league_clubs in ONE statement, using increments
-- (played = played + 1) rather than read-then-write, so two matches can never
-- overwrite each other's points. stats_applied guards against counting twice.
--
-- Locked so only the server (service_role, the secret key) can run it.
--
-- Tested before running (local Postgres, sample data): a club playing twice in
-- one batch got both results; a match before full time was left alone; a
-- second call finished 0 (no double points); anon was refused.

alter table public.matches add column if not exists full_time_at timestamptz;

create or replace function public.finish_matches()
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_n integer;
begin
  with done as (
    update matches
       set status = 'completed', stats_applied = true
     where status = 'live'
       and stats_applied = false
       and (full_time_at is null or full_time_at <= now())
    returning league_id, home_club_id, away_club_id, home_score, away_score
  ),
  sides as (
    select league_id, home_club_id as club_id, home_score as gf, away_score as ga from done
    union all
    select league_id, away_club_id, away_score, home_score from done
  ),
  totals as (
    select league_id, club_id,
           (count(*))::int                          as p,
           (count(*) filter (where gf > ga))::int   as w,
           (count(*) filter (where gf = ga))::int   as d,
           (count(*) filter (where gf < ga))::int   as l,
           (sum(gf))::int                           as gf_total,
           (sum(ga))::int                           as ga_total
      from sides
     group by league_id, club_id
  ),
  applied as (
    update league_clubs lc
       set played        = coalesce(lc.played, 0) + t.p,
           won           = coalesce(lc.won, 0) + t.w,
           drawn         = coalesce(lc.drawn, 0) + t.d,
           lost          = coalesce(lc.lost, 0) + t.l,
           goals_for     = coalesce(lc.goals_for, 0) + t.gf_total,
           goals_against = coalesce(lc.goals_against, 0) + t.ga_total,
           points        = coalesce(lc.points, 0) + 3 * t.w + t.d
      from totals t
     where lc.league_id = t.league_id
       and lc.club_id = t.club_id
    returning 1
  )
  select count(*) into v_n from done;

  return v_n;
end;
$$;

revoke all on function public.finish_matches() from public, anon, authenticated;
grant execute on function public.finish_matches() to service_role;
