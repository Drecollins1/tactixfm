-- ============================================================================
-- 096  THE POLICY STARTS HERE
-- ============================================================================
--
-- APPROVED BY OLA, 12 November 2026: suspensions start PROSPECTIVELY at
-- activation. No ban is imposed, and no yellow is accumulated, from a match
-- that was completed before the boundary.
--
-- WHY IT IS NEEDED. matches.discipline_applied arrives false on every row
-- (090), including every match already played. Without this, the first
-- scheduler tick after the release would walk the whole season's history,
-- fifty matches a tick, and hand out a suspension for every red card and
-- every fifth yellow that has already happened -- weeks after the event,
-- against sixteen real squads.
--
-- WHAT IT IS NOT. It does not delete, edit or hide anything. Commentary,
-- match_stats, scores, the league table and the archive are untouched: the
-- cards stay in the record and on the screens that show them, exactly as
-- they are. The only column written is matches.discipline_applied, and the
-- only thing that means is "the discipline pass has no work to do here".
--
-- TWO PARTS ON PURPOSE
--
--   the TABLE and the FUNCTION are schema, and do nothing on their own.
--   activate_discipline() is the ACT, and it is a separate, reviewed step
--   in the release procedure: one call, recorded, with its boundary and
--   its row count written down where they can be read afterwards.
--
-- Separating them is what makes the boundary a decision somebody takes at a
-- known moment rather than a side effect of applying a file.
--
-- SAFE TO RETRY. The activation row is the record and the guard: a second
-- call changes nothing and says so. There is no path by which it can sweep
-- a match played AFTER the boundary, because it only ever runs once.
--
-- A SETTLED WINDOW IS REQUIRED. It refuses while any match is live or
-- in_progress, so no match can fall between the old rules and the new: a
-- match that has started is either finished and excluded, or has not
-- started and will be played under the new rules in full.
--
-- BENCH ONLY SO FAR. Not applied to production.
-- ============================================================================

-- ------------------------------------------------------------- the record

create table if not exists public.discipline_activation (
  -- one row, for ever: the check and the primary key together make a second
  -- one impossible rather than merely unlikely
  one              boolean primary key default true check (one),
  activated_at     timestamp with time zone not null,
  matches_excluded integer not null,
  newest_excluded  timestamp with time zone,
  note             text
);

comment on table public.discipline_activation is
  'The moment suspensions began. One row, written by activate_discipline(): '
  'every match completed before activated_at was marked as already through '
  'discipline, so no ban and no yellow comes from football played before it. '
  'Also the guard that makes a second activation impossible.';

alter table public.discipline_activation enable row level security;
revoke all on table public.discipline_activation from public, anon, authenticated;

-- -------------------------------------------------------------- the act

/**
 * Draw the line, once, and write down where it was drawn.
 *
 * Returns what it did, or what it found if it had already been done. Every
 * number it reports is measured inside the same transaction as the update,
 * so the record and the rows cannot disagree.
 */
create or replace function public.activate_discipline()
returns jsonb
language plpgsql
set search_path to 'public'
as $fn$
declare
  v_at      timestamp with time zone;
  v_n       integer;
  v_newest  timestamp with time zone;
  v_playing integer;
  v_due     integer;
  v_carry   integer;
  v_row     discipline_activation%rowtype;
begin
  -- ALREADY DONE is the ordinary answer to a retry, not an error
  select * into v_row from discipline_activation limit 1;
  if found then
    return jsonb_build_object(
      'ok', true, 'already', true,
      'activatedAt', v_row.activated_at,
      'matchesExcluded', v_row.matches_excluded,
      'newestExcluded', v_row.newest_excluded,
      'note', v_row.note);
  end if;

  /**
   * A SETTLED, MATCH-FREE WINDOW.
   *
   * A match that is live or in_progress has started under the old rules and
   * has not finished. Excluding it would be wrong -- it is still being
   * played -- and leaving it would make it the one fixture whose cards
   * count although it kicked off before the boundary. So the boundary is
   * not drawn at all while one exists.
   */
  select count(*) into v_playing from matches
   where status in ('live', 'in_progress');
  if v_playing > 0 then
    raise exception 'NOT_A_SETTLED_WINDOW: % match(es) are still being played. '
      'Wait for the round to finish, then activate.', v_playing;
  end if;

  v_at := now();

  /**
   * EVERY MATCH THAT IS NOT STILL TO BE PLAYED.
   *
   * status <> 'scheduled' rather than = 'completed', so an abandoned or
   * awarded fixture is history too. A SCHEDULED fixture is never touched,
   * including one whose kickoff time has already passed: it has not been
   * played, so it will be played under the new rules and every card in it
   * will count. That is the first football the policy applies to.
   */
  select max(coalesce(match_date, started_at)) into v_newest
    from matches where status <> 'scheduled';

  update matches set discipline_applied = true
   where discipline_applied = false
     and status <> 'scheduled';
  get diagnostics v_n = row_count;

  -- what is about to be played under the new rules, for the record
  select count(*) into v_due from matches
   where status = 'scheduled' and coalesce(match_date, now()) <= v_at;

  -- and nobody should be carrying anything yet: if anybody is, say so in
  -- the record rather than silently
  select count(*) into v_carry from players
   where coalesce(ban_matches, 0) > 0 or coalesce(yellows_season, 0) > 0;

  insert into discipline_activation
    (one, activated_at, matches_excluded, newest_excluded, note)
  values (true, v_at, v_n, v_newest,
    format('%s fixture(s) already due and still to play under the new rules; '
           '%s player(s) were already carrying a ban or a yellow at activation',
           v_due, v_carry));

  return jsonb_build_object(
    'ok', true, 'already', false,
    'activatedAt', v_at,
    'matchesExcluded', v_n,
    'newestExcluded', v_newest,
    'dueAndStillToPlay', v_due,
    'playersCarryingAtActivation', v_carry);
end;
$fn$;

revoke all on function public.activate_discipline() from public, anon, authenticated;
grant execute on function public.activate_discipline() to service_role;

-- ---------------------------------------------------------------- rollback
--
-- RECONSTRUCTED, NOT CAPTURED, unless .096-bench/before.sql exists beside
-- this file. 096 creates and replaces nothing that existed before it, so
-- there is nothing of the old definitions to capture: the capture will be
-- empty and that is correct.
--
-- To undo this and nothing else:
--
--   drop function if exists public.activate_discipline();
--   drop table if exists public.discipline_activation;
--
-- THAT DOES NOT PUT THE EXCLUSION BACK. Dropping the record does not
-- un-mark the matches, and nothing should: re-running the discipline pass
-- over the season's history is the thing this exists to prevent. If the
-- release is rolled back in full, matches.discipline_applied goes with the
-- column when 090 is rolled back, and the question disappears with it.
