-- ============================================================================
-- 097  A MATCH THE OLD ENGINE PLAYED
-- ============================================================================
--
-- WHAT THIS IS FOR. There is a gap in the release between the boundary and
-- the deployment: activate_discipline() returns, and for a few minutes the
-- OLD application is still the one running. Its scheduler can still start
-- a fixture in that gap, and that fixture would be played by the old
-- engine -- no pre-kickoff cover, no kickoff gate, nobody taken out of a
-- side -- and then, the moment the new code arrives, disciplined as though
-- it had been.
--
-- That is the one way a match can be silently treated as a fully supported
-- post-activation match when it was not. It is rare -- the window is
-- minutes and the procedure requires a fixture-free one -- but "rare" is
-- not a plan, and a hand-written UPDATE on production at a moment like
-- that is worse than the problem.
--
-- So it is a named, guarded, recorded step: the fixture is excluded by id,
-- the id is kept on the activation record, and the release notes say which
-- matches were played under the old engine and why.
--
-- WHAT IT DOES NOT DO. It does not hide the match, delete anything or
-- change a result: it sets matches.discipline_applied, exactly as the
-- activation does, and appends the id to discipline_activation. Cards,
-- statistics and the league table are untouched.
--
-- WHEN NOT TO USE IT. For a match played after the DEPLOYMENT. Those are
-- post-activation matches in full and their cards count; excluding one
-- would be quietly cancelling a suspension, which is the one thing this
-- work has never done.
--
-- BENCH ONLY SO FAR. Not applied to production.
-- ============================================================================

alter table public.discipline_activation
  add column if not exists old_engine_matches uuid[] not null default '{}';

comment on column public.discipline_activation.old_engine_matches is
  'Matches that started after the boundary but were played by the previous '
  'application, in the gap between activation and deployment, and were '
  'therefore excluded by hand. Empty is the ordinary case.';

/**
 * Exclude one match that the old engine played after the boundary.
 *
 * Returns what it did, or what it found if it had already been done.
 */
create or replace function public.exclude_old_engine_match(p_match uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $fn$
declare
  v_m     matches%rowtype;
  v_act   discipline_activation%rowtype;
  v_when  timestamp with time zone;
begin
  select * into v_act from discipline_activation limit 1;
  if not found then
    raise exception 'ACTIVATION_FIRST: there is no boundary yet, so there is '
      'nothing for a match to be on the wrong side of. Run activate_discipline().';
  end if;

  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;

  if v_m.status = 'scheduled' then
    raise exception 'NOT_STARTED: that fixture has not been played. A fixture '
      'still to play is played under the new rules, whole.';
  end if;

  if v_m.discipline_applied then
    return jsonb_build_object(
      'ok', true, 'already', true, 'match', p_match,
      'why', case when p_match = any(v_act.old_engine_matches)
                  then 'excluded as an old-engine match'
                  else 'already through discipline, or excluded by the activation' end);
  end if;

  v_when := coalesce(v_m.started_at, v_m.match_date);
  if v_when is null or v_when < v_act.activated_at then
    raise exception 'BEFORE_THE_BOUNDARY: that match began at %, before the '
      'boundary at %. The activation covers it already.', v_when, v_act.activated_at;
  end if;

  update matches set discipline_applied = true where id = p_match;

  /* `where one` and not a bare UPDATE: this project runs with safe updates
     on, and an UPDATE without a WHERE is refused by the server -- which is
     how the first run of sim/prospective-start.ts found this. There is
     only ever one row, and now the statement says so. */
  update discipline_activation
     set old_engine_matches = old_engine_matches || p_match,
         note = coalesce(note, '') || format(
           ' | %s excluded as an old-engine match (began %s)', p_match, v_when)
   where one;

  select * into v_act from discipline_activation limit 1;
  return jsonb_build_object(
    'ok', true, 'already', false, 'match', p_match, 'began', v_when,
    'boundary', v_act.activated_at,
    'oldEngineMatches', to_jsonb(v_act.old_engine_matches));
end;
$fn$;

revoke all on function public.exclude_old_engine_match(uuid) from public, anon, authenticated;
grant execute on function public.exclude_old_engine_match(uuid) to service_role;

-- ---------------------------------------------------------------- rollback
--
-- RECONSTRUCTED, NOT CAPTURED, unless .097-bench/before.sql exists beside
-- this file. 097 replaces nothing that existed before it.
--
--   drop function if exists public.exclude_old_engine_match(uuid);
--   alter table public.discipline_activation
--     drop column if exists old_engine_matches;
--
-- As with 096, dropping the record does not un-mark the matches, and
-- nothing should: whether a match was played by the old engine is a fact
-- about the day, not a setting.
