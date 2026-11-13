-- wsqkmdopnqsipteswngx as it was at 2026-11-13T22:20:00.212483+00:00
--
-- CAPTURED, NOT RECONSTRUCTED. Every definition below was read out of
-- pg_proc on that project, with the grants that were on it. Running
-- this file puts those functions back exactly as they were found.
--
-- It does NOT undo columns, tables or data: see the rollback section
-- of each migration for those.

-- ----------------------------------------------------------------
-- apply_ageing(jsonb)
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.apply_ageing(p_plan jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_season  uuid := (p_plan->>'season_id')::uuid;
  v_new     uuid := nullif(p_plan->>'new_season_id', '')::uuid;
  v_aged    integer := 0;
  v_retired integer := 0;
  v_youth   integer := 0;
  v_roles   integer := 0;
  v_paid    integer := 0;
begin
  update seasons set aged_at = now() where id = v_season and aged_at is null;
  if not found then raise exception 'ALREADY_AGED'; end if;

  update players p set
         age = u.age,
         overall_rating = u.overall_rating,
         retiring = u.retiring,
         apps = 0, goals = 0, assists = 0, clean_sheets = 0,
         pace = coalesce(u.pace, p.pace),
         shooting = coalesce(u.shooting, p.shooting),
         passing = coalesce(u.passing, p.passing),
         defending = coalesce(u.defending, p.defending),
         dribbling = coalesce(u.dribbling, p.dribbling),
         physical = coalesce(u.physical, p.physical),
         finishing = coalesce(u.finishing, p.finishing),
         crossing = coalesce(u.crossing, p.crossing),
         tackling = coalesce(u.tackling, p.tackling),
         composure = coalesce(u.composure, p.composure),
         decisions = coalesce(u.decisions, p.decisions),
         leadership = coalesce(u.leadership, p.leadership),
         work_rate = coalesce(u.work_rate, p.work_rate),
         positioning = coalesce(u.positioning, p.positioning),
         agility = coalesce(u.agility, p.agility),
         stamina = coalesce(u.stamina, p.stamina),
         strength = coalesce(u.strength, p.strength),
         jumping = coalesce(u.jumping, p.jumping),
         handling = coalesce(u.handling, p.handling),
         reflexes = coalesce(u.reflexes, p.reflexes),
         kicking = coalesce(u.kicking, p.kicking)
    from jsonb_to_recordset(coalesce(p_plan->'updates', '[]'::jsonb)) as u(
         id uuid, age integer, overall_rating integer, retiring boolean, pace integer, shooting integer, passing integer, defending integer, dribbling integer, physical integer, finishing integer, crossing integer, tackling integer, composure integer, decisions integer, leadership integer, work_rate integer, positioning integer, agility integer, stamina integer, strength integer, jumping integer, handling integer, reflexes integer, kicking integer)
   where p.id = u.id;
  get diagnostics v_aged = row_count;

  insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at)
  select r.id, r.club_id, null, 0, 'retired', 'completed', v_new, now()
    from jsonb_to_recordset(coalesce(p_plan->'retire', '[]'::jsonb)) as r(id uuid, club_id uuid)
   where r.club_id is not null;

  update players p set
         club_id = null, market_tier = null, squad_role = 'Retired', retired_at = now(),
         retiring = false, plays = null, push = 0
    from jsonb_to_recordset(coalesce(p_plan->'retire', '[]'::jsonb)) as r(id uuid, club_id uuid)
   where p.id = r.id;
  get diagnostics v_retired = row_count;

  insert into players (id, club_id, name, age, position, overall_rating, potential_rating, profile,
                       is_youth_player, squad_role, freshness, injured_for, apps, push, retiring,
                       pace, shooting, passing, defending, dribbling, physical, finishing, crossing, tackling, composure, decisions, leadership, work_rate, positioning, agility, stamina, strength, jumping, handling, reflexes, kicking)
  select y.id, y.club_id, y.name, y.age, y.position, y.overall_rating, y.potential_rating, y.profile,
         y.is_youth_player, y.squad_role, y.freshness, y.injured_for, y.apps, y.push, y.retiring,
         y.pace, y.shooting, y.passing, y.defending, y.dribbling, y.physical, y.finishing, y.crossing, y.tackling, y.composure, y.decisions, y.leadership, y.work_rate, y.positioning, y.agility, y.stamina, y.strength, y.jumping, y.handling, y.reflexes, y.kicking
    from jsonb_to_recordset(coalesce(p_plan->'youth', '[]'::jsonb)) as y(
         id uuid, club_id uuid, name text, age integer, position text, overall_rating integer,
         potential_rating integer, profile text, is_youth_player boolean, squad_role text,
         freshness integer, injured_for integer, apps integer, push integer, retiring boolean,
         pace integer, shooting integer, passing integer, defending integer, dribbling integer, physical integer, finishing integer, crossing integer, tackling integer, composure integer, decisions integer, leadership integer, work_rate integer, positioning integer, agility integer, stamina integer, strength integer, jumping integer, handling integer, reflexes integer, kicking integer);
  get diagnostics v_youth = row_count;

  update players p set squad_role = r.squad_role
    from jsonb_to_recordset(coalesce(p_plan->'roles', '[]'::jsonb)) as r(id uuid, squad_role text)
   where p.id = r.id;
  get diagnostics v_roles = row_count;

  update managers m set coins = m.coins + x.amount
    from (select manager_id, sum(amount)::integer as amount
            from jsonb_to_recordset(coalesce(p_plan->'prizes', '[]'::jsonb)) as z(manager_id uuid, amount integer)
           group by manager_id) x
   where m.id = x.manager_id;
  get diagnostics v_paid = row_count;

  update players set freshness = 100, injured_for = 0
   where (club_id is not null or market_tier is not null)
     and (freshness is distinct from 100 or coalesce(injured_for, 0) <> 0);

  return jsonb_build_object('aged', v_aged, 'retired', v_retired, 'youth', v_youth,
                            'roles', v_roles, 'paid', v_paid);
