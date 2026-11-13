-- wsqkmdopnqsipteswngx as it was at 2026-11-13T13:31:20.00592+00:00
--
-- CAPTURED, NOT RECONSTRUCTED. Every definition below was read out of
-- pg_proc on that project, with the grants that were on it. Running
-- this file puts those functions back exactly as they were found.
--
-- It does NOT undo columns, tables or data: see the rollback section
-- of each migration for those.

-- ----------------------------------------------------------------
-- apply_match_fatigue(uuid)
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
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
  v_sh_home boolean;
  v_sh_away boolean;
  r         record;
  v_club    uuid;
  v_sheet   boolean;
  v_who     uuid;
  v_cnt     integer;
  v_why     text;
  v_lost    jsonb := '[]'::jsonb;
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

  v_sh_home := case
    when jsonb_typeof(v_m.lineup_before -> 'home' -> 'xi') = 'array'
    then jsonb_array_length(v_m.lineup_before -> 'home' -> 'xi') > 0
    else false end;
  v_sh_away := case
    when jsonb_typeof(v_m.lineup_before -> 'away' -> 'xi') = 'array'
    then jsonb_array_length(v_m.lineup_before -> 'away' -> 'xi') > 0
    else false end;

  for r in
    with ev as (
      select 'goals'::text as stat,
             e ->> 'team' as side,
             nullif(e ->> 'playerId', '') as pid,
             e ->> 'player' as name
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e ->> 'type' in ('goal', 'penalty_goal')
      union all
      select 'assists'::text,
             e ->> 'team',
             nullif(e ->> 'assistId', ''),
             e ->> 'assist'
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e ->> 'type' = 'goal' and coalesce(e ->> 'assist', '') <> ''
    )
    select stat, side, pid, name, count(*)::int as n
      from ev
     group by 1, 2, 3, 4
  loop
    v_club  := case when r.side = 'home' then v_m.home_club_id
                    else v_m.away_club_id end;
    v_sheet := case when r.side = 'home' then v_sh_home else v_sh_away end;
    v_who   := null;
    v_why   := null;

    if r.pid is not null then
      select p.id into v_who
        from players p
       where p.id::text = r.pid
         and (took_part(v_m.lineup_before, r.side, p.id) or p.club_id = v_club);
      if v_who is null then
        v_why := 'no-row-for-that-id-at-this-fixture';
      end if;

    elsif v_sheet then
      select count(*) into v_cnt
        from players p
       where p.name = r.name
         and took_part(v_m.lineup_before, r.side, p.id);
      if v_cnt = 1 then
        select p.id into v_who
          from players p
         where p.name = r.name
           and took_part(v_m.lineup_before, r.side, p.id);
      else
        v_why := case when v_cnt = 0 then 'name-not-on-the-sheet'
                      else 'name-shared-by-' || v_cnt::text || '-men-on-the-sheet'
                 end;
      end if;

    else
      update players p
         set goals   = p.goals   + case when r.stat = 'goals'   then r.n else 0 end,
             assists = p.assists + case when r.stat = 'assists' then r.n else 0 end
       where p.club_id = v_club and p.name = r.name;
      if not found then
        v_why := 'no-sheet-and-no-such-name-at-the-club';
      end if;
    end if;

    if v_who is not null then
      update players p
         set goals   = p.goals   + case when r.stat = 'goals'   then r.n else 0 end,
             assists = p.assists + case when r.stat = 'assists' then r.n else 0 end
       where p.id = v_who;
    end if;

    if v_why is not null then
      v_lost := v_lost || jsonb_build_object(
        'stat', r.stat, 'side', r.side, 'name', r.name,
        'playerId', r.pid, 'events', r.n, 'why', v_why);
    end if;
  end loop;

  update players p set clean_sheets = p.clean_sheets + 1
   where p.position = 'GK'
     and ((coalesce(v_m.away_score, 0) = 0
           and coalesce(v_m.forfeit, '') not in ('home', 'both')
           and case when v_sh_home
                    then started_the_match(v_m.lineup_before, 'home', p.id)
                    else p.club_id = v_m.home_club_id
                         and p.squad_role = 'Starting XI'
               end)
       or (coalesce(v_m.home_score, 0) = 0
           and coalesce(v_m.forfeit, '') not in ('away', 'both')
           and case when v_sh_away
                    then started_the_match(v_m.lineup_before, 'away', p.id)
                    else p.club_id = v_m.away_club_id
                         and p.squad_role = 'Starting XI'
               end));

  return jsonb_build_object('ok', true, 'tired', v_tired, 'rested', v_rested,
                            'hurt', v_hurt, 'recovering', v_healed,
                            'unattributed', v_lost);
end;
$function$
;

revoke all on function apply_match_fatigue(uuid) from public, anon, authenticated;
grant execute on function apply_match_fatigue(uuid) to service_role;

