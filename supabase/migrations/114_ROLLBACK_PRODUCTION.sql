-- 114_ROLLBACK_PRODUCTION.sql
--
-- GENERATED from a 114_CAPTURE_PRODUCTION.sql export by
-- sim/114-from-capture.ts on 2026-11-26T10:43:03.807Z. Do not hand-edit: regenerate it.
--
-- Source export: Supabase Snippet Untitled query (45).csv
--   apply_rollover: postgres, captured 2026-11-26 10:41:45.701029+00, md5(LF) 6fdba0593997f8ff46607c8bd52a2cbc
--   season_results_match_frozen_plan: postgres, captured 2026-11-26 10:41:45.701029+00, md5(LF) 922182b5bdedc1c529072d8851623a6b
--
-- WHAT THIS IS. The two function bodies that were running BEFORE 114, put
-- back verbatim, with their owner and their grants re-asserted after each
-- one. It restores what was captured and nothing else.
--
-- THIS IS THE SECOND ROLLBACK, NOT THE FIRST. Prefer 114_ROLLBACK.sql, which
-- reverse-splices: it removes exactly the text 114 added and carries
-- everything else in those two hundred lines through untouched, whatever has
-- been done to them by hand since. Use this file when the installed body is
-- no longer the one 114 spliced -- when the reverse splice reports that it
-- cannot find its anchor exactly once -- or when a verbatim restoration of
-- the captured text is wanted for its own sake.
--
-- `create or replace` keeps a function's grants, so the grants below are
-- belt and braces rather than repair. They are here because a rollback that
-- cannot say what the permissions were is not a rollback.
--
-- LINE ENDINGS. The bodies below are LF. If the capture reported carriage
-- returns, the restored body will differ from the captured one in line
-- endings only -- md5 over LF-normalised text is identical, which is the
-- comparison 111 established and 105 proved to be the whole story.
--
-- THE COLUMN IS NOT DROPPED HERE. season_results.played_under_manager holds
-- measurements that cannot be taken again: the fixtures they were counted
-- from are deleted at every rollover. An un-spliced apply_rollover never
-- writes it and the pre-114 application never reads it, so a column left
-- behind is inert. The drop is at the foot of this file, commented.
--
-- ORDER, AND IT IS NOT OPTIONAL:
--   1. deploy the PRE-114 application  (the new one selects the column by
--      name and puts the share in the plan -- drop the column under it and
--      every rollover fails)
--   2. run this file
--   3. only then, and only if the column itself is being withdrawn, the drop