end;
$function$
;

revoke all on function apply_ageing(jsonb) from public, anon, authenticated;
grant execute on function apply_ageing(jsonb) to service_role;

-- ----------------------------------------------------------------
-- apply_rollover(jsonb)
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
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

revoke all on function apply_rollover(jsonb) from public, anon, authenticated;
grant execute on function apply_rollover(jsonb) to service_role;

-- ----------------------------------------------------------------
-- replace_squad(uuid,jsonb)
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.replace_squad(p_club_id uuid, p_players jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_claimed  integer;
  v_inserted integer;
  v_live     integer;
  v_match    uuid;
begin
  -- Refuse anything but a full 25-man squad, before touching a single row.
  if jsonb_typeof(p_players) is distinct from 'array'
     or jsonb_array_length(p_players) <> 25 then
    raise exception 'BAD_SQUAD: expected 25 players';
  end if;

  -- Take the lock described above, in ascending id order.
  for v_match in
    select id
      from matches
     where (home_club_id = p_club_id or away_club_id = p_club_id)
       and status in ('scheduled', 'live', 'in_progress')
     order by id
  loop
    perform 1 from matches where id = v_match for update;
  end loop;

  -- NOT WHILE THEY ARE PLAYING (chat 59). 'live' is the status the engine
  -- uses; 'in_progress' is the older one the first-pass simulator sets, and
  -- both mean men on a pitch. Read AFTER the lock, so a claim that was in
  -- flight has committed by now and this statement's snapshot sees it.
  select count(*) into v_live
    from matches
   where status in ('live', 'in_progress')
     and (home_club_id = p_club_id or away_club_id = p_club_id);
  if v_live > 0 then
    raise exception 'MATCH_IN_PLAY';
  end if;

  -- Claim the one-time slot. If it is already taken, stop.
  update clubs
     set squad_selected_at = now()
   where id = p_club_id
     and squad_selected_at is null;
  get diagnostics v_claimed = row_count;

  if v_claimed = 0 then
    raise exception 'ALREADY_SELECTED';
  end if;

  -- All inside one unit: if anything below fails, the claim above
  -- and the delete are undone too.
  delete from players where club_id = p_club_id;

  insert into players (
    club_id, name, age, position, overall_rating, potential_rating,
    pace, shooting, passing, dribbling, defending, physical,
    finishing, crossing, tackling, composure, decisions, leadership,
    work_rate, positioning, agility, stamina, strength, jumping,
    is_youth_player, squad_role
  )
  select
    p_club_id, x.name, x.age, x.position, x.overall_rating, x.potential_rating,
    coalesce(x.pace, 50), coalesce(x.shooting, 50), coalesce(x.passing, 50),
    coalesce(x.dribbling, 50), coalesce(x.defending, 50), coalesce(x.physical, 50),
    coalesce(x.finishing, 50), coalesce(x.crossing, 50), coalesce(x.tackling, 50),
    coalesce(x.composure, 50), coalesce(x.decisions, 50), coalesce(x.leadership, 50),
    coalesce(x.work_rate, 50), coalesce(x.positioning, 50), coalesce(x.agility, 50),
    coalesce(x.stamina, 50), coalesce(x.strength, 50), coalesce(x.jumping, 50),
    coalesce(x.is_youth_player, false), coalesce(x.squad_role, 'Reserve')
  from jsonb_to_recordset(p_players) as x(
    name text, age integer, position text,
    overall_rating integer, potential_rating integer,
    pace integer, shooting integer, passing integer, dribbling integer,
    defending integer, physical integer, finishing integer, crossing integer,
    tackling integer, composure integer, decisions integer, leadership integer,
    work_rate integer, positioning integer, agility integer, stamina integer,
    strength integer, jumping integer,
    is_youth_player boolean, squad_role text
  );
  get diagnostics v_inserted = row_count;

  return v_inserted;
end;
$function$
;

revoke all on function replace_squad(uuid,jsonb) from public, anon, authenticated;
grant execute on function replace_squad(uuid,jsonb) to service_role;

-- ----------------------------------------------------------------
-- set_training_focus(uuid,uuid,boolean)
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.set_training_focus(p_manager uuid, p_player uuid, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_club  clubs%rowtype;
  v_used  integer;
  v_level integer;
begin
  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  perform 1 from players where id = p_player and club_id = v_club.id;
  if not found then raise exception 'NOT_YOURS'; end if;

  v_level := coalesce(v_club.training_facilities_level, 1);
  if p_on then
    select count(*) into v_used from players
     where club_id = v_club.id and training_focus and id <> p_player;
    if v_used >= v_level then raise exception 'FOCUS_FULL'; end if;
  end if;

  update players set training_focus = p_on where id = p_player;

  select count(*) into v_used from players where club_id = v_club.id and training_focus;
  return jsonb_build_object('ok', true, 'focus', p_on, 'used', v_used, 'slots', v_level);
end;
$function$
;

revoke all on function set_training_focus(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function set_training_focus(uuid,uuid,boolean) to service_role;
