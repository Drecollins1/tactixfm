-- 011_announce_change.sql
--
-- Club Empire: announce a substitution or tactic change during a pause.
-- Run in the Supabase SQL Editor on 12 September 2026 (chat 39).
-- This file is a RECORD of what is in the database.
--
-- Why: the app used to read the match, add one line and save it, once per
-- change. Three substitutions in a row therefore overwrote each other -- only
-- the last survived, the live commentary lost the lines entirely, and the
-- pause record was clobbered so the clock kept running. Now the line is added
-- INSIDE the database in one statement, like coins and points, so nothing can
-- overwrite anything.
--
-- Used by: app/api/match/route.ts (POST sub / tactic).
--
-- Tested before running (local Postgres): three changes in a row all kept,
-- commentary stays in minute order, anon refused.

-- Announce a change during a pause: one all-or-nothing step, so two changes
-- in a row can never overwrite each other.
create or replace function public.announce_change(
  p_manager uuid, p_match uuid, p_kind text, p_text text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_club uuid;
  v_side text;
  v_m    matches%rowtype;
  v_ev   jsonb;
  v_min  integer;
begin
  if p_kind not in ('substitution', 'tactic') then raise exception 'BAD_KIND'; end if;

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

  v_min := coalesce(v_m.pause_minute, 0);
  v_ev := jsonb_build_object('minute', v_min, 'type', p_kind, 'team', v_side,
                             'player', null, 'commentary', p_text);

  -- the line goes into the commentary (in minute order) and into the list of
  -- lines to repeat when play resumes, both in this one statement
  update matches
     set commentary = (
           select jsonb_agg(e order by ord)
             from (
               select e, 0 as ord, (e->>'minute')::int as mm
                 from jsonb_array_elements(coalesce(commentary, '[]'::jsonb)) e
                where (e->>'minute')::int <= v_min
               union all
               select v_ev, 1, v_min
               union all
               select e, 2, (e->>'minute')::int
                 from jsonb_array_elements(coalesce(commentary, '[]'::jsonb)) e
                where (e->>'minute')::int > v_min
             ) q
         ),
         pause_requests = coalesce(pause_requests, '{}'::jsonb)
           || jsonb_build_object('announce',
                coalesce(pause_requests -> 'announce', '[]'::jsonb) || jsonb_build_array(v_ev))
   where id = p_match;

  return jsonb_build_object('ok', true, 'side', v_side, 'minute', v_min);
end;
$$;

revoke all on function public.announce_change(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.announce_change(uuid, uuid, text, text) to service_role;
