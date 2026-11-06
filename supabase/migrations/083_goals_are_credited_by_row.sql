-- 083_goals_are_credited_by_row.sql
--
-- Tactix FM: a goal belongs to the man who scored it, not to whoever shares
-- his name afterwards.
--
-- WHAT WENT WRONG (6 November 2026, FMT, chat 59).
--
-- FMT's squad was replaced while one of its fixtures was being played. At
-- full time the statistics pass credited the match's goals like this:
--
--     where p.club_id = x.club_id and p.name = x.name
--
-- The eleven who actually played had been deleted four minutes into the
-- match. One of the two scorers was called S. Adjei; so was one of the
-- replacement players, generated from the same small pool of surnames. He
-- was credited with a goal he could not have scored -- he did not exist when
-- it went in -- and a replacement B. Afolabi took the assist. The other
-- scorer, O. Dembele, had no namesake, so his goal simply vanished.
--
-- Production shows it plainly: S. Adjei carries goals = 1 with apps = 0. A
-- goal with no appearance is impossible for anyone who was on the pitch.
--
-- WHAT CHANGES. The engine now writes the scorer's row alongside his name
-- (lib/engine/types.ts, lib/engine/match-engine.ts), and this function
-- prefers it:
--
--     playerId present  ->  match on the row
--     playerId absent   ->  match on the name, exactly as before
--
-- The fallback is not a nicety. Every event recorded before today has no
-- playerId, and match_archive is full of them; a function that insisted on
-- the id would quietly stop counting the past. So the rule is per event, not
-- per match: a match played across the deploy can have both kinds in it and
-- each is counted the way it was written.
--
-- The club is still checked in both paths, so a goal continues to count for
-- the club it was scored for, and a row belonging to another club can never
-- be credited by a stray id.
--
-- An own goal has never been counted and still is not.
--
-- WHAT THIS DOES NOT DO. It does not correct the two statistics already
-- wrong at FMT. Those are one goal and one assist on two named players, and
-- changing live rows to tidy history is a separate decision with a separate
-- approval.
--
-- Everything else in apply_match_fatigue -- freshness, appearances,
-- injuries, recovery, clean sheets -- is byte for byte as 034 left it. Only
-- the two statements that credit goals and assists are different.
--
-- Run in the Supabase SQL Editor. `create or replace` keeps the existing
-- permissions.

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
