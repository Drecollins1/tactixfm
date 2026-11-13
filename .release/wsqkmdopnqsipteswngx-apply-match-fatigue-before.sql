-- wsqkmdopnqsipteswngx as it was at 2026-11-13T07:06:56.029168+00:00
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
     and ((p.club_id = v_m.home_club_id and coalesce(v_m.away_score, 0) = 0
           and coalesce(v_m.forfeit, '') not in ('home', 'both'))
       or (p.club_id = v_m.away_club_id and coalesce(v_m.home_score, 0) = 0
           and coalesce(v_m.forfeit, '') not in ('away', 'both')));

  return jsonb_build_object('ok', true, 'tired', v_tired, 'rested', v_rested,
                            'hurt', v_hurt, 'recovering', v_healed);
end;
$function$
;

revoke all on function apply_match_fatigue(uuid) from public, anon, authenticated;
grant execute on function apply_match_fatigue(uuid) to service_role;

-- ----------------------------------------------------------------
-- took_part(jsonb,text,uuid)
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.took_part(p_lineup jsonb, p_side text, p_player uuid)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case when p_lineup is null or p_lineup -> p_side is null then false
              else exists (
                select 1
                  from jsonb_array_elements_text(
                         coalesce(p_lineup -> p_side -> 'xi', '[]'::jsonb)
                         || coalesce(p_lineup -> p_side -> 'bench', '[]'::jsonb)) t
                 where t = p_player::text)
         end;
$function$
;

revoke all on function took_part(jsonb,text,uuid) from public, anon, authenticated;
grant execute on function took_part(jsonb,text,uuid) to service_role;
