-- 031_ageing.sql
--
-- A SEASON IS A YEAR (chat 41, Ola: "B straight").
--
-- players.apps       appearances this season, counted after every match
-- players.retiring   retires at the end of this season, decided a season ahead
-- players.retired_at when he left the game
-- seasons.aged_at    when the season was aged: once only, ever
-- rollover_log       what every eligibility decision compared, kept
--
-- apply_match_fatigue now counts an appearance for every man in the XI.
-- apply_ageing applies lib/ageing.ts's plan as one all-or-nothing step:
-- everyone a year older, growth and decline, retirements (and their news),
-- youth intake, AI line-ups, prizes, and fresh legs for the new season.
--
-- Every season already closed was marked aged when this was run, so nothing
-- ages until the next real rollover.

alter table players add column if not exists apps integer not null default 0;
alter table players add column if not exists retiring boolean not null default false;
alter table players add column if not exists retired_at timestamptz;
alter table seasons add column if not exists aged_at timestamptz;
create table if not exists rollover_log (
  id uuid primary key default gen_random_uuid(),
  season_id uuid,
  logged_at timestamptz not null default now(),
  summary jsonb not null
);
alter table rollover_log enable row level security;
update seasons set aged_at = now() where is_active = false and aged_at is null;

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

  return jsonb_build_object('ok', true, 'tired', v_tired, 'rested', v_rested,
                            'hurt', v_hurt, 'recovering', v_healed);
end;
$function$;

create or replace function public.apply_ageing(p_plan jsonb)
returns jsonb language plpgsql set search_path to 'public' as $function$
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
$function$;