-- ----------------------------------------------------------------
-- finish_matches()
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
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
    returning league_id, home_club_id, away_club_id,
              home_score, away_score, forfeit, awarded_home, awarded_away
  ),
  sides as (
    select league_id, home_club_id as club_id,
           coalesce(awarded_home, home_score) as gf,
           coalesce(awarded_away, away_score) as ga,
           forfeit
      from done
    union all
    select league_id, away_club_id,
           coalesce(awarded_away, away_score),
           coalesce(awarded_home, home_score),
           forfeit
      from done
  ),
  totals as (
    select league_id, club_id,
           (count(*))::int as p,
           (count(*) filter (where forfeit is distinct from 'both' and gf > ga))::int as w,
           (count(*) filter (where forfeit is distinct from 'both' and gf = ga))::int as d,
           (count(*) filter (where forfeit is distinct from 'both' and gf < ga))::int as l,
           (count(*) filter (where forfeit = 'both'))::int as ff,
           (coalesce(sum(gf) filter (where forfeit is distinct from 'both'), 0))::int as gf_total,
           (coalesce(sum(ga) filter (where forfeit is distinct from 'both'), 0))::int as ga_total,
           (count(*) filter (where forfeit is null and gf > ga))::int as cw,
           (count(*) filter (where forfeit is null and gf = ga))::int as cd
      from sides
     group by league_id, club_id
  ),
  applied as (
    update league_clubs lc
       set played        = coalesce(lc.played, 0) + t.p,
           won           = coalesce(lc.won, 0) + t.w,
           drawn         = coalesce(lc.drawn, 0) + t.d,
           lost          = coalesce(lc.lost, 0) + t.l,
           forfeited     = coalesce(lc.forfeited, 0) + t.ff,
           goals_for     = coalesce(lc.goals_for, 0) + t.gf_total,
           goals_against = coalesce(lc.goals_against, 0) + t.ga_total,
           points        = coalesce(lc.points, 0) + 3 * t.w + t.d
      from totals t
     where lc.league_id = t.league_id
       and lc.club_id = t.club_id
    returning 1
  ),
  coins as (
    update managers mg
       set coins = coalesce(mg.coins, 0) + round((3000 * t.cw + 1000 * t.cd) * case lg.tier when 'Silver' then 2.5 when 'Gold' then 5.5 when 'Platinum' then 11.25 when 'Elite' then 22.5 else 1 end)::int
      from totals t
      join clubs c on c.id = t.club_id join leagues lg on lg.id = t.league_id
     where c.claimed_by = mg.id
    returning 1
  )
  select count(*) into v_n from done;

  return v_n;
end;
$function$
;

revoke all on function finish_matches() from public, anon, authenticated;
grant execute on function finish_matches() to service_role;

-- ----------------------------------------------------------------
-- restore_lineups(uuid)
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.restore_lineups(p_match uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_m     matches%rowtype;
  v_n     integer := 0;
  v_side  text;
  v_club  uuid;
  v_xi    uuid[];
  v_bn    uuid[];
  v_count integer;
  v_bad   boolean;
begin
  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.lineup_before is null then return 0; end if;

  foreach v_side in array array['home', 'away'] loop
    v_club := case when v_side = 'home' then v_m.home_club_id else v_m.away_club_id end;
    if v_m.lineup_before -> v_side is null then continue; end if;

    v_bad := false;
    begin
      select coalesce(array_agg(x::uuid), '{}') into v_xi
        from jsonb_array_elements_text(coalesce(v_m.lineup_before -> v_side -> 'xi', '[]'::jsonb)) as x;
      select coalesce(array_agg(x::uuid), '{}') into v_bn
        from jsonb_array_elements_text(coalesce(v_m.lineup_before -> v_side -> 'bench', '[]'::jsonb)) as x;
    exception when others then
      v_bad := true;
    end;
    if v_bad then continue; end if;

    if coalesce(array_length(v_xi, 1), 0) <> 11
       or (select count(distinct x) from unnest(v_xi) as x) <> 11 then
      continue;
    end if;

    select count(*) into v_count from players where club_id = v_club and id = any(v_xi);
    if v_count <> 11 then continue; end if;

    if (select count(distinct x) from unnest(v_bn) as x) <> coalesce(array_length(v_bn, 1), 0)
       or exists (select 1 from unnest(v_bn) as b where b = any(v_xi)) then
      continue;
    end if;

    select count(*) into v_count from players where club_id = v_club and id = any(v_bn);
    if v_count <> coalesce(array_length(v_bn, 1), 0) then continue; end if;

    update players
       set squad_role = case
                          when id = any(v_xi) then 'Starting XI'
                          when id = any(v_bn) then 'Bench'
                          else 'Reserve'
                        end
     where club_id = v_club;
    v_n := v_n + 1;
  end loop;

  update matches
     set paused_until = null, pause_minute = null, ready = '{}'::jsonb
   where id = p_match;

  return v_n;
end;
$function$
;

revoke all on function restore_lineups(uuid) from public, anon, authenticated;
grant execute on function restore_lineups(uuid) to service_role;
