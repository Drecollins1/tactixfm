-- Tactix FM — cards that follow a player
--
-- NOT APPLIED TO PRODUCTION. Bench only (zmbyehqbmvbooxrhxhkw) until Ola
-- says otherwise. The rollback is at the foot of this file.
--
-- THE APPROVED POLICY, 11 November 2026, in the words it was approved in:
--
--   * Every five qualifying yellows: one-match suspension.
--   * Second-yellow dismissal: one match; exclude that match's two yellows
--     from accumulation, retaining earlier qualifying yellows.
--   * Straight red: three matches, including a genuine straight red after an
--     earlier booking.
--   * League matches generate and serve bans. Friendlies do neither,
--     although a dismissal still removes the player from that friendly.
--   * Completed league matches and played abandonments count toward serving
--     a ban; unplayed forfeits do not.
--   * At the season rollover, clear accumulated yellows AND all remaining
--     card suspensions, including red-card bans. No unserved suspension
--     carries into the new season. Preserve historical cards and match
--     records.
--
-- NOTHING HERE DELETES A CARD. The season reset zeroes two counters on
-- players. Every card ever shown stays where it has always been, in the
-- match's own commentary, and every match row is untouched.

-- ------------------------------------------------------------ what we keep

alter table public.players
  add column if not exists yellows_season integer not null default 0;
alter table public.players
  add column if not exists ban_matches integer not null default 0;

comment on column public.players.yellows_season is
  'Qualifying yellows accumulated this season. League matches only, and '
  'excluding the two yellows of a second-yellow dismissal. Reset to 0 at '
  'the rollover. The cards themselves live in match commentary and are '
  'never touched by this.';
comment on column public.players.ban_matches is
  'League matches he must still miss. Decremented once per qualifying '
  'match by apply_match_discipline. Reset to 0 at the rollover.';

alter table public.matches
  add column if not exists discipline_applied boolean not null default false;

comment on column public.matches.discipline_applied is
  'This match has been through apply_match_discipline. The claim that makes '
  'it exactly once, in the same shape as stats_applied and fatigue_applied.';

alter table public.seasons
  add column if not exists discipline_cleared_at timestamp with time zone;

comment on column public.seasons.discipline_cleared_at is
  'When this season''s yellows and bans were cleared at the rollover. Also '
  'the watermark that stops a late retry of one of its matches handing out '
  'a suspension the reset has already lifted.';

-- -------------------------------------------------------------- asking

/** Is he suspended? One place, so every caller agrees. */
create or replace function public.is_suspended(p_player uuid)
returns boolean
language sql
stable
set search_path to 'public'
as $fn$
  select coalesce((select ban_matches from players where id = p_player), 0) > 0;
$fn$;

revoke all on function public.is_suspended(uuid) from public, anon, authenticated;
grant execute on function public.is_suspended(uuid) to service_role;

-- --------------------------------------------------------- the rollover

/**
 * Clear every accumulated yellow and every unserved ban.
 *
 * ONCE. seasons.discipline_cleared_at is claimed in the same statement that
 * reads it, so a rollover retried three times clears once and reports the
 * other two as already done.
 *
 * It is a SEPARATE claim from apply_ageing's aged_at on purpose: ageing and
 * discipline are different work, and the rollover relies on apply_ageing's
 * own once-only guard. One claim covering two jobs would mean a retry could
 * not do one without the other.
 *
 * (apply_ageing is NOT one of the functions where production and this
 * repository disagree. That finding was WITHDRAWN in the 11 November 2026 audit.
 * The three differences left outstanding there are apply_rollover,
 * cover_injuries and announce_change.)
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

  update players set yellows_season = 0, ban_matches = 0
   where yellows_season <> 0 or ban_matches <> 0;

  return jsonb_build_object('ok', true, 'season', p_season,
                            'yellowsCleared', v_yellows, 'bansCleared', v_bans);
end;
$fn$;

revoke all on function public.clear_discipline_at_rollover(uuid) from public, anon, authenticated;
grant execute on function public.clear_discipline_at_rollover(uuid) to service_role;

-- ------------------------------------------------------- the match itself

/**
 * Serve the bans this match served, then impose the ones it earned.
 *
 * IN THAT ORDER, and it matters: a man sent off today starts his ban at the
 * NEXT qualifying match, not this one. Decrementing first means the ban he
 * is given a few lines later cannot be partly served by the match he was
 * sent off in.
 *
 * ONCE. matches.discipline_applied is claimed in the statement that reads
 * it, so the scheduler calling this twice, or a reload, changes nothing.
 *
 * WHAT COUNTS
 *   a league match (league_id not null, is_friendly false) that has
 *   completed. A friendly neither generates nor serves -- a dismissal in
 *   one still took him off that pitch, which the engine did at the time.
 *   An unplayed forfeit does not serve: nobody missed any football.
 *   A played abandonment does.
 *
 * A RED WITH NO redKind IS NOT GUESSED AT. Matches recorded before the
 * engine distinguished the two kinds carry no redKind, and the two carry
 * different bans. Such a red is counted and reported, and no ban is given
 * for it, because the alternative is inventing a number of matches.
 */
