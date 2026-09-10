-- 004_rollover.sql
--
-- Club Empire: Sunday rollover (season_results table + apply_rollover function).
-- Run in the Supabase SQL Editor on 10 September 2026 (chat 39).
-- This file is a RECORD of what is in the database. Running it again is safe
-- (create if not exists / create or replace), but nothing runs it automatically.
--
-- Used by: lib/rollover.ts (builds the plan) and app/api/rollover/route.ts.
--
-- The app works out the whole rollover in memory (positions, eligibility,
-- moves, new AI clubs, fixtures). apply_rollover() then applies that plan as
-- ONE all-or-nothing unit and checks itself before finishing. If any check
-- fails, Postgres undoes everything and the old season stays as it was.
--
-- Locked so only the server (service_role, the secret key) can run it.
-- season_results: public read, no public write.
--
-- Verified after creation, with a real rollover of season 4 -> 5:
--   - anon/authenticated cannot run it; service_role can
--   - before: 40 clubs, 8 human, 999 players, 2 leagues, 40 rows, 380 matches
--   - after:  40 clubs, 8 human, 1000 players, 2 leagues, 40 rows, 760 matches,
--             8 season_results, season 4 inactive, season 5 active
--   - Bronze League 1: 7 humans; Silver League 1 (new): Abuja Test FC;
--     Gold League 1 (no humans) deleted; both leagues 20 clubs, 380 fixtures,
--     Mon 10:00 to Sun 22:00 WAT, 19 home games each, 25-man squads, all on 0

-- One-line record per human club per season.
create table if not exists public.season_results (
  id uuid primary key default gen_random_uuid(),
  season_id uuid references public.seasons(id),
  season_number integer not null,
  club_id uuid references public.clubs(id) on delete cascade,
  manager_id uuid,
  club_name text not null,
  league_name text not null,
  tier text not null,
  position integer not null,
  played integer not null,
  won integer not null,
  drawn integer not null,
  lost integer not null,
  goals_for integer not null,
  goals_against integer not null,
  points integer not null,
  outcome text not null check (outcome in ('promoted', 'relegated', 'stayed')),
  eligible boolean not null,
  created_at timestamptz not null default now()
);

alter table public.season_results enable row level security;

drop policy if exists "public read season_results" on public.season_results;
create policy "public read season_results"
  on public.season_results for select to public using (true);

create or replace function public.apply_rollover(p_plan jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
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
  select c.id, c.name, c.league_tier, c.badge_color, c.home_kit_color, c.away_kit_color,
         '4-4-2', 'balanced'
    from jsonb_to_recordset(coalesce(p_plan->'new_clubs', '[]'::jsonb)) as c(
      id uuid, name text, league_tier text, badge_color text,
      home_kit_color text, away_kit_color text);
  get diagnostics v_new_clubs = row_count;

  insert into players (
    club_id, name, age, position, overall_rating, potential_rating,
    pace, shooting, passing, dribbling, defending, physical,
    finishing, crossing, tackling, composure, decisions, leadership,
    work_rate, positioning, agility, stamina, strength, jumping,
    is_youth_player, squad_role
  )
  select
    x.club_id, x.name, x.age, x.position, x.overall_rating, x.potential_rating,
    coalesce(x.pace, 50), coalesce(x.shooting, 50), coalesce(x.passing, 50),
    coalesce(x.dribbling, 50), coalesce(x.defending, 50), coalesce(x.physical, 50),
    coalesce(x.finishing, 50), coalesce(x.crossing, 50), coalesce(x.tackling, 50),
    coalesce(x.composure, 50), coalesce(x.decisions, 50), coalesce(x.leadership, 50),
    coalesce(x.work_rate, 50), coalesce(x.positioning, 50), coalesce(x.agility, 50),
    coalesce(x.stamina, 50), coalesce(x.strength, 50), coalesce(x.jumping, 50),
    coalesce(x.is_youth_player, false), coalesce(x.squad_role, 'Reserve')
  from jsonb_to_recordset(coalesce(p_plan->'new_players', '[]'::jsonb)) as x(
    club_id uuid, name text, age integer, position text,
    overall_rating integer, potential_rating integer,
    pace integer, shooting integer, passing integer, dribbling integer,
    defending integer, physical integer, finishing integer, crossing integer,
    tackling integer, composure integer, decisions integer, leadership integer,
    work_rate integer, positioning integer, agility integer, stamina integer,
    strength integer, jumping integer,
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
$$;

revoke all on function public.apply_rollover(jsonb) from public, anon, authenticated;
grant execute on function public.apply_rollover(jsonb) to service_role;
