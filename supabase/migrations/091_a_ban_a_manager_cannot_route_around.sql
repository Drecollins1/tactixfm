-- Tactix FM — a ban a manager cannot route around
--
-- NOT APPLIED TO PRODUCTION. Bench only (zmbyehqbmvbooxrhxhkw) until Ola
-- says otherwise. The rollback is at the foot of this file.
--
-- 090 settled WHAT a suspension is. This settles WHERE it bites, and the
-- answer is every door rather than the screen: squad selection, the
-- pre-kickoff cover, kickoff itself, and all three substitution paths. A
-- rule enforced in one place is a rule with a way round it, and the live
-- page has already taught that lesson once -- 089 exists because a red card
-- marked a count rather than a man, and the route was reachable directly.
--
-- WHAT IS NEW HERE
--
--   players.ban_since    which match earned the ban he is serving, so a
--                        completion processed LATE cannot serve a ban that
--                        did not exist when it was played.
--   players.ban_reason   why he is out, so a manager is told rather than
--                        shown a number.
--
--   apply_due_discipline()   the automatic pass: every completed match that
--                            has not been through discipline, OLDEST FIRST.
--   cover_suspensions()      the pre-kickoff cover, beside cover_injuries.
--   set_lineup()             refuses to pick him.
--   make_sub(), set_sub_queue(), flush_sub_queue()  refuse to bring him on.
--
-- WHAT IS DELIBERATELY NOT TOUCHED
--
--   cover_injuries(). It is one of the three functions the 11 November 2026 audit
--   left recorded as materially different between production and this
--   repository (with apply_rollover and announce_change). A bench change to
--   it would be built on the repository's text, so applying that to
--   production later would silently overwrite differences nobody has yet
--   explained. cover_suspensions therefore runs AFTER it and corrects its
--   result, rather than reaching into it.
--
--   Release B's minimum-side enforcement. Still OFF. A side left short by a
--   suspension is reported, not forced up to eleven.
--
--   A man sent off in THIS match. 089 owns that, and nothing here replaces
--   him: his ban begins at the next qualifying match, not the one he was
--   dismissed in.

-- ------------------------------------------------------- what we now keep

alter table public.players
  add column if not exists ban_since timestamp with time zone;
alter table public.players
  add column if not exists ban_reason text;

comment on column public.players.ban_since is
  'The match_date of the match that imposed the ban he is currently serving. '
  'A completed match only serves a ban EARNED BEFORE IT WAS PLAYED, so a '
  'completion processed out of order -- a delayed tick, a retry weeks later '
  '-- cannot consume a suspension earned in a later fixture. Null means '
  'earned before this column existed, which serves normally.';
comment on column public.players.ban_reason is
  'straight-red, second-yellow or five-yellows: why he is unavailable, so a '
  'manager is given a reason and not just a count. Cleared with the ban.';

/**
 * THE BACKFILL THAT STOPS THE CATCH-UP PASS WIPING LIVE BANS.
 *
 * clearDisciplineIfDue looks for a closed season whose discipline has not
 * been cleared. Every season that closed before 090 existed has a null
 * discipline_cleared_at, so without this the first tick would find one,
 * clear every current suspension in the game, and the next tick would find
 * the one before it and do it again.
 *
 * Marking them as cleared is the truthful record: their yellows and bans
 * were never accumulated, so there is nothing of theirs left to clear.
 * now() is when the marking happened, which is all it claims.
 */
update public.seasons
   set discipline_cleared_at = now()
 where is_active = false
   and discipline_cleared_at is null;

-- ------------------------------------------- the match, with ordering safe

/**
 * Serve the bans this match served, then impose the ones it earned.
 *
 * 090's function with ONE change of substance: a ban is only served by a
 * match PLAYED AFTER IT WAS EARNED.
 *
 * Why that matters, and it is not hypothetical. The scheduler finishes
 * matches in batches and this pass can fall behind. Round 1 completes, its
 * discipline is delayed, round 2 completes and is processed first; a man
 * sent off in round 2 now has three matches to miss. When round 1 is
 * finally processed, its serving pass would decrement that ban -- football
 * played BEFORE the offence paying for it. ban_since closes that: round 1's
 * match_date is earlier than the ban's, so round 1 serves nothing of it.
 *
 * Where several bans overlap, ban_since holds the LATEST imposition. That
 * errs towards serving a ban later rather than earlier, which can delay a
 * sanction by a match but can never shorten one.
 *
 * Everything else is 090 unchanged, including the order -- serve first,
 * impose second, so the match a man was sent off in cannot serve the ban it
 * earned him -- and the refusal to guess at a red with no redKind.
 */