-- ===========================================================================
-- apply_rollover
-- captured md5(LF) 6fdba0593997f8ff46607c8bd52a2cbc   SECURITY INVOKER   search_path=public
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.apply_rollover(p_plan jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_old            uuid := (p_plan->>'old_season_id')::uuid;
  v_new            uuid := (p_plan->'new_season'->>'id')::uuid;
  v_old_number     integer;
  v_old_leagues    uuid[];
  v_old_humans     uuid[];
  v_old_ai         uuid[];
  v_delete_clubs   uuid[];
  v_n              integer;
  v_results        integer;
  v_deleted_clubs  integer;
  v_new_clubs      integer;
  v_fixtures       integer;
begin
  if v_old is null or v_new is null or v_old = v_new then
    raise exception 'BAD_PLAN: season ids';
  end if;

  -- 1. Claim this season's rollover. Only one can ever succeed.
  update seasons set is_active = false
   where id = v_old and is_active = true;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'ALREADY_ROLLED';
  end if;

  if exists (select 1 from matches where season_id = v_old and status <> 'completed') then
    raise exception 'SEASON_NOT_FINISHED';
  end if;

  select season_number into v_old_number from seasons where id = v_old;

  select coalesce(array_agg(id), '{}') into v_old_leagues
    from leagues where season_id = v_old;

  select coalesce(array_agg(lc.club_id) filter (where c.claimed_by is not null), '{}'),
         coalesce(array_agg(lc.club_id) filter (where c.claimed_by is null), '{}')
    into v_old_humans, v_old_ai
    from league_clubs lc
    join clubs c on c.id = lc.club_id
   where lc.league_id = any(v_old_leagues);

  select coalesce(array_agg(x::uuid), '{}') into v_delete_clubs
    from jsonb_array_elements_text(coalesce(p_plan->'delete_club_ids', '[]'::jsonb)) as x;

  -- Never delete a human club.
  if exists (select 1 from clubs where id = any(v_delete_clubs) and claimed_by is not null) then
    raise exception 'WOULD_DELETE_HUMAN_CLUB';
  end if;

  -- 2. The new season: reuse it if it already exists, otherwise create it.
  if exists (select 1 from seasons where id = v_new) then
    update seasons set is_active = true where id = v_new;
  else
    insert into seasons (id, season_number, start_date, end_date,
      transfer_window_1_open, transfer_window_1_close,
      transfer_window_2_open, transfer_window_2_close, is_active)
    select v_new,
           (s->>'season_number')::integer,
           (s->>'start_date')::timestamptz,
           (s->>'end_date')::timestamptz,
           (s->>'transfer_window_1_open')::timestamptz,
           (s->>'transfer_window_1_close')::timestamptz,
           (s->>'transfer_window_2_open')::timestamptz,
           (s->>'transfer_window_2_close')::timestamptz,
           true
      from (select p_plan->'new_season' as s) q;
  end if;

  -- 3. One-line record per human club.
  insert into season_results (season_id, season_number, club_id, manager_id,
    club_name, league_name, tier, position, played, won, drawn, lost,
    goals_for, goals_against, points, outcome, eligible)
  select v_old, v_old_number, r.club_id, r.manager_id, r.club_name, r.league_name,
         r.tier, r.position, r.played, r.won, r.drawn, r.lost,
         r.goals_for, r.goals_against, r.points, r.outcome, r.eligible
    from jsonb_to_recordset(coalesce(p_plan->'results', '[]'::jsonb)) as r(
      club_id uuid, manager_id uuid, club_name text, league_name text, tier text,
      position integer, played integer, won integer, drawn integer, lost integer,
      goals_for integer, goals_against integer, points integer,
      outcome text, eligible boolean);
  get diagnostics v_results = row_count;

  -- 4. Clear the old season: its matches and its table rows.
  delete from matches where season_id = v_old;
  delete from league_clubs where league_id = any(v_old_leagues);

  -- 5. Drop the AI clubs no longer needed (players first).
  delete from players where club_id = any(v_delete_clubs);
  delete from clubs where id = any(v_delete_clubs);
  get diagnostics v_deleted_clubs = row_count;

  -- 6. Leagues with no humans left.
  delete from leagues
   where id in (select x::uuid
                  from jsonb_array_elements_text(coalesce(p_plan->'delete_league_ids', '[]'::jsonb)) as x);

  -- 7. Surviving leagues move to the new season; new leagues are created in it.
  update leagues set season_id = v_new
   where id in (select x::uuid
                  from jsonb_array_elements_text(coalesce(p_plan->'keep_league_ids', '[]'::jsonb)) as x);

  insert into leagues (id, name, tier, season_id)
  select l.id, l.name, l.tier, v_new
    from jsonb_to_recordset(coalesce(p_plan->'new_leagues', '[]'::jsonb)) as l(
      id uuid, name text, tier text);

  if exists (select 1 from leagues where season_id = v_old) then
    raise exception 'LEAGUE_LEFT_BEHIND';
  end if;

  -- 8. New AI clubs and their squads.
  insert into clubs (id, name, league_tier, badge_color, home_kit_color, away_kit_color,
                     selected_formation, selected_tactic)
  select c.id, c.name, c.league_tier, c.badge_color, c.home_kit_color, c.away_kit_color, coalesce(c.selected_formation, '4-4-2'), coalesce(c.selected_tactic, 'balanced')
    from jsonb_to_recordset(coalesce(p_plan->'new_clubs', '[]'::jsonb)) as c(
      id uuid, name text, league_tier text, badge_color text,
      home_kit_color text, away_kit_color text, selected_formation text, selected_tactic text);
  get diagnostics v_new_clubs = row_count;

  insert into players (
    club_id, name, age, position, overall_rating, potential_rating, profile,
    pace, shooting, passing, dribbling, defending, physical,
    finishing, crossing, tackling, composure, decisions, leadership,
    work_rate, positioning, agility, stamina, strength, jumping, handling, reflexes, kicking,
    is_youth_player, squad_role
  )
  select
    x.club_id, x.name, x.age, x.position, x.overall_rating, x.potential_rating, x.profile,
    coalesce(x.pace, 50), coalesce(x.shooting, 50), coalesce(x.passing, 50),
    coalesce(x.dribbling, 50), coalesce(x.defending, 50), coalesce(x.physical, 50),
    coalesce(x.finishing, 50), coalesce(x.crossing, 50), coalesce(x.tackling, 50),
    coalesce(x.composure, 50), coalesce(x.decisions, 50), coalesce(x.leadership, 50),
    coalesce(x.work_rate, 50), coalesce(x.positioning, 50), coalesce(x.agility, 50),
    coalesce(x.stamina, 50), coalesce(x.strength, 50), coalesce(x.jumping, 50), coalesce(x.handling, 50), coalesce(x.reflexes, 50), coalesce(x.kicking, 50),
    coalesce(x.is_youth_player, false), coalesce(x.squad_role, 'Reserve')
  from jsonb_to_recordset(coalesce(p_plan->'new_players', '[]'::jsonb)) as x(
    club_id uuid, name text, age integer, position text,
    overall_rating integer, potential_rating integer, profile text,
    pace integer, shooting integer, passing integer, dribbling integer,
    defending integer, physical integer, finishing integer, crossing integer,
    tackling integer, composure integer, decisions integer, leadership integer,
    work_rate integer, positioning integer, agility integer, stamina integer,
    strength integer, jumping integer, handling integer, reflexes integer, kicking integer,
    is_youth_player boolean, squad_role text
  );

  -- 9. Promoted and relegated clubs change tier.
  update clubs c set league_tier = t.league_tier
    from jsonb_to_recordset(coalesce(p_plan->'tier_changes', '[]'::jsonb)) as t(
      club_id uuid, league_tier text)
   where c.id = t.club_id;

  -- 10. New tables, everyone on zero.
  insert into league_clubs (league_id, club_id, rotation_slot,
    played, won, drawn, lost, goals_for, goals_against, points)
  select m.league_id, m.club_id, m.rotation_slot, 0, 0, 0, 0, 0, 0, 0
    from jsonb_to_recordset(coalesce(p_plan->'memberships', '[]'::jsonb)) as m(
      league_id uuid, club_id uuid, rotation_slot integer);

  -- 11. Fixtures for the new season.
  insert into matches (league_id, season_id, round, home_club_id, away_club_id,
    match_date, status, home_formation, away_formation, home_tactic, away_tactic,
    stats_applied)
  select f.league_id, v_new, f.round, f.home_club_id, f.away_club_id,
         f.match_date, 'scheduled', '4-4-2', '4-4-2', 'balanced', 'balanced', false
    from jsonb_to_recordset(coalesce(p_plan->'fixtures', '[]'::jsonb)) as f(
      league_id uuid, round integer, home_club_id uuid, away_club_id uuid,
      match_date timestamptz);
  get diagnostics v_fixtures = row_count;

  -- 12. Final checks. Any failure undoes everything above.
  if exists (
    select 1 from leagues l
     where l.season_id = v_new
       and (select count(*) from league_clubs lc where lc.league_id = l.id) <> 20
  ) then
    raise exception 'LEAGUE_NOT_20_CLUBS';
  end if;

  if exists (
    select 1 from leagues l
     where l.season_id = v_new
       and (select count(*) from matches m where m.league_id = l.id) <> 380
  ) then
    raise exception 'LEAGUE_NOT_380_FIXTURES';
  end if;

  if exists (select 1 from league_clubs group by club_id having count(*) > 1) then
    raise exception 'CLUB_IN_TWO_LEAGUES';
  end if;

  if exists (
    select 1 from unnest(v_old_humans) as h(id)
     where not exists (select 1 from league_clubs lc where lc.club_id = h.id)
  ) then
    raise exception 'HUMAN_CLUB_DROPPED';
  end if;

  if exists (
    select 1 from unnest(v_old_ai) as a(id)
      join clubs c on c.id = a.id
     where not exists (select 1 from league_clubs lc where lc.club_id = a.id)
  ) then
    raise exception 'AI_CLUB_ORPHANED';
  end if;

  return jsonb_build_object(
    'old_season', v_old_number,
    'results', v_results,
    'deleted_ai_clubs', v_deleted_clubs,
    'new_ai_clubs', v_new_clubs,
    'fixtures', v_fixtures,
    'leagues', (select count(*) from leagues where season_id = v_new)
  );
end;
$function$
;

alter function public.apply_rollover(p_plan jsonb) owner to postgres;
grant execute on function public.apply_rollover(p_plan jsonb) to postgres;
grant execute on function public.apply_rollover(p_plan jsonb) to service_role;


-- ===========================================================================
-- season_results_match_frozen_plan
-- captured md5(LF) 922182b5bdedc1c529072d8851623a6b   SECURITY INVOKER   search_path=public
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.season_results_match_frozen_plan()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_frozen jsonb;
begin
  select plan into v_frozen from rollover_plan where season_id = new.season_id;

  -- no rollover in progress for this season: nothing to disagree with
  if v_frozen is null then
    return new;
  end if;

  if not exists (
    select 1
      from jsonb_to_recordset(coalesce(v_frozen->'results', '[]'::jsonb))
        as r(club_id uuid, position integer, outcome text, eligible boolean)
     where r.club_id  = new.club_id
       and r.position = new.position
       and r.outcome  = new.outcome
       and r.eligible = new.eligible
  ) then
    /**
     * The message names the club and what was being claimed for it,
     * because the one thing that answered 25 October was a column with the
     * error text in it. Whoever reads this needs to know which verdict was
     * refused, not merely that one was.
     */
    raise exception
      'PLAN_DISAGREES_WITH_FROZEN: % claimed position % / % / eligible %, '
      'which is not what the frozen plan for this season decided. A rollover '
      'is in progress: apply the frozen plan instead of rebuilding one.',
      new.club_name, new.position, new.outcome, new.eligible;
  end if;

  return new;
end
$function$
;

alter function public.season_results_match_frozen_plan() owner to postgres;
grant execute on function public.season_results_match_frozen_plan() to postgres;
grant execute on function public.season_results_match_frozen_plan() to service_role;


-- The trigger that calls it. A trigger function restored without its trigger
-- guards nothing. Re-created only if it has gone: dropping and re-creating a
-- live trigger is a change, not a restoration.
do $do$
begin
  if not exists (select 1 from pg_trigger
                  where tgname = 'season_results_match_frozen_plan'
                    and not tgisinternal) then
    execute 'CREATE TRIGGER season_results_match_frozen_plan BEFORE INSERT ON public.season_results FOR EACH ROW EXECUTE FUNCTION season_results_match_frozen_plan()';
    raise notice '114_ROLLBACK_PRODUCTION: the trigger was missing and has been re-created.';
  else
    raise notice '114_ROLLBACK_PRODUCTION: the trigger is in place; left alone.';
  end if;
end $do$;


-- ---------------------------------------------------------------------------
-- WHAT IT PUT BACK. Run this and compare it with the capture, column for
-- column. Every md5 below must equal the md5_lf in the export.
-- ---------------------------------------------------------------------------

select p.proname as name,
       md5(replace(pg_get_functiondef(p.oid), chr(13), '')) as md5_lf_now,
       pg_get_userbyid(p.proowner) as owner,
       coalesce(p.proacl::text, '(null)') as acl,
       case when p.prosecdef then 'SECURITY DEFINER' else 'SECURITY INVOKER' end as security,
       coalesce(array_to_string(p.proconfig, ' | '), '(none)') as config,
       (position('/* 114-1 */' in pg_get_functiondef(p.oid)) > 0
        or position('/* 114-2 */' in pg_get_functiondef(p.oid)) > 0) as still_114
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('apply_rollover', 'season_results_match_frozen_plan')
 order by p.proname;

-- ONLY AFTER THE PRE-114 APPLICATION IS LIVE, and only if the column itself
-- is being withdrawn. This discards measurements that cannot be retaken.
--
-- alter table public.season_results drop column played_under_manager;
