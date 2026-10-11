-- 055_friendlies_survive_the_rollover.sql
--
-- A FRIENDLY MUST NOT BE DELETED UNDER THE TWO MANAGERS WATCHING IT.
--
-- THE ROOT CAUSE, and it is worse than reported.
--
-- apply_rollover ends a season with
--
--     delete from matches where season_id = v_old;
--
-- and 054 gave a friendly the active season's id, so it would have been
-- deleted with everything else. That is the fault Ola asked about.
--
-- Reading the function for it turned up a second one, which is worse. Before
-- that delete, the rollover refuses to run at all if anything is unfinished:
--
--     if exists (select 1 from matches
--                where season_id = v_old and status <> 'completed')
--       then raise exception 'SEASON_NOT_FINISHED';
--
-- So a friendly that was still being played -- or merely scheduled and never
-- kicked off -- would have held the ENTIRE SEASON hostage. Two managers
-- arranging a kickabout could have stopped the league turning over for
-- everybody. A deleted exhibition match is a bad afternoon; a season that
-- cannot end is the game stopping.
--
-- THE FIX: a friendly belongs to no season.
--
-- Which is also what it is. It counts for nothing, it sits in no table, it
-- is not part of any competition -- season_id was only ever filled in
-- because the column was there. With it null, both of those queries look
-- straight past it: the rollover cannot delete it, and it cannot delay the
-- rollover.
--
-- Nothing that PLAYS a match reads season_id -- not simulate-due, not
-- playMatch, not liveMatch -- so the football is identical. The archive
-- trigger (048) still fires if a friendly is deleted once completed, so the
-- record survives even then.
--
-- AND TIME TO FINISH. "Kick off before the gate" was not enough, which Ola
-- was right to question. Ninety minutes at four seconds each is six minutes
-- forty; stoppage adds most of another; each side may take three
-- thirty-second pauses and half time is another thirty. Worst case is a
-- little over ten minutes, so a kick-off a minute before the gate would
-- still be playing well past it. The route now passes the gate LESS fifteen
-- minutes as the deadline, so the comparison in offer_friendly and
-- answer_friendly is unchanged and the page can show the real last kick-off.
--
-- Belt and braces on purpose: the margin means a friendly should never be in
-- play at the rollover, and the null season means nothing breaks if one
-- somehow is.

-- any already arranged (there are none yet, but this is idempotent and the
-- next deploy should not depend on that being true)
update public.matches set season_id = null
 where is_friendly and season_id is not null;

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
      'There is not enough time to finish it before the season turns.');
  end if;

  /**
   * season_id is NULL, deliberately (055). A friendly is part of no
   * competition, so the rollover neither deletes it nor waits for it. The
   * engine does not read this field, so the match plays identically.
   */
  insert into matches (season_id, league_id, round, home_club_id, away_club_id,
                       match_date, status, is_friendly, stats_applied, fatigue_applied)
  values (null, null, null, v_f.from_club_id, v_f.to_club_id,
          v_f.kickoff_at, 'scheduled', true, false, true)
  returning id into v_match;

  update friendlies
     set status = 'accepted', decided_at = now(), match_id = v_match
   where id = p_friendly;

  return jsonb_build_object('ok', true, 'status', 'accepted', 'matchId', v_match);
end;
$function$;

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
      'There is not enough time to finish a match before the season turns. Pick an earlier kick-off.');
  end if;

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
 * Once a friendly's match has been played, say so on the challenge too, so
 * the screen can show it under "done with" rather than leaving it sitting in
 * "arranged" for ever.
 */
create or replace function public.settle_friendlies()
returns integer
language plpgsql
set search_path to 'public'
as $function$
declare
  v_n integer;
begin
  update friendlies f
     set status = 'played'
    from matches m
   where m.id = f.match_id
     and f.status = 'accepted'
     and m.status = 'completed';
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

revoke all on function public.settle_friendlies() from public, anon, authenticated;
grant execute on function public.settle_friendlies() to service_role;
