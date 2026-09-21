-- 034_player_stats.sql
--
-- GOALS, ASSISTS AND CLEAN SHEETS (chat 41, from Dare: "leader board for
-- players, top goal scorer, assist, clean sheet").
--
-- Counted for every player after every match by apply_match_fatigue(), which
-- already runs exactly once per match: goals (open play and penalties, never
-- own goals) and assists from the match's own commentary, a clean sheet for
-- the keeper in the XI when his side conceded nothing. Reset each season by
-- apply_ageing(). Tested on a real Postgres before it was run.

alter table players add column if not exists goals integer not null default 0;
alter table players add column if not exists assists integer not null default 0;
alter table players add column if not exists clean_sheets integer not null default 0;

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

  -- goals, assists and clean sheets, from the match itself (chat 41)
  update players p set goals = p.goals + x.n
    from (
      select case when e->>'team' = 'home' then v_m.home_club_id else v_m.away_club_id end as club_id,
             e->>'player' as name, count(*)::int as n
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e->>'type' in ('goal', 'penalty_goal')
       group by 1, 2
    ) x
   where p.club_id = x.club_id and p.name = x.name;

  update players p set assists = p.assists + x.n
    from (
      select case when e->>'team' = 'home' then v_m.home_club_id else v_m.away_club_id end as club_id,
             e->>'assist' as name, count(*)::int as n
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e->>'type' = 'goal' and coalesce(e->>'assist', '') <> ''
       group by 1, 2
    ) x
   where p.club_id = x.club_id and p.name = x.name;

  update players p set clean_sheets = p.clean_sheets + 1
   where p.position = 'GK' and p.squad_role = 'Starting XI'
     and ((p.club_id = v_m.home_club_id and coalesce(v_m.away_score, 0) = 0)
       or (p.club_id = v_m.away_club_id and coalesce(v_m.home_score, 0) = 0));

  return jsonb_build_object('ok', true, 'tired', v_tired, 'rested', v_rested,
                            'hurt', v_hurt, 'recovering', v_healed);
end;
$function$;

do $$
declare v text;
begin
  select pg_get_functiondef('public.apply_ageing'::regproc) into v;
  if position('goals = 0' in v) > 0 then return; end if;
  if (length(v) - length(replace(v, 'apps = 0,', ''))) / length('apps = 0,') <> 1 then
    raise exception 'expected apps = 0 once in apply_ageing';
  end if;
  v := replace(v, 'apps = 0,', 'apps = 0, goals = 0, assists = 0, clean_sheets = 0,');
  execute v;
end $$;
