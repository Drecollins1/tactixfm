-- Tactix FM -- ROLLBACK CANDIDATE for migrations 085 and 086.
--
-- WHAT THIS IS. The definitions 085 and 086 replace, as they stand in THIS
-- REPOSITORY'S HISTORY, assembled into one script. It is a candidate, not the
-- rollback: production may hold a hand-made definition that never became a
-- migration, and a file built from git cannot know that.
--
-- BEFORE USING IT, run supabase/rollback/record-production-before-085-086.sql
-- against production (read-only) and diff what it returns against the bodies
-- below. WHERE THEY DIFFER, PRODUCTION WINS -- paste its recorded definition
-- in place of the one here.
--
-- ORDER. Roll the CODE back first (revert the merge on main and push), then
-- run this. Old code against new functions is a state 086 was written to
-- accept; new code against old functions is not.
--
-- THE COLUMNS ARE DELIBERATELY NOT DROPPED. They are additive and nullable,
-- the old code ignores them, and match_archive.forfeit / abandoned_minute may
-- by then be the only record of what an archived fixture was.
--
-- Sources, line for line:
--   save_advance        052_the_whistle_break_actually_stops.sql lines 37-78
--   finish_matches      006_coins_and_lineup.sql lines 28-87
--   apply_match_fatigue 083_goals_are_credited_by_row.sql lines 54-150
--   archive_match       048_keep_the_results.sql lines 63-91
--
-- Generated 11 November 2026 from branch release-b-reconciled.

begin;

-- ---------------------------------------------------------------------------
-- 1. save_advance -- THE ONLY AWKWARD ONE.
--
-- 086 drops the eleven-argument form and creates a TWELVE-argument one
-- (p_abandoned jsonb default null). Dropping the twelve-argument form first is
-- not tidiness: leave both in place and an eleven-argument call is ambiguous,
-- which is worse than either version alone. A drop also loses the grants, so
-- they are re-applied below -- check them against the recorded proacl.
-- ---------------------------------------------------------------------------

drop function if exists public.save_advance(
  uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb,
  timestamptz, integer, integer, jsonb);

create or replace function public.save_advance(
  p_match uuid, p_from integer, p_count integer, p_home integer, p_away integer,
  p_commentary jsonb, p_stats jsonb, p_state jsonb,
  p_full_time_at timestamp with time zone, p_pause_minute integer, p_pause_seconds integer
)
returns boolean
language plpgsql
set search_path to 'public'
as $function$
declare
  v_m matches%rowtype;
begin
  select * into v_m from matches where id = p_match for update;
  if not found or v_m.status <> 'live' then return false; end if;
  if v_m.paused_until is not null then return false; end if;
  if (v_m.engine_state ->> 'fromMinute') is distinct from p_from::text
     or jsonb_array_length(coalesce(v_m.engine_state -> 'events', '[]'::jsonb)) <> p_count then
    return false;
  end if;

  update matches
     set home_score   = p_home,
         away_score   = p_away,
         commentary   = p_commentary,
         match_stats  = p_stats,
         engine_state = p_state,
         full_time_at = coalesce(p_full_time_at, full_time_at)
   where id = p_match;

  -- A break is due when somebody asked for an ordinary pause, OR when somebody
  -- booked the whistle (049). The second half of this condition is the fix:
  -- the booking lives in atHalfTime and never touches `waiting`, so the old
  -- test could not see it.
  if p_pause_minute is not null
     and (coalesce(v_m.pause_requests -> 'waiting', '{}'::jsonb) <> '{}'::jsonb
          or coalesce(v_m.pause_requests -> 'atHalfTime', '{}'::jsonb) <> '{}'::jsonb) then
    perform pause_now(p_match, p_pause_minute, p_pause_seconds);
  end if;

  return true;
end;
$function$;

