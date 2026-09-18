-- 025_no_injured_substitute.sql
--
-- Tactix FM: an injured substitute cannot be brought on (chat 40).
-- Run in the Supabase SQL Editor on 18 September 2026.
-- This file is a RECORD of what is in the database.
--
-- A hole opened by migrations 023 and 024. An injured player was blocked from
-- the Starting XI and taken out of it before kickoff, but make_sub checked
-- only that a player was ON THE BENCH -- and cover_injuries puts the injured
-- man on the bench when it replaces him. So he was sitting right there, one
-- tap from coming back on mid-match.
--
-- Everything else in make_sub is unchanged: five substitutions a side, only
-- the seven named before kickoff, one goalkeeper always on the pitch, and only
-- during a pause.

create or replace function public.make_sub(p_manager uuid, p_match uuid, p_off uuid, p_on uuid)
returns jsonb language plpgsql set search_path to 'public' as $sub$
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
  if v_on.squad_role <> 'Bench' then raise exception 'NOT_A_SUBSTITUTE'; end if;

  -- an injured man cannot be brought on (chat 40). He may well be sitting on
  -- the bench: when the game covers an injury before kickoff it puts the
  -- injured player there and sends a fit one out.
  if coalesce(v_on.injured_for, 0) > 0 then raise exception 'INJURED'; end if;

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
$sub$;
