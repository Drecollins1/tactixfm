-- 040_pre_match_talk_conflict.sql
--
-- REPAIRS THE PRE-MATCH TALK, WHICH 039 BROKE.
--
-- Migration 039 dropped the unique key on (match_id, club_id) and replaced it
-- with (match_id, club_id, phase), so a match could hold a talk before kick-off
-- and another at half time. give_team_talk was left saying
--
--   on conflict (match_id, club_id) do nothing
--
-- and there is no longer a constraint matching that specification. Postgres
-- does not treat it as a refusal, it raises -- so every pre-match talk failed
-- with "Could not speak to them just now", which is the route's wording for an
-- error it did not expect. Ola hit it 57 minutes before a match.
--
-- The function is otherwise unchanged: same window, same thresholds, same
-- +15/+3. It now names the phase it is writing and conflicts on the key that
-- actually exists.
--
-- My fault, and the lesson is plain: changing a unique key means reading every
-- ON CONFLICT that quotes it. A grep for "on conflict" across the migrations
-- would have caught this before it shipped.

create or replace function public.give_team_talk(
  p_manager uuid,
  p_match   uuid,
  p_choice  text
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club   clubs%rowtype;
  v_match  matches%rowtype;
  v_opp    uuid;
  v_mine   numeric;
  v_theirs numeric;
  v_gap    numeric;
  v_right  text;
  v_bonus  integer;
begin
  if p_choice is null or p_choice not in ('calm', 'rally', 'demand') then
    return jsonb_build_object('ok', false, 'error', 'That is not one of the talks.');
  end if;

  select * into v_club from clubs where claimed_by = p_manager;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'You do not have a club.');
  end if;

  select * into v_match from matches where id = p_match;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'There is no such match.');
  end if;

  if v_club.id not in (v_match.home_club_id, v_match.away_club_id) then
    return jsonb_build_object('ok', false, 'error', 'That is not your match.');
  end if;

  if v_match.status <> 'scheduled' then
    return jsonb_build_object('ok', false, 'error', 'They have already gone out.');
  end if;

  if v_match.match_date - now() > interval '60 minutes' then
    return jsonb_build_object(
      'ok', false,
      'error', 'Too early. The team talk opens an hour before kick-off.'
    );
  end if;

  v_opp := case
             when v_match.home_club_id = v_club.id then v_match.away_club_id
             else v_match.home_club_id
           end;

  select coalesce(avg(overall_rating), 0) into v_mine
    from players where club_id = v_club.id and squad_role = 'Starting XI';
  select coalesce(avg(overall_rating), 0) into v_theirs
    from players where club_id = v_opp and squad_role = 'Starting XI';

  v_gap   := v_mine - v_theirs;
  v_right := case
               when v_gap <= -3 then 'calm'
               when v_gap >=  3 then 'demand'
               else 'rally'
             end;
  -- MORALE.talkRight and MORALE.talkWrong in lib/morale.ts; change together
  v_bonus := case when p_choice = v_right then 15 else 3 end;

  -- the key as 039 left it: one talk per phase, not one per match
  insert into team_talks (match_id, club_id, choice, bonus, phase)
  values (p_match, v_club.id, p_choice, v_bonus, 'pre')
  on conflict (match_id, club_id, phase) do nothing;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'error', 'You have already spoken to them before this match.'
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'bonus', v_bonus,
    'landed', p_choice = v_right,
    'gap', round(v_gap, 1)
  );
end
$function$;

revoke all on function public.give_team_talk(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.give_team_talk(uuid, uuid, text) to service_role;