revoke all on function public.save_advance(uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb, timestamptz, integer, integer) from public, anon, authenticated;
grant execute on function public.save_advance(uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb, timestamptz, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 2. finish_matches
--
-- Same signature as the version 086 installs, so "create or replace"
-- replaces it in place and its grants survive; they are re-stated anyway so
-- this script is complete on its own.
-- ---------------------------------------------------------------------------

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

-- ---------------------------------------------------------------------------
-- 3. apply_match_fatigue
--
-- Same signature as the version 086 installs, so "create or replace"
-- replaces it in place and its grants survive; they are re-stated anyway so
-- this script is complete on its own.
-- ---------------------------------------------------------------------------

create or replace function public.apply_match_fatigue(p_match uuid)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_m       matches%rowtype;
  v_tired   integer := 0;
  v_rested  integer := 0;
  v_hurt    integer := 0;
  v_healed  integer := 0;
begin
  update matches set fatigue_applied = true
   where id = p_match and fatigue_applied = false
  returning * into v_m;

  if not found then
    return jsonb_build_object('ok', true, 'alreadyDone', true);
  end if;

  with played as (
    update players p
       set freshness = greatest(0, least(100,
             p.freshness
             + round((100 - p.freshness) * 0.20)::int
             - greatest(4, round(
                 (10 * (1.9 - (coalesce(p.stamina, 60)::numeric / 60))) + (random() * 4 - 2)
               )::int))),
           apps = coalesce(p.apps, 0) + 1
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and p.squad_role = 'Starting XI'
       and coalesce(p.injured_for, 0) = 0
    returning 1
  )
  select count(*) into v_tired from played;

  with rested as (
    update players p
       set freshness = least(100, p.freshness + round((100 - p.freshness) * 0.50)::int)
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and (p.squad_role is distinct from 'Starting XI' or coalesce(p.injured_for, 0) > 0)
    returning 1
  )
  select count(*) into v_rested from rested;

  with hurt as (
    update players p
       set injured_for = 1 + floor(random() * 6)::int
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and p.squad_role = 'Starting XI'
       and coalesce(p.injured_for, 0) = 0
       and random() < (0.0025 + (100 - p.freshness)::numeric / 100 * 0.0175)
    returning 1
  )
  select count(*) into v_hurt from hurt;

  with healed as (
    update players p
       set injured_for = p.injured_for - 1
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and coalesce(p.injured_for, 0) > 0
    returning 1
  )
  select count(*) into v_healed from healed;

  -- goals, assists and clean sheets, from the match itself (chat 41),
  -- credited by row where the event carries one (chat 59)
  update players p set goals = p.goals + x.n
    from (
      select case when e->>'team' = 'home' then v_m.home_club_id else v_m.away_club_id end as club_id,
             nullif(e->>'playerId', '') as pid,
             e->>'player' as name, count(*)::int as n
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e->>'type' in ('goal', 'penalty_goal')
       group by 1, 2, 3
    ) x
   where p.club_id = x.club_id
     and case when x.pid is not null then p.id::text = x.pid else p.name = x.name end;

  update players p set assists = p.assists + x.n
    from (
      select case when e->>'team' = 'home' then v_m.home_club_id else v_m.away_club_id end as club_id,
             nullif(e->>'assistId', '') as pid,
             e->>'assist' as name, count(*)::int as n
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e->>'type' = 'goal' and coalesce(e->>'assist', '') <> ''
       group by 1, 2, 3
    ) x
   where p.club_id = x.club_id
     and case when x.pid is not null then p.id::text = x.pid else p.name = x.name end;

  update players p set clean_sheets = p.clean_sheets + 1
   where p.position = 'GK' and p.squad_role = 'Starting XI'
     and ((p.club_id = v_m.home_club_id and coalesce(v_m.away_score, 0) = 0)
       or (p.club_id = v_m.away_club_id and coalesce(v_m.home_score, 0) = 0));

  return jsonb_build_object('ok', true, 'tired', v_tired, 'rested', v_rested,
                            'hurt', v_hurt, 'recovering', v_healed);
end;
$function$;

revoke all on function public.apply_match_fatigue(uuid) from public, anon, authenticated;
grant execute on function public.apply_match_fatigue(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. archive_match
--
-- A trigger function, replaced in place. The trigger itself (from 048) is
-- not touched by 085, 086 or this script.
-- ---------------------------------------------------------------------------

create or replace function public.archive_match()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  insert into match_archive (
    id, season_id, season_number, league_id, league_name, round, played_at,
    home_club_id, home_name, home_score, away_club_id, away_name, away_score
  )
  values (
    old.id,
    old.season_id,
    (select s.season_number from seasons s where s.id = old.season_id),
    old.league_id,
    (select l.name from leagues l where l.id = old.league_id),
    old.round,
    old.match_date,
    old.home_club_id,
    (select c.name from clubs c where c.id = old.home_club_id),
    old.home_score,
    old.away_club_id,
    (select c.name from clubs c where c.id = old.away_club_id),
    old.away_score
  )
  on conflict (id) do nothing;
  return old;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 5. The functions 085 and 086 ADD. Optional -- nothing in the old code calls
-- either, and leaving them in place costs nothing.
-- ---------------------------------------------------------------------------

drop function if exists public.resolve_forfeit(uuid, text);
drop function if exists public.awarded_from(text, integer, integer);

commit;

-- ---------------------------------------------------------------------------
-- AFTERWARDS, confirm the signatures are back. Read-only:
--
--   select p.oid::regprocedure
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and p.proname in ('save_advance', 'finish_matches',
--                        'apply_match_fatigue', 'archive_match')
--    order by 1;
--
-- save_advance must appear EXACTLY ONCE, with ELEVEN arguments.
-- ---------------------------------------------------------------------------