create or replace function public.apply_match_discipline(p_match uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $fn$
declare
  v_m        matches%rowtype;
  v_cleared  timestamp with time zone;
  v_when     timestamp with time zone;
  v_served   integer := 0;
  v_bans     jsonb := '[]'::jsonb;
  v_unknown  integer := 0;
  r          record;
  v_add      integer;
  v_more     integer;
  v_why      text;
begin
  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;

  -- claim it, whatever happens next, so a retry is cheap and silent
  update matches set discipline_applied = true
   where id = p_match and discipline_applied = false;
  if not found then
    return jsonb_build_object('ok', true, 'already', true, 'match', p_match);
  end if;

  if v_m.status <> 'completed' then
    return jsonb_build_object('ok', true, 'skipped', 'NOT_COMPLETED');
  end if;

  if coalesce(v_m.is_friendly, false) or v_m.league_id is null then
    return jsonb_build_object('ok', true, 'skipped', 'FRIENDLY');
  end if;

  -- a late retry cannot reinstate a ban the rollover has already lifted
  select discipline_cleared_at into v_cleared from seasons where id = v_m.season_id;
  if v_cleared is not null then
    return jsonb_build_object('ok', true, 'skipped', 'SEASON_CLEARED',
                              'clearedAt', v_cleared);
  end if;

  -- when this football was played, for the ordering rule below
  v_when := coalesce(v_m.match_date, v_m.started_at, now());

  -- ----------------------------------------------------------- serving
  -- An unplayed forfeit is not football missed, so it serves nothing.
  if v_m.forfeit is null then
    update players
       set ban_matches = ban_matches - 1,
           -- the reason and the date go when the last match of the ban does
           ban_since  = case when ban_matches - 1 <= 0 then null else ban_since end,
           ban_reason = case when ban_matches - 1 <= 0 then null else ban_reason end
     where club_id in (v_m.home_club_id, v_m.away_club_id)
       and ban_matches > 0
       -- EARNED BEFORE THIS MATCH WAS PLAYED, or before the column existed
       and (ban_since is null or ban_since < v_when);
    get diagnostics v_served = row_count;
  end if;

  -- ---------------------------------------------------------- imposing
  for r in
    with cards as (
      select (e ->> 'playerId')::uuid as pid,
             e ->> 'type'             as kind,
             e ->> 'redKind'          as red
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e ->> 'playerId' is not null
         and e ->> 'type' in ('yellow_card', 'red_card')
    )
    select pid,
           count(*) filter (where kind = 'yellow_card')                      as yellows,
           bool_or(kind = 'red_card' and red = 'straight')                   as straight,
           bool_or(kind = 'red_card' and red = 'second-yellow')              as second,
           bool_or(kind = 'red_card' and (red is null or red not in ('straight', 'second-yellow'))) as unknown_red
      from cards
     group by pid
  loop
    perform 1 from players
      where id = r.pid and club_id in (v_m.home_club_id, v_m.away_club_id);
    if not found then continue; end if;

    v_add := 0;
    v_why := null;

    if r.straight then
      v_add := v_add + 3;
      v_why := 'straight-red';
    elsif r.second then
      v_add := v_add + 1;
      v_why := 'second-yellow';
    elsif r.unknown_red then
      -- NOT GUESSED AT, and this is the whole of what happens to it: it is
      -- counted and reported. The two kinds carry different bans and a red
      -- recorded before the engine distinguished them says which it was
      -- nowhere. No backfill, no inference from the yellows beside it.
      v_unknown := v_unknown + 1;
    end if;

    if not r.second and r.yellows > 0 then
      update players set yellows_season = yellows_season + r.yellows
       where id = r.pid;
    end if;

    select yellows_season into v_more from players where id = r.pid;
    while v_more >= 5 loop
      v_add := v_add + 1;
      v_more := v_more - 5;
      if v_why is null then v_why := 'five-yellows'; end if;
    end loop;
    update players set yellows_season = v_more where id = r.pid;

    if v_add > 0 then
      update players
         set ban_matches = ban_matches + v_add,
             -- the latest imposition dates the ban he is now serving
             ban_since   = greatest(coalesce(ban_since, v_when), v_when),
             ban_reason  = v_why
       where id = r.pid;
      v_bans := v_bans || jsonb_build_object(
        'player', r.pid, 'matches', v_add, 'why', v_why);
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true, 'match', p_match, 'served', v_served,
    'banned', v_bans, 'unknownReds', v_unknown);
end;
$fn$;

revoke all on function public.apply_match_discipline(uuid) from public, anon, authenticated;
grant execute on function public.apply_match_discipline(uuid) to service_role;

/**
 * EVERY COMPLETED MATCH THAT HAS NOT BEEN THROUGH DISCIPLINE, OLDEST FIRST.
 *
 * This is what makes discipline automatic. The scheduler calls it after
 * finish_matches, in the same shape as the fatigue pass: a separate claim,
 * found by its own query, so a tick that dies between finishing a match and
 * disciplining it leaves work the next tick picks up rather than a match
 * that is never disciplined at all.
 *
 * ORDER IS THE POINT. Oldest match_date first, so in the ordinary case bans
 * are served and imposed in the order the football was played. ban_since is
 * the guard for when that is not enough; this is the thing that usually
 * makes it unnecessary.
 *
 * SAFE TO RUN TWICE AND SAFE TO RUN BESIDE ITSELF. Each match is claimed by
 * apply_match_discipline's own UPDATE, so of two overlapping ticks one does
 * the work and the other is told it was already done.
 */
