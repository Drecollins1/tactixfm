-- sim/apply-ageing-captured-28888dfd.sql
--
-- PRODUCTION'S OWN apply_ageing, as captured on 23 November 2026, so that
-- 113's spliced version can be COMPARED against it rather than reasoned
-- about. Installed over the spliced one inside a savepoint by sim/wages.ts
-- section R10 and rolled back immediately afterwards.
--
-- The body is prosrc verbatim from 113_CAPTURE_PRODUCTION.csv, whose
-- md5 over LF-normalised text is 28888dfdb9efebdccd7e17e5b0eebb5a. Only the
-- CREATE wrapper around it is written here, and it repeats the signature,
-- volatility and search_path the capture recorded.
--
-- This file is EVIDENCE, not something to run against production.

create or replace function public.apply_ageing(p_plan jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
-- The dollar-quote opens with NO newline after it and the body keeps its own
-- trailing one, because prosrc is the text BETWEEN the delimiters: an extra
-- newline at either end is a different function body and a different md5.
as $captured$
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
         apps = 0,
         senior_apps_total = coalesce(p.senior_apps_total, 0)
           + case when p.club_id is not null then coalesce(p.apps, 0) else 0 end,
         no_fee = case
           when coalesce(p.from_academy, false)
            and coalesce(p.no_fee, false)
            and p.club_id is not null
            and p.academy_promoted_season_id is distinct from v_season
            and (coalesce(p.senior_apps_total, 0) + coalesce(p.apps, 0)) > 0
           then false
           else p.no_fee
         end, goals = 0, assists = 0, clean_sheets = 0,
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

  -- 103 THE ACADEMY ------------------------------------------------------
  -- Out first: a boy who has aged past the academy leaves, which frees his
  -- place for the intake arriving in the same breath.
  delete from players p
   using jsonb_array_elements_text(coalesce(p_plan->'academy_out', '[]'::jsonb)) as x
   where p.id = x::uuid
     and p.academy_club_id is not null;

  insert into players (id, academy_club_id, name, age, position, overall_rating,
                       potential_rating, profile, is_youth_player, squad_role,
                       freshness, injured_for, apps, push, retiring,
                       pace, shooting, passing, defending, dribbling, physical,
                       finishing, crossing, tackling, composure, decisions,
                       leadership, work_rate, positioning, agility, stamina,
                       strength, jumping, handling, reflexes, kicking)
  select a.id, a.academy_club_id, a.name, a.age, a.position, a.overall_rating,
         a.potential_rating, a.profile, a.is_youth_player, a.squad_role,
         a.freshness, a.injured_for, a.apps, a.push, a.retiring,
         a.pace, a.shooting, a.passing, a.defending, a.dribbling, a.physical,
         a.finishing, a.crossing, a.tackling, a.composure, a.decisions,
         a.leadership, a.work_rate, a.positioning, a.agility, a.stamina,
         a.strength, a.jumping, a.handling, a.reflexes, a.kicking
    from jsonb_to_recordset(coalesce(p_plan->'academy', '[]'::jsonb)) as a(
         id uuid, academy_club_id uuid, name text, age integer, position text,
         overall_rating integer, potential_rating integer, profile text,
         is_youth_player boolean, squad_role text, freshness integer,
         injured_for integer, apps integer, push integer, retiring boolean,
         pace integer, shooting integer, passing integer, defending integer,
         dribbling integer, physical integer, finishing integer, crossing integer,
         tackling integer, composure integer, decisions integer, leadership integer,
         work_rate integer, positioning integer, agility integer, stamina integer,
         strength integer, jumping integer, handling integer, reflexes integer,
         kicking integer);

  insert into notifications (club_id, kind, title, body, href, subject_id)
  select t.club_id, t.kind, t.title, t.body, t.href, t.subject_id
    from jsonb_to_recordset(coalesce(p_plan->'notices', '[]'::jsonb)) as t(
         club_id uuid, kind text, title text, body text, href text, subject_id uuid);
  -- end 103 --------------------------------------------------------------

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
$captured$;
