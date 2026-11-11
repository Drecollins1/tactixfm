-- Tactix FM -- ROLLBACK for migrations 085 and 086.
--
-- THIS IS THE ROLLBACK, not a candidate. Every definition below is
-- pg_get_functiondef() output recorded from the PRODUCTION project
-- wsqkmdopnqsipteswngx on 11 November 2026, before either migration was
-- applied, together with the ACL recorded beside it.
--
-- It supersedes 085-086-rollback-from-repo.sql, which was assembled from this
-- repository's history and was WRONG about finish_matches: production pays
-- 3,000 a win and 1,000 a draw multiplied by league tier, and no migration in
-- the repository contains that. Rolling back from git would have cut every
-- manager's match earnings. That is exactly what the recording was for.
--
-- ORDER. Roll the CODE back first (revert the merge on main and push), then
-- run this. Old code against new functions is a state 086 was written to
-- accept; new code against old functions is not.
--
-- WHEN. Only while "select id from matches where status = 'live'" returns
-- nothing. save_advance is replaced here, and a match mid-advance is the one
-- case where swapping it could lose a six-minute block of play.
--
-- THE COLUMNS ARE DELIBERATELY NOT DROPPED. They are additive and nullable,
-- the old code ignores them, and match_archive.forfeit / abandoned_minute may
-- by then be the only record of what an archived fixture was.

begin;

-- ---------------------------------------------------------------------------
-- 1. save_advance -- THE ONLY AWKWARD ONE.
--
-- 086 drops the eleven-argument form and creates a TWELVE-argument one
-- (p_abandoned jsonb default null). Dropping the twelve-argument form first is
-- not tidiness: leave both in place and an eleven-argument call is ambiguous,
-- which is worse than either version alone. A drop also loses the grants, so
-- they are re-applied below, to match the recorded ACL.
--
-- Recorded acl: {postgres=X/postgres,service_role=X/postgres}
-- ---------------------------------------------------------------------------

drop function if exists public.save_advance(
  uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb,
  timestamptz, integer, integer, jsonb);

CREATE OR REPLACE FUNCTION public.save_advance(p_match uuid, p_from integer, p_count integer, p_home integer, p_away integer, p_commentary jsonb, p_stats jsonb, p_state jsonb, p_full_time_at timestamp with time zone, p_pause_minute integer, p_pause_seconds integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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

  if p_pause_minute is not null
     and (coalesce(v_m.pause_requests -> 'waiting', '{}'::jsonb) <> '{}'::jsonb
          or coalesce(v_m.pause_requests -> 'atHalfTime', '{}'::jsonb) <> '{}'::jsonb) then
    perform pause_now(p_match, p_pause_minute, p_pause_seconds);
  end if;

  return true;
end;
$function$;

revoke all on function public.save_advance(
  uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb,
  timestamptz, integer, integer) from public, anon, authenticated;

grant execute on function public.save_advance(
  uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb,
  timestamptz, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 2. finish_matches
--
-- PRODUCTION'S OWN VERSION, which the repository does not have. The coins
-- clause pays 3,000 a win and 1,000 a draw, multiplied by league tier --
-- Silver 2.5, Gold 5.5, Platinum 11.25, Elite 22.5. Restore it exactly: the
-- version in migration 006 pays 1,500 and 500 flat with no multiplier.
--
-- Recorded acl: {postgres=X/postgres,service_role=X/postgres}
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.finish_matches()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
    -- human managers earn coins: 3,000 per win, 1,000 per draw (chat 41; was 1,500 and 500), 0 per loss
    update managers mg
       set coins = coalesce(mg.coins, 0) + round((3000 * t.w + 1000 * t.d) * case lg.tier when 'Silver' then 2.5 when 'Gold' then 5.5 when 'Platinum' then 11.25 when 'Elite' then 22.5 else 1 end)::int
      from totals t
      join clubs c on c.id = t.club_id join leagues lg on lg.id = t.league_id
     where c.claimed_by = mg.id
    returning 1
  )
  select count(*) into v_n from done;

  return v_n;
end;
$function$;

revoke all on function public.finish_matches() from public, anon, authenticated;
grant execute on function public.finish_matches() to service_role;

-- ---------------------------------------------------------------------------
-- 3. apply_match_fatigue
--
-- Byte for byte the version migration 083 installs. Recorded rather than
-- assumed, which is the only reason that can be said.
--
-- Recorded acl: {postgres=X/postgres,service_role=X/postgres}
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.apply_match_fatigue(p_match uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
-- Byte for byte the version migration 048 installs. The trigger that calls it
-- (archive_match_before_delete, BEFORE DELETE ON matches WHEN old.status =
-- 'completed') is untouched by 085, 086 and this script.
--
-- Recorded acl: {=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.archive_match()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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

-- No grant is re-applied: production's acl is the Postgres default, with
-- EXECUTE for public, anon and authenticated. It returns trigger, so a direct
-- call fails anyway, and "create or replace" leaves the acl alone.

-- ---------------------------------------------------------------------------
-- 5. The functions 085 and 086 ADD. Optional -- nothing in the old code calls
-- either, and leaving them in place costs nothing.
-- ---------------------------------------------------------------------------

drop function if exists public.resolve_forfeit(uuid, text);
drop function if exists public.awarded_from(text, integer, integer);

commit;

-- ---------------------------------------------------------------------------
-- AFTERWARDS, read-only:
--
--   select p.oid::regprocedure
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and p.proname in ('save_advance', 'finish_matches',
--                        'apply_match_fatigue', 'archive_match')
--    order by 1;
--
-- save_advance must appear EXACTLY ONCE, with ELEVEN arguments. And the one
-- that matters most, because it is the one git got wrong:
--
--   select pg_get_functiondef('public.finish_matches()'::regprocedure)
--            like '%11.25%' as tier_multiplier_is_back;
-- ---------------------------------------------------------------------------