create or replace function public.apply_due_discipline(p_max integer default 50)
returns jsonb
language plpgsql
set search_path to 'public'
as $fn$
declare
  r       record;
  v_done  jsonb := '[]'::jsonb;
  v_n     integer := 0;
begin
  for r in
    select id, coalesce(match_date, started_at) as played
      from matches
     where status = 'completed'
       and discipline_applied = false
     order by coalesce(match_date, started_at) asc nulls first, id asc
     limit greatest(coalesce(p_max, 50), 1)
  loop
    v_done := v_done || jsonb_build_object(
      'match', r.id, 'result', apply_match_discipline(r.id));
    v_n := v_n + 1;
  end loop;

  return jsonb_build_object('ok', true, 'processed', v_n, 'matches', v_done);
end;
$fn$;

revoke all on function public.apply_due_discipline(integer) from public, anon, authenticated;
grant execute on function public.apply_due_discipline(integer) to service_role;

-- ------------------------------------------------- the rollover, completed

/**
 * Clear every accumulated yellow and every unserved ban -- 090's function,
 * now clearing the two columns this migration added as well.
 *
 * Leaving ban_since and ban_reason behind would be a ban with no length: a
 * reason shown beside a count of zero.
 */
create or replace function public.clear_discipline_at_rollover(p_season uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $fn$
declare
  v_yellows integer;
  v_bans    integer;
begin
  update seasons set discipline_cleared_at = now()
   where id = p_season and discipline_cleared_at is null;
  if not found then
    return jsonb_build_object('ok', true, 'already', true, 'season', p_season);
  end if;

  select count(*) filter (where yellows_season > 0),
         count(*) filter (where ban_matches > 0)
    into v_yellows, v_bans
    from players;

  update players
     set yellows_season = 0, ban_matches = 0,
         ban_since = null, ban_reason = null
   where yellows_season <> 0 or ban_matches <> 0
      or ban_since is not null or ban_reason is not null;

  return jsonb_build_object('ok', true, 'season', p_season,
                            'yellowsCleared', v_yellows, 'bansCleared', v_bans);
end;
$fn$;

revoke all on function public.clear_discipline_at_rollover(uuid) from public, anon, authenticated;
grant execute on function public.clear_discipline_at_rollover(uuid) to service_role;

-- ------------------------------------------------- cover, before kickoff

/**
 * PUT OUT A LEGAL SIDE FOR A MANAGER WITH A SUSPENDED PLAYER IN IT.
 *
 * Called two minutes before kickoff beside cover_injuries, and again at
 * kickoff as a backstop. It does not need the manager to be online and does
 * not ask whether he is: an absent manager is the ordinary case this exists
 * for, not the exception.
 *
 * WHY IT RUNS AFTER cover_injuries RATHER THAN INSIDE IT. cover_injuries is
 * one of the three functions production and this repository are recorded as
 * disagreeing on. Changing it here would mean a future production migration
 * carrying the repository's text over differences nobody has explained. So
 * this corrects its result instead: if it sent on a suspended substitute,
 * he is taken straight back off and somebody eligible goes in his place.
 *
 * WHO COMES IN: the same preference cover_injuries uses -- his own position
 * first, then his own line, then anyone, by rating times freshness. That is
 * what preserves the manager's shape: the nearest thing to the man he is
 * losing. Never an injured man, and never another suspended one.
 *
 * HE DOES NOT PLAY EITHER WAY. 'Reserve', not 'Bench': a suspended man is
 * no more available as a substitute than as a starter. If no eligible
 * replacement exists he STILL comes out, and the shortage is reported -- a
 * short side is Release B's business and Release B is off, but fielding him
 * is not an option on any reading of the policy.
 *
 * NOTHING IS GENERATED AND NO SUSPENSION IS CLEARED. The only writes are
 * squad_role on men who already belong to this club.
 */
create or replace function public.cover_suspensions(p_club uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $fn$
declare
  v_out    players%rowtype;
  v_in     uuid;
  v_name   text;
  v_done   jsonb := '[]'::jsonb;
  v_short  jsonb := '[]'::jsonb;
  v_bench  jsonb := '[]'::jsonb;
begin
  -- 1. OFF THE BENCH FIRST. A suspended man cannot be a substitute, and
  --    taking him off it before choosing replacements also keeps him from
  --    being chosen as one.
  for v_out in
    select * from players
     where club_id = p_club and squad_role = 'Bench' and coalesce(ban_matches, 0) > 0
  loop
    update players set squad_role = 'Reserve' where id = v_out.id;
    v_bench := v_bench || jsonb_build_object(
      'player', v_out.id, 'name', v_out.name,
      'reason', v_out.ban_reason, 'matches', v_out.ban_matches);
  end loop;

  -- 2. THEN THE ELEVEN, keeper first so the one position that cannot be
  --    left empty gets the pick of the bench.
  for v_out in
    select * from players
     where club_id = p_club and squad_role = 'Starting XI' and coalesce(ban_matches, 0) > 0
     order by case when position = 'GK' then 0 else 1 end, overall_rating desc
  loop
    select id into v_in
      from players
     where club_id = p_club
       and squad_role = 'Bench'
       and coalesce(injured_for, 0) = 0
       and coalesce(ban_matches, 0) = 0
       and (v_out.position <> 'GK' or position = 'GK')
     order by
       case when position = v_out.position then 0
            when (position in ('CB','LB','RB','LWB','RWB')) = (v_out.position in ('CB','LB','RB','LWB','RWB'))
             and (position in ('CDM','CM','CAM','LM','RM')) = (v_out.position in ('CDM','CM','CAM','LM','RM'))
             and (position in ('ST','CF','LW','RW')) = (v_out.position in ('ST','CF','LW','RW'))
            then 1
            else 2 end,
       (overall_rating * freshness) desc
     limit 1;

    -- no fit keeper at all: the best outfielder goes in goal, because that
    -- beats no goalkeeper. cover_injuries' own last resort, for the same
    -- reason it has one.
    if v_in is null and v_out.position = 'GK' then
      select id into v_in
        from players
       where club_id = p_club and squad_role = 'Bench'
         and coalesce(injured_for, 0) = 0
         and coalesce(ban_matches, 0) = 0
       order by (overall_rating * freshness) desc
       limit 1;
    end if;

    -- OUT REGARDLESS. This is the line that makes the ban real.
    update players set squad_role = 'Reserve' where id = v_out.id;

    if v_in is null then
      v_short := v_short || jsonb_build_object(
        'player', v_out.id, 'name', v_out.name, 'position', v_out.position,
        'reason', v_out.ban_reason, 'matches', v_out.ban_matches);
    else
      update players set squad_role = 'Starting XI' where id = v_in;
      select name into v_name from players where id = v_in;
      v_done := v_done || jsonb_build_object(
        'off', v_out.name, 'on', v_name, 'position', v_out.position,
        'reason', v_out.ban_reason, 'matches', v_out.ban_matches);
      v_in := null;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'changes', v_done,
                            'shortages', v_short, 'benched', v_bench);
end;
$fn$;

revoke all on function public.cover_suspensions(uuid) from public, anon, authenticated;
grant execute on function public.cover_suspensions(uuid) to service_role;

-- --------------------------------------------------- he cannot be PICKED

/**
 * 006's set_lineup with one refusal added: a suspended player cannot be put
 * in the eleven or on the bench.
 *
 * This is the door Auto-pick comes through too. The squad page's Auto-pick
 * builds an eleven in the browser and saves it here, so refusing it here
 * refuses both without the screen having to be trusted.
 *
 * THE MESSAGE CARRIES THE REASON AND THE COUNT, because 'SUSPENDED' alone
 * tells a manager nothing he can act on. The route hands the text through
 * to him.
 */
create or replace function public.set_lineup(p_club_id uuid, p_xi uuid[], p_bench uuid[])
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_count integer;
  v_n     integer;
  v_sus   text;
begin
  -- exactly 11, no repeats
  if coalesce(array_length(p_xi, 1), 0) <> 11
     or (select count(distinct x) from unnest(p_xi) as x) <> 11 then
    raise exception 'BAD_LINEUP: the Starting XI must be 11 different players';
  end if;

  -- all 11 must belong to this club
  select count(*) into v_count from players where club_id = p_club_id and id = any(p_xi);
  if v_count <> 11 then
    raise exception 'BAD_LINEUP: a Starting XI player is not in this club';
  end if;

  -- exactly one goalkeeper
  select count(*) into v_count from players
   where club_id = p_club_id and id = any(p_xi) and position = 'GK';
  if v_count <> 1 then
    raise exception 'BAD_LINEUP: the Starting XI needs exactly one goalkeeper';
  end if;

  -- bench: at most 7, all in this club, none also in the XI
  if coalesce(array_length(p_bench, 1), 0) > 7
     or exists (select 1 from unnest(p_bench) as b where b = any(p_xi)) then
    raise exception 'BAD_LINEUP: bad bench';
  end if;

  select count(*) into v_count from players where club_id = p_club_id and id = any(p_bench);
  if v_count <> coalesce(array_length(p_bench, 1), 0) then
    raise exception 'BAD_LINEUP: a bench player is not in this club';
  end if;

  -- NOBODY SUSPENDED, in the eleven or on the bench (chat 94)
  select string_agg(
           name || ' is suspended for ' || ban_matches || ' more ' ||
           case when ban_matches = 1 then 'match' else 'matches' end ||
           coalesce(' (' || ban_reason || ')', ''),
           '; ' order by name)
    into v_sus
    from players
   where club_id = p_club_id
     and coalesce(ban_matches, 0) > 0
     and (id = any(p_xi) or id = any(p_bench));
  if v_sus is not null then
    raise exception 'SUSPENDED: %', v_sus;
  end if;

  -- one statement: every player's role changes together or not at all
  update players
     set squad_role = case
                        when id = any(p_xi)    then 'Starting XI'
                        when id = any(p_bench) then 'Bench'
                        else 'Reserve'
                      end
   where club_id = p_club_id;
  get diagnostics v_n = row_count;

  return v_n;
end;
$$;

revoke all on function public.set_lineup(uuid, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.set_lineup(uuid, uuid[], uuid[]) to service_role;

-- ----------------------------------------- he cannot come ON, by any path
--
-- 089's three substitution functions with ONE refusal added to each: a
-- suspended player may not be brought on. They are reproduced from 089's own
-- text by sim/../scratchpad patch rather than retyped, because retyping a
-- function this long is how 078's queued formation and 081's announcements
-- would have been quietly reverted -- which is the mistake 089 itself only
-- just avoided.
--
-- The 'off' end is NOT checked for suspension. A suspended man should not be
-- on the pitch, and if he somehow is, taking him off is the correction, not
-- the offence.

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

  -- he has already left the field; there is nobody there to replace (chat 93)
  if sent_off_in(p_match, p_off) then raise exception 'SENT_OFF'; end if;

  select * into v_on from players where id = p_on and club_id = v_club for update;
  if not found then raise exception 'NOT_YOURS'; end if;
  if v_on.squad_role = 'Starting XI' then raise exception 'ALREADY_ON'; end if;
  if v_on.squad_role = 'Used' then raise exception 'ALREADY_USED'; end if;
  if v_on.squad_role <> 'Bench' then raise exception 'NOT_A_SUBSTITUTE'; end if;

  -- and he certainly cannot come back on (chat 93)
  if sent_off_in(p_match, p_on) then raise exception 'SENT_OFF'; end if;

  /**
   * AND A SUSPENDED MAN CANNOT COME ON AT ALL (chat 94).
   *
   * cover_suspensions puts him in the reserves before kickoff, so in the
   * ordinary case he is not on this bench to be chosen. This is for when
   * that has not happened: a tick that was skipped, a match played from a
   * route of its own, a bench read before the cover ran. A screen is not a
   * rule, and neither is a scheduler.
   */
  if coalesce(v_on.ban_matches, 0) > 0 then
    -- the reason and the count travel WITH the refusal: the screen's own
    -- message table turns a bare code into one flat sentence, and a manager
    -- being told "he is suspended" without being told until when is the
    -- thing this is meant to fix
    raise exception 'SUSPENDED: %', (
      v_on.name || ' is suspended for ' || v_on.ban_matches || ' more '
      || case when v_on.ban_matches = 1 then 'match' else 'matches' end
      || coalesce(' (' || v_on.ban_reason || ')', ''));
  end if;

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

create or replace function public.set_sub_queue(
  p_manager uuid,
  p_match   uuid,
  p_queue   jsonb
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_club uuid;
  v_side text;
  v_m    matches%rowtype;
  v_subs jsonb := coalesce(p_queue -> 'subs', '[]'::jsonb);
  v_one  jsonb;
begin
  select id into v_club from clubs where claimed_by = p_manager;
  if v_club is null then raise exception 'NO_CLUB'; end if;

  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.status <> 'live' then raise exception 'NOT_LIVE'; end if;

  v_side := case when v_m.home_club_id = v_club then 'home'
                 when v_m.away_club_id = v_club then 'away' end;
  if v_side is null then raise exception 'NOT_YOUR_MATCH'; end if;

  -- five is five, whether made or merely intended
  if jsonb_array_length(v_subs)
     + coalesce((v_m.subs_used ->> v_side)::integer, 0) > 5 then
    raise exception 'NO_SUBS_LEFT';
  end if;

  -- neither end of a queued change may be a man who has been sent off
  for v_one in select * from jsonb_array_elements(v_subs) loop
    if sent_off_in(p_match, (v_one ->> 'off')::uuid)
       or sent_off_in(p_match, (v_one ->> 'on')::uuid) then
      raise exception 'SENT_OFF';
    end if;

    -- nor may a suspended man be queued to come on (chat 94). Refused when
    -- the plan is confirmed, so the manager finds out while he can still
    -- change it rather than at the whistle.
    if exists (
      select 1 from players
       where id = (v_one ->> 'on')::uuid and coalesce(ban_matches, 0) > 0
    ) then
      raise exception 'SUSPENDED: %', (
        select name || ' is suspended for ' || ban_matches || ' more '
               || case when ban_matches = 1 then 'match' else 'matches' end
               || coalesce(' (' || ban_reason || ')', '')
          from players where id = (v_one ->> 'on')::uuid);
    end if;
  end loop;

  if v_side = 'home' then
    update matches set home_queue = coalesce(p_queue, '{}'::jsonb) where id = p_match;
  else
    update matches set away_queue = coalesce(p_queue, '{}'::jsonb) where id = p_match;
  end if;

  return jsonb_build_object('ok', true, 'side', v_side,
                            'queued', jsonb_array_length(v_subs));
end;
$fn$;
revoke all on function public.set_sub_queue(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.set_sub_queue(uuid, uuid, jsonb) to service_role;


create or replace function public.flush_sub_queue(
  p_match  uuid,
  p_minute integer
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_m      matches%rowtype;
  v_side   text;
  v_club   uuid;
  v_name   text;
  v_queue  jsonb;
  v_subs   jsonb;
  v_arr    jsonb;
  v_one    jsonb;
  v_off    players%rowtype;
  v_on     players%rowtype;
  v_done   jsonb;
  v_failed jsonb;
  v_orders jsonb;
  v_was    jsonb;
  v_used   integer;
  v_keep   integer;
  v_all    boolean;
  v_stop   boolean;
  v_report jsonb := '{}'::jsonb;
  v_pid    text;
  v_slot   text;
  v_moved  integer;
  v_dep    boolean;
  v_held   boolean;
  v_label  text;
  v_why    text;
  v_note   text;
  v_line   jsonb;
  -- the club's name, read once per side: v_name is reused inside the loop for
  -- the man coming on, so it cannot carry the club through it
  v_clubname text;
  -- the substitutions actually made, as commentary lines waiting to be written
  v_say    jsonb;
  v_cm     jsonb;
  v_es     jsonb;
begin
  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;

  -- a finished match makes no more changes, and says so rather than failing
  if v_m.status <> 'live' then
    update matches set home_queue = '{}'::jsonb, away_queue = '{}'::jsonb
     where id = p_match;
    return jsonb_build_object('ok', true, 'reason', 'NOT_LIVE', 'home', '[]'::jsonb,
                              'away', '[]'::jsonb);
  end if;

  -- the stoppage has to be real
  select exists (
    select 1 from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
     where (e ->> 'minute')::numeric = p_minute
       and e ->> 'type' in ('foul', 'yellow_card', 'red_card', 'corner', 'offside',
                            'goal', 'own_goal', 'penalty_goal', 'penalty_missed',
                            'half_time')
  ) into v_stop;
  if not v_stop then
    return jsonb_build_object('ok', false, 'reason', 'NO_STOPPAGE', 'minute', p_minute);
  end if;

  foreach v_side in array array['home', 'away'] loop
    v_queue := case when v_side = 'home' then v_m.home_queue else v_m.away_queue end;
    v_subs  := coalesce(v_queue -> 'subs', '[]'::jsonb);
    /**
     * jsonb_typeof, not coalesce. A queue written without an arrangement
     * stores `"orders": null`, and `->` hands back a JSON null, which
     * coalesce does NOT replace -- it only answers to SQL NULL. jsonb_each
     * then raised "cannot call jsonb_each on a non-object", the whole flush
     * rolled back, and no substitution was made at all. Caught by
     * sim/queue-e2e.ts, which queues plans the old way.
     */
    v_arr   := case when jsonb_typeof(v_queue -> 'orders') = 'object'
                    then v_queue -> 'orders' else '{}'::jsonb end;
    v_done  := '[]'::jsonb;
    v_say   := '[]'::jsonb;
    v_failed := '[]'::jsonb;
    v_moved := 0;
    v_held  := false;
    v_dep   := coalesce(v_queue ->> 'formation', '') <> '';

    if jsonb_array_length(v_subs) > 0 then
      v_club := case when v_side = 'home' then v_m.home_club_id else v_m.away_club_id end;
      select name into v_clubname from clubs where id = v_club;
      v_was := coalesce(
        case when v_side = 'home' then v_m.home_orders else v_m.away_orders end,
        '{}'::jsonb);
      v_orders := v_was;

      begin
        for v_one in select * from jsonb_array_elements(v_subs) loop
          v_used := coalesce((select (subs_used ->> v_side)::integer from matches where id = p_match), 0);
          select name into v_name from players where id = (v_one ->> 'on')::uuid;

          if v_used >= 5 then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'NO_SUBS_LEFT');
            continue;
          end if;

          -- sent off since the plan was confirmed (chat 93). Dropped on
          -- its own with its reason, exactly as an injury between
          -- queueing and the whistle already is; the others still go on.
          if sent_off_in(p_match, (v_one ->> 'off')::uuid)
             or sent_off_in(p_match, (v_one ->> 'on')::uuid) then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'SENT_OFF');
            continue;
          end if;

          -- suspended between queueing and the whistle (chat 94): dropped on
          -- its own with its reason, like a sending-off or an injury, while
          -- the rest of the plan still goes on.
          if exists (
            select 1 from players
             where id = (v_one ->> 'on')::uuid and coalesce(ban_matches, 0) > 0
          ) then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'SUSPENDED');
            continue;
          end if;

          select * into v_off from players
           where id = (v_one ->> 'off')::uuid and club_id = v_club for update;
          if not found or v_off.squad_role <> 'Starting XI' then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'NOT_ON_PITCH');
            continue;
          end if;

          select * into v_on from players
           where id = (v_one ->> 'on')::uuid and club_id = v_club for update;
          if not found then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'NOT_YOURS');
            continue;
          end if;
          if v_on.squad_role = 'Starting XI' then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'ALREADY_ON');
            continue;
          end if;
          if v_on.squad_role = 'Used' then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'ALREADY_USED');
            continue;
          end if;
          if v_on.squad_role <> 'Bench' then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'NOT_A_SUBSTITUTE');
            continue;
          end if;
          if coalesce(v_on.injured_for, 0) > 0 then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'INJURED');
            continue;
          end if;

          select count(*) into v_keep from players
           where club_id = v_club and squad_role = 'Starting XI' and position = 'GK'
             and id <> v_off.id;
          if v_on.position = 'GK' then v_keep := v_keep + 1; end if;
          if v_keep <> 1 then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'NEED_ONE_KEEPER');
            continue;
          end if;

          update players set squad_role = 'Starting XI' where id = v_on.id;
          update players set squad_role = 'Used'        where id = v_off.id;
          update matches
             set subs_used = coalesce(subs_used, '{}'::jsonb)
                             || jsonb_build_object(v_side, v_used + 1)
           where id = p_match;

          -- the man coming on stands where the plan wanted him
          if coalesce(v_one ->> 'slot', '') <> ''
             and (v_one ->> 'slot') <> v_on.position then
            v_orders := v_orders || jsonb_build_object(
              v_on.id::text,
              coalesce(v_orders -> v_on.id::text, '{}'::jsonb)
                || jsonb_build_object('plays', v_one ->> 'slot'));
          end if;

          v_done := v_done || jsonb_build_object(
            'off', v_off.name, 'on', v_on.name, 'slot', v_one ->> 'slot');

          -- the same words the immediate path uses, so the two are
          -- indistinguishable on screen
          v_say := v_say || jsonb_build_object(
            'team', v_side, 'type', 'substitution', 'minute', p_minute,
            'player', null,
            'commentary', v_clubname || ' — ' || v_on.name || ' on for ' || v_off.name);
        end loop;

        /**
         * AND THE OTHER TEN MOVE TOO. This is the point of the change: every
         * man the manager placed gets his slot written, not just the ones who
         * walked on, so the eleven stands in the shape the label claims.
         *
         * Only men who are ON THE PITCH once the substitutions are done, so a
         * stale entry for somebody who came off is ignored rather than
         * resurrecting him. A man asked to stand where he already stands is
         * left alone, exactly as ordersFor() does for an immediate change: an
         * order is a thing that MOVES somebody.
         */
        if v_dep and jsonb_array_length(v_failed) = 0 then
          for v_pid, v_slot in select key, value #>> '{}' from jsonb_each(v_arr) loop
            select * into v_on from players
             where id = v_pid::uuid and club_id = v_club and squad_role = 'Starting XI';
            if found and v_slot <> coalesce(v_orders #>> array[v_pid, 'plays'], v_on.plays, v_on.position) then
              v_orders := v_orders || jsonb_build_object(
                v_pid,
                coalesce(v_orders -> v_pid, '{}'::jsonb)
                  || jsonb_build_object('plays', v_slot));
              v_moved := v_moved + 1;
            end if;
          end loop;
        end if;

        -- a dependent plan that cannot be made whole is not made at all
        if v_dep and jsonb_array_length(v_failed) > 0 then
          raise exception using errcode = 'P0001', message = 'PLAN_HELD';
        end if;

      exception when sqlstate 'P0001' then
        -- every player and match row touched above is rolled back here.
        -- plpgsql variables are not transactional, so v_failed survives.
        v_held   := true;
        v_done   := '[]'::jsonb;
        -- nothing was made, so nothing is announced
        v_say    := '[]'::jsonb;
        v_orders := v_was;
        v_moved  := 0;
      end;

      v_all := (not v_held) and jsonb_array_length(v_failed) = 0;

      if v_side = 'home' then
        update matches
           set home_orders = v_orders,
               home_queue  = '{}'::jsonb,
               home_formation = case
                 when v_all and coalesce(v_queue ->> 'formation', '') <> ''
                   then v_queue ->> 'formation'
                 else home_formation end
         where id = p_match;
      else
        update matches
           set away_orders = v_orders,
               away_queue  = '{}'::jsonb,
               away_formation = case
                 when v_all and coalesce(v_queue ->> 'formation', '') <> ''
                   then v_queue ->> 'formation'
                 else away_formation end
         where id = p_match;
      end if;

      /**
       * WHAT ACTUALLY HAPPENED, SAID OUT LOUD.
       *
       * Before the note about what did NOT happen, because that is the order
       * they occurred in and the order he will read them.
       *
       * The match row is re-read rather than using v_m: the substitutions
       * above have written to it, and a line must be checked against what is
       * there NOW. A line already present -- same minute, same words -- is
       * dropped, so a second call to this function cannot say it twice.
       */
      if jsonb_array_length(v_say) > 0 then
        select commentary, engine_state into v_cm, v_es
          from matches where id = p_match;

        select coalesce(jsonb_agg(e), '[]'::jsonb)
          into v_say
          from jsonb_array_elements(v_say) e
         where not exists (
           select 1
             from jsonb_array_elements(
                    coalesce(v_cm, '[]'::jsonb)
                    || case when jsonb_typeof(v_es -> 'events') = 'array'
                            then v_es -> 'events' else '[]'::jsonb end) x
            where x ->> 'type' = 'substitution'
              and x ->> 'commentary' = e ->> 'commentary'
              and jsonb_typeof(x -> 'minute') = 'number'
              and (x ->> 'minute')::numeric = p_minute);
      end if;

      if jsonb_array_length(v_say) > 0 then
        update matches
           set commentary = coalesce(commentary, '[]'::jsonb) || v_say,
               engine_state = case
                 when jsonb_typeof(engine_state -> 'events') = 'array'
                   then jsonb_set(engine_state, '{events}',
                                  (engine_state -> 'events') || v_say)
                 else engine_state end
         where id = p_match;
      end if;

      /**
       * THE NOTIFICATION. Only when the outcome is not what he confirmed.
       */
      if jsonb_array_length(v_failed) > 0 then
        select string_agg(
                 coalesce(f ->> 'name', 'a substitute') || ' (' ||
                 case f ->> 'why'
                   when 'INJURED' then 'injured'
                   when 'ALREADY_USED' then 'already used'
                   when 'ALREADY_ON' then 'already on'
                   when 'NOT_ON_PITCH' then 'the man coming off is not on the pitch'
                   when 'NOT_A_SUBSTITUTE' then 'not among the substitutes'
                   when 'NEED_ONE_KEEPER' then 'it would leave the wrong number of keepers'
                   when 'NO_SUBS_LEFT' then 'no substitutions left'
                   else lower(replace(f ->> 'why', '_', ' '))
                 end || ')', ', ')
          into v_why
          from jsonb_array_elements(v_failed) f;

        select name into v_name from clubs where id = v_club;
        v_label := coalesce(
          case when v_side = 'home' then
            (select home_formation from matches where id = p_match)
          else
            (select away_formation from matches where id = p_match)
          end, 'the shape you started with');

        if v_held then
          v_note := v_name || ' — your ' || (v_queue ->> 'formation')
            || ' was not made: ' || v_why
            || '. No substitutions were made, so nothing is half-done. You are still playing '
            || v_label || '.';
        else
          v_note := v_name || ' — ' || jsonb_array_length(v_done)::text || ' of '
            || jsonb_array_length(v_subs)::text || ' changes made. Not made: ' || v_why
            || '. You are playing ' || v_label || '.';
        end if;

        v_line := jsonb_build_object(
          'team', v_side, 'type', 'tactic', 'minute', p_minute,
          'player', null, 'commentary', v_note);

        /**
         * Into BOTH records. save_advance rewrites commentary from the
         * engine's state each time it plays, so a line written only to
         * commentary is gone at the next minute.
         */
        update matches
           set commentary = coalesce(commentary, '[]'::jsonb) || v_line,
               engine_state = case
                 when jsonb_typeof(engine_state -> 'events') = 'array'
                   then jsonb_set(engine_state, '{events}',
                                  (engine_state -> 'events') || v_line)
                 else engine_state end
         where id = p_match;
      end if;
    end if;

    v_report := v_report || jsonb_build_object(
      v_side, jsonb_build_object('made', v_done, 'failed', v_failed,
                                 'moved', v_moved, 'held', v_held,
                                 'told', coalesce(v_note, null)));
    v_note := null;
  end loop;

  return jsonb_build_object('ok', true, 'minute', p_minute) || v_report;
end;
$fn$;
revoke all on function public.flush_sub_queue(uuid, integer) from public, anon, authenticated;
grant execute on function public.flush_sub_queue(uuid, integer) to service_role;


-- ------------------------------------------------------------ the way back
--
-- RECONSTRUCTED ROLLBACK. There is no exact capture of what the bench held
-- before this migration unless sim/apply-bench-migration.ts recorded one to
-- .091-bench/before.sql; check that file first and prefer it. What follows is
-- a reconstruction from this repository, which is a claim about what should
-- have been there rather than evidence of what was.
--
--   re-run 089 in full, to drop the four SUSPENDED refusals in make_sub,
--   set_sub_queue, flush_sub_queue; re-run 006's set_lineup; then:
--
--   drop function if exists public.cover_suspensions(uuid);
--   drop function if exists public.apply_due_discipline(integer);
--   -- and re-run 090 to put apply_match_discipline and
--   -- clear_discipline_at_rollover back to their pre-091 behaviour
--   alter table public.players drop column if exists ban_reason;
--   alter table public.players drop column if exists ban_since;
--
-- The seasons.discipline_cleared_at backfill above is NOT undone by this.
-- Reverting it would hand the catch-up pass a closed season to clear and
-- every live ban with it.
