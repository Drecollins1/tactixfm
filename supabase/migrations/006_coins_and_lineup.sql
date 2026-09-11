-- 006_coins_and_lineup.sql
--
-- Club Empire: coin rewards at full time + atomic Starting XI saving.
-- Run in the Supabase SQL Editor on 11 September 2026 (chat 39).
-- This file is a RECORD of what is in the database. Running it again is safe
-- (create or replace), but nothing runs it automatically.
--
-- 1. finish_matches() now also pays human managers at full time:
--    +1,500 per win, +500 per draw, 0 per loss (decided by Ola, chat 39).
--    Paid in the SAME statement that completes the match and adds the points,
--    guarded by stats_applied, so coins can never be paid twice.
--    AI clubs have no manager and earn nothing.
--    Replaces the version in 005_live_matches.sql.
--
-- 2. set_lineup(club, xi, bench) changes every player's squad role in ONE
--    statement, after checking: 11 different players, all in the club,
--    exactly one goalkeeper, bench of at most 7 with no overlap.
--    Used by app/api/squad/route.ts (which also checks the positional shape
--    with clear messages: 1 GK, 3-5 DEF, 2-6 MID, 1-3 FWD).
--
-- Both locked so only the server (service_role) can run them.
--
-- Tested before running (local Postgres): coins +2,000 for a win and a draw,
-- +500 for a draw and a loss, nothing paid twice, AI clubs untouched;
-- lineup saved as 11/7/7; two goalkeepers refused; a player from another
-- club refused; failed saves changed nothing; anon refused.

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
  ),
  coins as (
    -- human managers earn coins: 1,500 per win, 500 per draw, 0 per loss
    update managers mg
       set coins = coalesce(mg.coins, 0) + 1500 * t.w + 500 * t.d
      from totals t
      join clubs c on c.id = t.club_id
     where c.claimed_by = mg.id
    returning 1
  )
  select count(*) into v_n from done;

  return v_n;
end;
$$;

revoke all on function public.finish_matches() from public, anon, authenticated;
grant execute on function public.finish_matches() to service_role;

create or replace function public.set_lineup(p_club_id uuid, p_xi uuid[], p_bench uuid[])
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_count integer;
  v_n     integer;
begin
  -- exactly 11, no repeats
  if coalesce(array_length(p_xi, 1), 0) <> 11
     or (select count(distinct x) from unnest(p_xi) as x) <> 11 then
    raise exception 'BAD_LINEUP: the Starting XI must be 11 different players';
  end if;

  -- all 11 must belong to this club
  select count(*) into v_count from players where club_id = p_club_id and id = any(p_xi);
  if v_count <> 11 then
    raise exception 'BAD_LINEUP: a Starting XI player is not in this club';
  end if;

  -- exactly one goalkeeper
  select count(*) into v_count from players
   where club_id = p_club_id and id = any(p_xi) and position = 'GK';
  if v_count <> 1 then
    raise exception 'BAD_LINEUP: the Starting XI needs exactly one goalkeeper';
  end if;

  -- bench: at most 7, all in this club, none also in the XI
  if coalesce(array_length(p_bench, 1), 0) > 7
     or exists (select 1 from unnest(p_bench) as b where b = any(p_xi)) then
    raise exception 'BAD_LINEUP: bad bench';
  end if;

  select count(*) into v_count from players where club_id = p_club_id and id = any(p_bench);
  if v_count <> coalesce(array_length(p_bench, 1), 0) then
    raise exception 'BAD_LINEUP: a bench player is not in this club';
  end if;

  -- one statement: every player's role changes together or not at all
  update players
     set squad_role = case
                        when id = any(p_xi)    then 'Starting XI'
                        when id = any(p_bench) then 'Bench'
                        else 'Reserve'
                      end
   where club_id = p_club_id;
  get diagnostics v_n = row_count;

  return v_n;
end;
$$;

revoke all on function public.set_lineup(uuid, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.set_lineup(uuid, uuid[], uuid[]) to service_role;
