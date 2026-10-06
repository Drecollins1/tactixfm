-- 039_half_time_talk.sql
--
-- THE HALF-TIME TALK BECOMES A TALK (chat 42, Ola).
--
-- WHY
--
-- The match screen has said "Your team talk is booked for the half-time
-- whistle" since chat 41, and what actually arrived was a free thirty-second
-- pause for substitutions and tactic changes. There was no talk. Ola, watching
-- a match: "i saw something like half time team talk has been booked, but
-- during the half time, it was just subs other existing functions."
--
-- The wording was honest enough when it was written, because "team talk" then
-- only meant a free stop. Since migration 037 it means something specific --
-- settle them, rally them, demand more, and morale worth about three points a
-- season -- so the half-time screen has been promising a thing that exists
-- and not delivering it.
--
-- IT READS THE SCORE, NOT THE OPPONENT
--
-- The pre-match talk asks who you are playing. This one asks how it is going,
-- which is the question a manager actually has at the whistle:
--
--   behind      -> demand more
--   level       -> rally them
--   ahead       -> settle them
--
-- Right answer +15, wrong +3, the same as before kick-off, so a misread earns
-- little and never costs. The function reads matches.home_score itself --
-- those are kept up to date through a live match, not only at full time -- so
-- nothing on the browser side can award itself a good talk.
--
-- WHEN IT CAN BE GIVEN
--
-- Only while the match is LIVE, only once the half-time whistle has actually
-- gone (there is a half_time event in the commentary), and only while play is
-- stopped -- plus once per match, from the unique key.
--
-- Being honest about the limit: that is ANY stoppage after half time, not
-- strictly the half-time one. The screen only offers it during the break, so
-- in practice that is when it is given; a manager who saved it for a pause of
-- his own at the 70th would get the same +15 for a shorter remainder, which
-- is a worse deal for him and bounded at one talk either way. Pinning it to
-- the break itself would mean trusting pause_minute to be exactly the
-- whistle's minute, which is not worth the fragility.
--
-- WHY IT CHANGES THE SECOND HALF AND NOT THE FIRST
--
-- A live match is replayed from its stored engine_state every time it resumes,
-- and the teams are rebuilt from the database each time -- so morale is read
-- fresh. The half already played is kept; only what follows is played with the
-- new number. Nothing special is needed to make that work, which is the whole
-- reason this is affordable.
--
-- NOT TESTED ON A LOCAL POSTGRES -- still no Postgres or Docker here. The
-- table change is additive and the function is new.

-- A match can now hold two talks per club, one of each phase.
alter table public.team_talks
  add column if not exists phase text not null default 'pre';

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.team_talks'::regclass and conname = 'team_talks_phase_check'
  ) then
    alter table public.team_talks
      add constraint team_talks_phase_check check (phase in ('pre', 'half'));
  end if;
end $$;

alter table public.team_talks drop constraint if exists team_talks_match_id_club_id_key;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.team_talks'::regclass
       and conname = 'team_talks_match_club_phase_key'
  ) then
    alter table public.team_talks
      add constraint team_talks_match_club_phase_key unique (match_id, club_id, phase);
  end if;
end $$;

create or replace function public.give_half_time_talk(
  p_manager uuid,
  p_match   uuid,
  p_choice  text
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club   clubs%rowtype;
  v_match  matches%rowtype;
  v_mine   integer;
  v_theirs integer;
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

  if v_match.status <> 'live' then
    return jsonb_build_object('ok', false, 'error', 'They are not out there.');
  end if;

  if not exists (
    select 1 from jsonb_array_elements(coalesce(v_match.commentary, '[]'::jsonb)) e
     where e ->> 'type' = 'half_time'
  ) then
    return jsonb_build_object('ok', false, 'error', 'Half time has not come yet.');
  end if;

  if v_match.paused_until is null or v_match.paused_until <= now() then
    return jsonb_build_object('ok', false, 'error', 'They are playing. Wait for a break.');
  end if;

  if v_match.home_club_id = v_club.id then
    v_mine := coalesce(v_match.home_score, 0);
    v_theirs := coalesce(v_match.away_score, 0);
  else
    v_mine := coalesce(v_match.away_score, 0);
    v_theirs := coalesce(v_match.home_score, 0);
  end if;

  -- how it is going, not who they are playing
  v_right := case
               when v_mine < v_theirs then 'demand'
               when v_mine > v_theirs then 'calm'
               else 'rally'
             end;
  -- MORALE.talkRight and MORALE.talkWrong in lib/morale.ts; change together
  v_bonus := case when p_choice = v_right then 15 else 3 end;

  insert into team_talks (match_id, club_id, choice, bonus, phase)
  values (p_match, v_club.id, p_choice, v_bonus, 'half')
  on conflict (match_id, club_id, phase) do nothing;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'error', 'You have already spoken to them at half time.'
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'bonus', v_bonus,
    'landed', p_choice = v_right,
    'mine', v_mine,
    'theirs', v_theirs
  );
end
$function$;

revoke all on function public.give_half_time_talk(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.give_half_time_talk(uuid, uuid, text) to service_role;