create or replace function public.apply_match_discipline(p_match uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $fn$
declare
  v_m        matches%rowtype;
  v_cleared  timestamp with time zone;
  v_served   integer := 0;
  v_rows     integer;
  v_bans     jsonb := '[]'::jsonb;
  v_unknown  integer := 0;
  r          record;
  v_add      integer;
  v_more     integer;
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

  /**
   * A LATE RETRY CANNOT REINSTATE A LIFTED BAN.
   *
   * If this match's season has already been cleared at a rollover, then
   * every ban it would hand out has been lifted by that clearing and every
   * ban it would serve no longer exists. Processing it now would put a
   * suspension back on a player for a season that is over.
   */
  select discipline_cleared_at into v_cleared from seasons where id = v_m.season_id;
  if v_cleared is not null then
    return jsonb_build_object('ok', true, 'skipped', 'SEASON_CLEARED',
                              'clearedAt', v_cleared);
  end if;

  -- ----------------------------------------------------------- serving
  -- An unplayed forfeit is not football missed, so it serves nothing.
  if v_m.forfeit is null then
    update players set ban_matches = ban_matches - 1
     where club_id in (v_m.home_club_id, v_m.away_club_id)
       and ban_matches > 0;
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
    -- he must still be a player we know, and in one of these two clubs
    perform 1 from players
      where id = r.pid and club_id in (v_m.home_club_id, v_m.away_club_id);
    if not found then continue; end if;

    v_add := 0;

    if r.straight then
      -- three matches, and this is the heavier sanction where a booking
      -- also preceded it: "including a genuine straight red after an
      -- earlier booking"
      v_add := v_add + 3;
    elsif r.second then
      v_add := v_add + 1;
    elsif r.unknown_red then
      v_unknown := v_unknown + 1;
    end if;

    /**
     * ACCUMULATION. The two yellows of a second-yellow dismissal are
     * excluded, and only those: a yellow that preceded a straight red is
     * an ordinary booking and still counts. Earlier qualifying yellows
     * from other matches are untouched either way.
     */
    if not r.second and r.yellows > 0 then
      update players set yellows_season = yellows_season + r.yellows
       where id = r.pid;
    end if;

    -- every five, not merely the first five
    select yellows_season into v_more from players where id = r.pid;
    while v_more >= 5 loop
      v_add := v_add + 1;
      v_more := v_more - 5;
    end loop;
    update players set yellows_season = v_more where id = r.pid;

    if v_add > 0 then
      update players set ban_matches = ban_matches + v_add where id = r.pid;
      v_bans := v_bans || jsonb_build_object(
        'player', r.pid, 'matches', v_add,
        'why', case when r.straight then 'straight-red'
                    when r.second then 'second-yellow'
                    else 'five-yellows' end);
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true, 'match', p_match, 'served', v_served,
    'banned', v_bans, 'unknownReds', v_unknown);
end;
$fn$;

revoke all on function public.apply_match_discipline(uuid) from public, anon, authenticated;
grant execute on function public.apply_match_discipline(uuid) to service_role;

-- ------------------------------------------------------------ the way back
--
--   drop function if exists public.apply_match_discipline(uuid);
--   drop function if exists public.clear_discipline_at_rollover(uuid);
--   drop function if exists public.is_suspended(uuid);
--   alter table public.seasons drop column if exists discipline_cleared_at;
--   alter table public.matches drop column if exists discipline_applied;
--   alter table public.players drop column if exists ban_matches;
--   alter table public.players drop column if exists yellows_season;
--
-- Dropping these loses the accumulated counts and any unserved ban. It loses
-- no card and no match: both have only ever been read from here.
