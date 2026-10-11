-- 054_friendlies.sql
--
-- REAL MANAGERS PLAYING EACH OTHER (chat 43).
--
-- A season ends on the Sunday afternoon, once the last round is played, and
-- the rollover does not come until 22:00 WAT. Nothing happens in between, and
-- nothing happens between rounds either. A friendly is something to do with
-- the club in those hours, against somebody real.
--
-- WHAT A FRIENDLY COSTS AND EARNS: NOTHING (Ola's decision).
--
-- No points, no league position, no coins, no goals, no assists, no
-- appearances, no clean sheets, and no freshness drained. It is an exhibition
-- and it leaves no trace on anything competitive. That is also the only
-- reliable way to stop it being farmed: there is nothing in it TO farm. A rule
-- that merely withheld coins would still let two managers inflate a striker's
-- goal tally all afternoon.
--
-- The match itself is a real match: the same engine, the same live screen, the
-- same simulation, the same commentary. It sits in `matches` with
-- is_friendly = true and no league and no round, so every reader that counts
-- things can exclude it with one condition, and every reader that merely plays
-- or draws it needs no change at all.
--
-- NOT ACROSS THE ROLLOVER.
--
-- A friendly kicking off after the season turns would belong to a season that
-- stops existing while it is being played: apply_rollover deletes the old
-- season's matches, and an in-flight friendly would be deleted underneath the
-- two managers watching it. Rather than make the rollover wait for exhibition
-- football, the fixture is refused and the reason is said plainly.
--
-- The gate is passed in rather than worked out here, from lib/seasonGate.ts,
-- which is the same function the rollover itself uses. Two copies of that
-- arithmetic would eventually disagree, and the disagreement would be a
-- deleted match.

alter table public.matches
  add column if not exists is_friendly boolean not null default false;

create index if not exists matches_friendly_idx on public.matches (is_friendly)
  where is_friendly;

create table if not exists public.friendlies (
  id            uuid primary key default gen_random_uuid(),
  from_club_id  uuid not null references public.clubs(id) on delete cascade,
  to_club_id    uuid not null references public.clubs(id) on delete cascade,
  status        text not null default 'pending'
                check (status in ('pending', 'accepted', 'rejected', 'withdrawn', 'played', 'expired')),
  kickoff_at    timestamptz not null,
  match_id      uuid references public.matches(id) on delete set null,
  created_at    timestamptz not null default now(),
  decided_at    timestamptz
);

alter table public.friendlies enable row level security;

create index if not exists friendlies_clubs_idx
  on public.friendlies (from_club_id, to_club_id, status);
create index if not exists friendlies_kickoff_idx
  on public.friendlies (status, kickoff_at);

/**
 * Challenge another manager.
 *
 * p_gate is the instant the season may turn, from lib/seasonGate.ts. A
 * kickoff at or after it is refused.
 *
 * Only real managers: both clubs must be claimed. The brief was explicit that
 * no computer club may be quietly substituted when a human was asked for, and
 * the check is here rather than in the page so it cannot be gone round.
 */
create or replace function public.offer_friendly(
  p_manager uuid,
  p_club    uuid,
  p_kickoff timestamptz,
  p_gate    timestamptz
) returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_mine  clubs%rowtype;
  v_their clubs%rowtype;
  v_open  integer;
begin
  select * into v_mine from clubs where claimed_by = p_manager;
  if not found then return jsonb_build_object('ok', false, 'error', 'You have not claimed a club yet.'); end if;

  select * into v_their from clubs where id = p_club;
  if not found then return jsonb_build_object('ok', false, 'error', 'No such club.'); end if;

  if v_their.id = v_mine.id then
    return jsonb_build_object('ok', false, 'error', 'You cannot play yourself.');
  end if;
  if v_their.claimed_by is null then
    return jsonb_build_object('ok', false, 'error', 'Nobody is managing that club. Friendlies are between real managers.');
  end if;

  if p_kickoff < now() + interval '5 minutes' then
    return jsonb_build_object('ok', false, 'error', 'Pick a kick-off at least five minutes away.');
  end if;
  if p_kickoff >= p_gate then
    return jsonb_build_object('ok', false, 'error',
      'That is after the season turns. A friendly cannot run across the rollover -- pick a time before it.');
  end if;

  -- one open challenge between the same two clubs, either way round
  if exists (
    select 1 from friendlies
     where status in ('pending', 'accepted')
       and ((from_club_id = v_mine.id and to_club_id = v_their.id)
         or (from_club_id = v_their.id and to_club_id = v_mine.id))
  ) then
    return jsonb_build_object('ok', false, 'error', 'You already have something arranged with them.');
  end if;

  select count(1) into v_open from friendlies
   where from_club_id = v_mine.id and status = 'pending';
  if v_open >= 3 then
    return jsonb_build_object('ok', false, 'error', 'You have three challenges out already. Wait for an answer.');
  end if;

  -- neither side may be playing anything else around then
  if exists (
    select 1 from matches
     where status in ('live', 'in_progress')
       and (home_club_id in (v_mine.id, v_their.id) or away_club_id in (v_mine.id, v_their.id))
  ) then
    return jsonb_build_object('ok', false, 'error', 'One of you is playing right now. Try again at full time.');
  end if;
  if exists (
    select 1 from matches
     where status = 'scheduled'
       and (home_club_id in (v_mine.id, v_their.id) or away_club_id in (v_mine.id, v_their.id))
       and match_date between p_kickoff - interval '45 minutes' and p_kickoff + interval '45 minutes'
  ) then
    return jsonb_build_object('ok', false, 'error', 'One of you has a fixture too close to that time.');
  end if;

  insert into friendlies (from_club_id, to_club_id, kickoff_at)
  values (v_mine.id, v_their.id, p_kickoff);

  return jsonb_build_object('ok', true);
end;
$function$;

/**
 * Answer one: accept, reject, or withdraw your own.
 *
 * Accepting is what creates the fixture, and it creates it in `matches` so the
 * scheduler plays it exactly like any other: same engine, same live screen,
 * same commentary. It carries no league and no round, and is_friendly marks
 * it for everything that counts.
 */
create or replace function public.answer_friendly(
  p_manager  uuid,
  p_friendly uuid,
  p_action   text,
  p_gate     timestamptz
) returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_f      friendlies%rowtype;
  v_club   clubs%rowtype;
  v_season uuid;
  v_match  uuid;
begin
  select * into v_club from clubs where claimed_by = p_manager;
  if not found then return jsonb_build_object('ok', false, 'error', 'You have not claimed a club yet.'); end if;

  select * into v_f from friendlies where id = p_friendly for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'That challenge is gone.'); end if;
  if v_f.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'That has already been answered.');
  end if;

  if p_action = 'withdraw' then
    if v_f.from_club_id <> v_club.id then
      return jsonb_build_object('ok', false, 'error', 'That is not yours to withdraw.');
    end if;
    update friendlies set status = 'withdrawn', decided_at = now() where id = p_friendly;
    return jsonb_build_object('ok', true, 'status', 'withdrawn');
  end if;

  -- only the club challenged may accept or reject
  if v_f.to_club_id <> v_club.id then
    return jsonb_build_object('ok', false, 'error', 'That challenge is not yours to answer.');
  end if;

  if p_action = 'reject' then
    update friendlies set status = 'rejected', decided_at = now() where id = p_friendly;
    return jsonb_build_object('ok', true, 'status', 'rejected');
  end if;

  if p_action <> 'accept' then
    return jsonb_build_object('ok', false, 'error', 'That is not something you can do.');
  end if;

  if v_f.kickoff_at < now() + interval '2 minutes' then
    update friendlies set status = 'expired', decided_at = now() where id = p_friendly;
    return jsonb_build_object('ok', false, 'error', 'That kick-off has passed.');
  end if;
  if v_f.kickoff_at >= p_gate then
    update friendlies set status = 'expired', decided_at = now() where id = p_friendly;
    return jsonb_build_object('ok', false, 'error',
      'The season turns before that kick-off, so the match cannot be played.');
  end if;

  select id into v_season from seasons where is_active limit 1;

  /**
   * HOW "NO STATS" IS ENFORCED, rather than merely intended.
   *
   * Two things write a result, and a friendly is shut out of both by DATA,
   * not by any caller remembering to check a flag:
   *
   *   finish_matches  adds points to league_clubs and pays coins, and both
   *                   joins go through league_id. A friendly's league_id is
   *                   null, and a join on null matches nothing, so neither
   *                   can touch it. Nothing in that function changes.
   *
   *   apply_match_fatigue  drains freshness and adds apps, goals, assists and
   *                   clean sheets. Its first act is to claim the match by
   *                   setting fatigue_applied, and it does nothing at all if
   *                   that is already true. So a friendly is born with it
   *                   already true and the function declines it, whoever
   *                   calls it and however many times.
   *
   * That is the whole guarantee, and it holds without editing either
   * function -- both of which predate this and one of which has been edited
   * by hand since it was written down.
   */
  insert into matches (season_id, league_id, round, home_club_id, away_club_id,
                       match_date, status, is_friendly, stats_applied, fatigue_applied)
  values (v_season, null, null, v_f.from_club_id, v_f.to_club_id,
          v_f.kickoff_at, 'scheduled', true, false, true)
  returning id into v_match;

  update friendlies
     set status = 'accepted', decided_at = now(), match_id = v_match
   where id = p_friendly;

  return jsonb_build_object('ok', true, 'status', 'accepted', 'matchId', v_match);
end;
$function$;

/**
 * Tidy up: anything still unanswered once its kick-off has gone, and anything
 * left stranded on the wrong side of the rollover.
 */
create or replace function public.expire_friendlies(p_gate timestamptz)
returns integer
language plpgsql
set search_path to 'public'
as $function$
declare
  v_n integer;
begin
  update friendlies
     set status = 'expired', decided_at = now()
   where status = 'pending'
     and (kickoff_at < now() or kickoff_at >= p_gate);
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

revoke all on function public.offer_friendly(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.answer_friendly(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.expire_friendlies(timestamptz) from public, anon, authenticated;
grant execute on function public.offer_friendly(uuid, uuid, timestamptz, timestamptz) to service_role;
grant execute on function public.answer_friendly(uuid, uuid, text, timestamptz) to service_role;
grant execute on function public.expire_friendlies(timestamptz) to service_role;
