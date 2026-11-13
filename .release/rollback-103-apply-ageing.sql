-- wsqkmdopnqsipteswngx as it was at 2026-11-13T22:20:00.212483+00:00
--
-- CAPTURED, NOT RECONSTRUCTED. Every definition below was read out of
-- pg_proc on that project, with the grants that were on it. Running
-- this file puts those functions back exactly as they were found.
--
-- It does NOT undo columns, tables or data: see the rollback section
-- of each migration for those.

-- ONE FUNCTION ONLY, cut from wsqkmdopnqsipteswngx-academy-before.sql.
--
-- 103 changes apply_ageing and set_training_focus and NOTHING ELSE. The
-- combined capture also holds apply_rollover and replace_squad, which this
-- release does not touch: running the combined file would restore them too,
-- which is how a rollback turns into its own incident. Run this file.
--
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
