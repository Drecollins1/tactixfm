-- 009_in_match_changes.sql
--
-- Club Empire: managers change tactics and make substitutions DURING a match.
-- Run in the Supabase SQL Editor on 11 September 2026 (chat 39).
-- This file is a RECORD of what is in the database.
--
-- Used by: lib/liveMatch.ts, app/api/match/route.ts, app/api/simulate-due.
--
-- How it works (decided by Ola, chat 39):
--   - A manager taps "Adjust tactics". The pause starts at the next STOPPAGE
--     (foul, card, corner, offside, goal or half time) that has not been shown.
--   - The pause freezes the match for BOTH clubs for 30 seconds, or until every
--     manager who asked says Done. The other manager can use the same pause
--     free of charge, and sees each change as it is made.
--   - 3 pauses per manager per match, 5 substitutions, from the 7 named
--     substitutes only (reserves stay at home). A side always keeps exactly
--     one goalkeeper. A substituted player cannot come back on.
--   - Tapping "Adjust tactics" repeatedly costs nothing: a pause is only
--     counted when it actually starts (pause_now).
--   - After the pause the app replays the REST of the match from that minute
--     with the new tactics and players, keeping the score, cards and stats.
--   - At full time restore_lineups() puts both squads back to the XI their
--     managers picked before kickoff: substitutions last for one match only.
--
-- All functions locked so only the server (service_role) can run them.
--
-- Tested before running (local Postgres): impatient tapping costs nothing;
-- a pause is counted once; the opponent joins free; a 4th pause refused;
-- bench players can come on but reserves cannot; a used player cannot return;
-- keeper only for keeper; 6th substitution refused; changes refused when not
-- paused; lineups restored exactly at full time; anon refused everywhere.
-- The engine was stress-tested over 3,000 matches with 5 pauses each: no
-- out-of-order minutes, correct scores, every match finishing exactly once.

-- Where a live match has got to, who may change what, and the XI the manager
-- picked before kickoff (substitutions last for one match only).
alter table public.matches add column if not exists engine_state jsonb;
alter table public.matches add column if not exists paused_until timestamptz;
alter table public.matches add column if not exists pause_minute integer;
alter table public.matches add column if not exists pause_requests jsonb not null default '{}'::jsonb;
alter table public.matches add column if not exists subs_used jsonb not null default '{}'::jsonb;
alter table public.matches add column if not exists ready jsonb not null default '{}'::jsonb;
alter table public.matches add column if not exists lineup_before jsonb;
alter table public.matches add column if not exists pause_started_at timestamptz;

-- Ask for a pause at the next stoppage. Asking again while a request is
-- already waiting changes nothing (and costs nothing) -- a pause is only
-- counted when it actually starts, in pause_now().
create or replace function public.request_pause(p_manager uuid, p_match uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_club  uuid;
  v_side  text;
  v_m     matches%rowtype;
  v_used  integer;
  v_want  jsonb;
begin
  select id into v_club from clubs where claimed_by = p_manager;
  if v_club is null then raise exception 'NO_CLUB'; end if;

  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.status <> 'live' then raise exception 'NOT_LIVE'; end if;

  v_side := case when v_m.home_club_id = v_club then 'home'
                 when v_m.away_club_id = v_club then 'away' end;
  if v_side is null then raise exception 'NOT_YOUR_MATCH'; end if;

  v_used := coalesce((v_m.pause_requests -> 'used' ->> v_side)::integer, 0);
  v_want := coalesce(v_m.pause_requests -> 'waiting', '{}'::jsonb);

  -- already paused: join it, free of charge
  if v_m.paused_until is not null and v_m.paused_until > now() then
    return jsonb_build_object('paused', true, 'pausedUntil', v_m.paused_until,
                              'pausesLeft', 3 - v_used);
  end if;

  -- already asked and still waiting: nothing to do
  if coalesce((v_want ->> v_side)::boolean, false) then
    return jsonb_build_object('waiting', true, 'pausesLeft', 3 - v_used);
  end if;

  if v_used >= 3 then raise exception 'NO_PAUSES_LEFT'; end if;

  update matches
     set pause_requests = coalesce(pause_requests, '{}'::jsonb)
                          || jsonb_build_object('waiting', v_want || jsonb_build_object(v_side, true))
   where id = p_match;

  return jsonb_build_object('waiting', true, 'pausesLeft', 3 - v_used);
end;
$$;

-- Start the pause: called by the server when the match reaches a stoppage.
-- This is where a pause is counted, once, for everyone who asked.
create or replace function public.pause_now(p_match uuid, p_minute integer, p_seconds integer)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_m     matches%rowtype;
  v_want  jsonb;
  v_used  jsonb;
  v_side  text;
begin
  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.status <> 'live' then raise exception 'NOT_LIVE'; end if;
  if v_m.paused_until is not null and v_m.paused_until > now() then
    return jsonb_build_object('already', true, 'pausedUntil', v_m.paused_until);
  end if;

  v_want := coalesce(v_m.pause_requests -> 'waiting', '{}'::jsonb);
  if v_want = '{}'::jsonb then raise exception 'NOBODY_ASKED'; end if;

  v_used := coalesce(v_m.pause_requests -> 'used', '{}'::jsonb);
  for v_side in select jsonb_object_keys(v_want) loop
    v_used := v_used || jsonb_build_object(
      v_side, coalesce((v_used ->> v_side)::integer, 0) + 1);
  end loop;

  update matches
     set paused_until     = now() + make_interval(secs => p_seconds),
         pause_started_at = now(),
         pause_minute     = p_minute,
         pause_requests = jsonb_build_object('used', v_used, 'waiting', '{}'::jsonb,
                                             'sides', v_want, 'announce', '[]'::jsonb),
         ready          = '{}'::jsonb
   where id = p_match;

  return jsonb_build_object('paused', true, 'minute', p_minute,
                            'pausedUntil', (select paused_until from matches where id = p_match),
                            'sides', v_want);
end;
$$;

-- Say "done" so play can resume before the 30 seconds are up.
create or replace function public.pause_done(p_manager uuid, p_match uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_club uuid;
  v_side text;
  v_m    matches%rowtype;
begin
  select id into v_club from clubs where claimed_by = p_manager;
  if v_club is null then raise exception 'NO_CLUB'; end if;

  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;

  v_side := case when v_m.home_club_id = v_club then 'home'
                 when v_m.away_club_id = v_club then 'away' end;
  if v_side is null then raise exception 'NOT_YOUR_MATCH'; end if;

  update matches
     set ready = coalesce(ready, '{}'::jsonb) || jsonb_build_object(v_side, true)
   where id = p_match;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.pause_now(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.pause_now(uuid, integer, integer) to service_role;
revoke all on function public.request_pause(uuid, uuid) from public, anon, authenticated;
revoke all on function public.pause_done(uuid, uuid) from public, anon, authenticated;
grant execute on function public.request_pause(uuid, uuid) to service_role;
grant execute on function public.pause_done(uuid, uuid) to service_role;

-- Make a substitution during a pause. One all-or-nothing step: the two
-- players swap roles and the count goes up together, or nothing happens.
create or replace function public.make_sub(p_manager uuid, p_match uuid, p_off uuid, p_on uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_club  uuid;
  v_side  text;
  v_m     matches%rowtype;
  v_used  integer;
  v_off   players%rowtype;
  v_on    players%rowtype;
  v_keep  integer;
begin
  select id into v_club from clubs where claimed_by = p_manager;
  if v_club is null then raise exception 'NO_CLUB'; end if;

  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.status <> 'live' then raise exception 'NOT_LIVE'; end if;
  if v_m.paused_until is null or v_m.paused_until <= now() then
    raise exception 'NOT_PAUSED';
  end if;

  v_side := case when v_m.home_club_id = v_club then 'home'
                 when v_m.away_club_id = v_club then 'away' end;
  if v_side is null then raise exception 'NOT_YOUR_MATCH'; end if;

  v_used := coalesce((v_m.subs_used ->> v_side)::integer, 0);
  if v_used >= 5 then raise exception 'NO_SUBS_LEFT'; end if;

  select * into v_off from players where id = p_off and club_id = v_club for update;
  if not found then raise exception 'NOT_YOURS'; end if;
  if v_off.squad_role <> 'Starting XI' then raise exception 'NOT_ON_PITCH'; end if;

  select * into v_on from players where id = p_on and club_id = v_club for update;
  if not found then raise exception 'NOT_YOURS'; end if;
  if v_on.squad_role = 'Starting XI' then raise exception 'ALREADY_ON'; end if;
  if v_on.squad_role = 'Used' then raise exception 'ALREADY_USED'; end if;
  -- only the 7 substitutes named before kickoff can come on; reserves stay at home
  if v_on.squad_role <> 'Bench' then raise exception 'NOT_A_SUBSTITUTE'; end if;

  -- a side must always keep exactly one goalkeeper on the pitch
  select count(*) into v_keep from players
   where club_id = v_club and squad_role = 'Starting XI' and position = 'GK'
     and id <> p_off;
  if v_on.position = 'GK' then v_keep := v_keep + 1; end if;
  if v_keep <> 1 then raise exception 'NEED_ONE_KEEPER'; end if;

  update players set squad_role = 'Starting XI' where id = p_on;
  update players set squad_role = 'Used'        where id = p_off;

  update matches
     set subs_used = coalesce(subs_used, '{}'::jsonb)
                     || jsonb_build_object(v_side, v_used + 1)
   where id = p_match;

  return jsonb_build_object('ok', true, 'on', v_on.name, 'off', v_off.name,
                            'subsLeft', 5 - (v_used + 1), 'side', v_side);
end;
$$;

revoke all on function public.make_sub(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.make_sub(uuid, uuid, uuid, uuid) to service_role;

-- Put both squads back to the XI their manager picked before kickoff, and
-- clear the pause state. Called when a match reaches full time.
create or replace function public.restore_lineups(p_match uuid)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_m    matches%rowtype;
  v_n    integer := 0;
  v_side text;
  v_club uuid;
  v_xi   uuid[];
  v_bn   uuid[];
begin
  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.lineup_before is null then return 0; end if;

  foreach v_side in array array['home', 'away'] loop
    v_club := case when v_side = 'home' then v_m.home_club_id else v_m.away_club_id end;
    if v_m.lineup_before -> v_side is null then continue; end if;

    select coalesce(array_agg(x::uuid), '{}') into v_xi
      from jsonb_array_elements_text(coalesce(v_m.lineup_before -> v_side -> 'xi', '[]'::jsonb)) as x;
    select coalesce(array_agg(x::uuid), '{}') into v_bn
      from jsonb_array_elements_text(coalesce(v_m.lineup_before -> v_side -> 'bench', '[]'::jsonb)) as x;

    if array_length(v_xi, 1) = 11 then
      update players
         set squad_role = case
                            when id = any(v_xi) then 'Starting XI'
                            when id = any(v_bn) then 'Bench'
                            else 'Reserve'
                          end
       where club_id = v_club;
      v_n := v_n + 1;
    end if;
  end loop;

  update matches
     set paused_until = null, pause_minute = null, ready = '{}'::jsonb
   where id = p_match;

  return v_n;
end;
$$;

revoke all on function public.restore_lineups(uuid) from public, anon, authenticated;
grant execute on function public.restore_lineups(uuid) to service_role;
