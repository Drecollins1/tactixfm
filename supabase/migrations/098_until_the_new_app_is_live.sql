-- ============================================================================
-- 098  NOTHING IS DISCIPLINED UNTIL THE NEW APPLICATION IS CONFIRMED LIVE
-- ============================================================================
--
-- THE RACE THIS CLOSES. The release draws its boundary
-- (activate_discipline) while the PREVIOUS application is still running,
-- and deploys a few minutes later. In those minutes the old scheduler can
-- still start and finish a fixture -- played by the old engine, with no
-- pre-kickoff cover and no kickoff gate -- and the first tick of the new
-- code would discipline it as though it had been played properly. That
-- tick comes within a minute of the deployment, so a person reading a list
-- and excluding the match by hand cannot win the race; and excluding it
-- after the fact is not an answer, because by then real players are
-- suspended and nothing may quietly un-suspend them.
--
-- WHAT THIS CHANGES. The discipline pass does nothing while a boundary
-- exists and the application has not been confirmed live. The release
-- therefore reads:
--
--   activate_discipline()        the boundary, before the deploy
--   ... deploy ...               the new code goes live; its ticks run,
--                                but discipline is inert and the kickoff
--                                gate holds anything unsettled, which is
--                                the safe direction
--   exclude_old_engine_match()   any fixture the old engine played in the
--                                gap, excluded calmly, by name
--   confirm_app_live()           and only now does discipline begin
--
-- Nothing has to be fast, and nothing is reversed.
--
-- A PROJECT THAT HAS NEVER BEEN ACTIVATED is unaffected: no activation
-- row, no guard, exactly the behaviour every bench suite already proves.
--
-- AND THE WINDOW IS NOW ENFORCED, not merely asked for. activate_discipline
-- refuses unless the window is genuinely clear: nothing being played,
-- nothing already past its kickoff time and waiting for the old scheduler
-- to start it, and a stated number of minutes before the next kickoff.
-- Those three together are what make the gap empty in the ordinary case;
-- the confirmation above is what makes it safe when they are not.
--
-- BENCH ONLY SO FAR. Not applied to production.
-- ============================================================================

alter table public.discipline_activation
  add column if not exists app_live_at timestamp with time zone;

comment on column public.discipline_activation.app_live_at is
  'When the new application was confirmed live and discipline was allowed '
  'to begin. Null means the boundary has been drawn but the pass is still '
  'inert: the deployment has not been confirmed, or an old-engine match '
  'has not been dealt with yet.';

-- --------------------------------------------- the boundary, with teeth

/* the no-argument form is replaced by one that takes the margin */
drop function if exists public.activate_discipline();

/**
 * Draw the line, once, and write down where it was drawn.
 *
 * p_clear_minutes is how long the window must still have in it before the
 * next kickoff. The release uses the default. Nothing stops you passing a
 * smaller number, and the record says which was used.
 */
create or replace function public.activate_discipline(p_clear_minutes integer default 45)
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
  v_next    timestamp with time zone;
  v_mins    numeric;
  v_row     discipline_activation%rowtype;
begin
  -- ALREADY DONE is the ordinary answer to a retry, not an error
  select * into v_row from discipline_activation limit 1;
  if found then
    return jsonb_build_object(
      'ok', true, 'already', true,
      'activatedAt', v_row.activated_at,
      'appLiveAt', v_row.app_live_at,
      'matchesExcluded', v_row.matches_excluded,
      'newestExcluded', v_row.newest_excluded,
      'oldEngineMatches', to_jsonb(v_row.old_engine_matches),
      'note', v_row.note);
  end if;

  /**
   * A SETTLED, MATCH-FREE WINDOW.
   *
   * A match that is live or in_progress has started under the old rules
   * and has not finished. Excluding it would be wrong -- it is still being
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

  /**
   * AND NOTHING ALREADY DUE.
   *
   * A scheduled fixture whose kickoff time has passed will be started by
   * the scheduler within the minute -- and in the gap before the
   * deployment that scheduler is the OLD one, so the fixture would be
   * played by the old engine. This is the condition that keeps the gap
   * empty rather than merely hoping it is.
   */
  select count(*) into v_due from matches
   where status = 'scheduled' and match_date <= now();
  if v_due > 0 then
    raise exception 'FIXTURES_ALREADY_DUE: % fixture(s) are past their kickoff '
      'time and will be started within the minute. Let them play, then '
      'activate in the next gap.', v_due;
  end if;

  /**
   * AND ROOM TO FINISH THE RELEASE IN.
   *
   * The activation is one statement and the deployment is a few minutes,
   * but the margin is what guarantees no fixture can start between them.
   */
  select min(match_date) into v_next from matches
   where status = 'scheduled' and match_date > now();
  v_mins := extract(epoch from (v_next - now())) / 60;
  if v_next is not null and v_mins < greatest(coalesce(p_clear_minutes, 45), 0) then
    raise exception 'NOT_ENOUGH_CLEAR_TIME: the next kickoff is in % minute(s), '
      'and % were asked for. Activate in the next gap.',
      round(v_mins), greatest(coalesce(p_clear_minutes, 45), 0);
  end if;

  v_at := now();

  /**
   * EVERY MATCH THAT IS NOT STILL TO BE PLAYED.
   *
   * status <> 'scheduled' rather than = 'completed', so an abandoned or
   * awarded fixture is history too. A SCHEDULED fixture is never touched:
   * it has not been played, so it will be played under the new rules and
   * every card in it will count. That is the first football the policy
   * applies to.
   */
  select max(coalesce(match_date, started_at)) into v_newest
    from matches where status <> 'scheduled';

  update matches set discipline_applied = true
   where discipline_applied = false
     and status <> 'scheduled';
  get diagnostics v_n = row_count;

  -- and nobody should be carrying anything yet: if anybody is, say so in
  -- the record rather than silently
  select count(*) into v_carry from players
   where coalesce(ban_matches, 0) > 0 or coalesce(yellows_season, 0) > 0;

  insert into discipline_activation
    (one, activated_at, matches_excluded, newest_excluded, note)
  values (true, v_at, v_n, v_newest,
    format('next kickoff %s (%s minutes clear, %s asked for); %s player(s) '
           'were already carrying a ban or a yellow at activation',
           coalesce(v_next::text, 'none scheduled'), coalesce(round(v_mins)::text, '-'),
           greatest(coalesce(p_clear_minutes, 45), 0), v_carry));

  return jsonb_build_object(
    'ok', true, 'already', false,
    'activatedAt', v_at,
    'matchesExcluded', v_n,
    'newestExcluded', v_newest,
    'nextKickoff', v_next,
    'minutesClear', round(v_mins),
    'playersCarryingAtActivation', v_carry,
    'appLiveAt', null,
    'next', 'deploy, exclude any old-engine match, then confirm_app_live()');
end;
$fn$;

revoke all on function public.activate_discipline(integer) from public, anon, authenticated;
grant execute on function public.activate_discipline(integer) to service_role;

-- ------------------------------------------- and discipline may now begin

/**
 * The new application is live and anything the old engine played in the
 * gap has been dealt with: let the discipline pass start.
 *
 * It REFUSES while a match that started after the boundary has not been
 * through discipline, and names them -- because in the ordinary release
 * those are exactly the old-engine matches, and confirming would hand
 * them to the first tick. p_outstanding_ok is the deliberate way past
 * that, for the case where the deployment was late enough that the new
 * code itself played a fixture: those ARE post-activation matches and
 * their cards count. It is recorded either way.
 */
create or replace function public.confirm_app_live(p_outstanding_ok boolean default false)
returns jsonb
language plpgsql
set search_path to 'public'
as $fn$
declare
  v_act  discipline_activation%rowtype;
  v_out  jsonb;
  v_n    integer;
begin
  select * into v_act from discipline_activation limit 1;
  if not found then
    raise exception 'ACTIVATION_FIRST: there is no boundary yet. Run '
      'activate_discipline() before confirming anything.';
  end if;

  if v_act.app_live_at is not null then
    return jsonb_build_object('ok', true, 'already', true,
      'appLiveAt', v_act.app_live_at, 'activatedAt', v_act.activated_at);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'match', m.id, 'status', m.status,
           'began', coalesce(m.started_at, m.match_date))
         order by coalesce(m.started_at, m.match_date)), '[]'::jsonb),
         count(*)
    into v_out, v_n
    from matches m
   where m.status <> 'scheduled'
     and m.discipline_applied = false
     and coalesce(m.started_at, m.match_date) >= v_act.activated_at;

  if v_n > 0 and not coalesce(p_outstanding_ok, false) then
    raise exception 'OLD_ENGINE_MATCHES_OUTSTANDING: % match(es) started after '
      'the boundary and have not been through discipline: %. Exclude the ones '
      'the old engine played with exclude_old_engine_match(), or call '
      'confirm_app_live(true) to accept that the rest will be disciplined.',
      v_n, v_out;
  end if;

  update discipline_activation
     set app_live_at = now(),
         note = coalesce(note, '') || format(
           ' | app confirmed live with %s post-boundary match(es) outstanding', v_n)
   where one;

  select * into v_act from discipline_activation limit 1;
  return jsonb_build_object('ok', true, 'already', false,
    'appLiveAt', v_act.app_live_at,
    'activatedAt', v_act.activated_at,
    'outstandingAccepted', v_n,
    'outstanding', v_out);
end;
$fn$;

revoke all on function public.confirm_app_live(boolean) from public, anon, authenticated;
grant execute on function public.confirm_app_live(boolean) to service_role;

-- ----------------------------- the two passes, with the guard in front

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
  v_detail   jsonb := '[]'::jsonb;
  v_bans     jsonb := '[]'::jsonb;
  v_unknown  integer := 0;
  v_srv      record;
  r          record;
  v_add      integer;
  v_more     integer;
  v_why      text;
  v_list     jsonb;
  v_sum      jsonb;
  v_i        integer;
  v_idx      integer;
  v_at       timestamp with time zone;
  v_best     timestamp with time zone;
  v_left     integer;
begin
  /**
   * THE RELEASE HAS DRAWN ITS BOUNDARY BUT THE NEW APPLICATION IS NOT
   * CONFIRMED LIVE YET, SO THERE IS NOTHING TO DO HERE (098).
   *
   * Between the boundary and the deployment the previous application is
   * still running, and it can still start and finish a fixture -- played
   * by the old engine, with no pre-kickoff cover and no kickoff gate. The
   * moment the new code arrives, its first tick would discipline that
   * match as though it had been played under the new rules, and it would
   * do it within the minute: long before anybody could look at a list and
   * exclude it by hand. Excluding it afterwards is no answer, because by
   * then real players are suspended.
   *
   * So the pass does nothing at all until confirm_app_live() has been
   * called, which the release runs AFTER the deployment is live and AFTER
   * any old-engine match has been excluded. The race is removed rather
   * than outrun.
   *
   * NO BOUNDARY, NO GUARD: a project that has never been activated -- the
   * bench, and anything before the release -- behaves exactly as before.
   */
  if exists (select 1 from discipline_activation where app_live_at is null) then
    return jsonb_build_object('ok', true, 'skipped', 'AWAITING_APP_CONFIRMATION');
  end if;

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

  -- when this football was played, which is what dates everything below
  v_when := coalesce(v_m.match_date, v_m.started_at, now());

  /**
   * THE ORDERED SQUAD LOCK, AND WHAT IT IS FOR.
   *
   * Everything below reads a player's row and then writes it back. The
   * match row is already locked above, so the SAME fixture cannot be
   * processed twice -- but TWO DIFFERENT fixtures of the same club both
   * touch the same players, and nothing above this line says in which
   * order they take those rows.
   *
   * Two faults follow from that, and this one statement closes both.
   *
   *   1. A BLIND WRITE OF THE YELLOWS. Further down, a dismissal for a
   *      second yellow adds no card of its own, so it reaches
   *        select yellows_season into v_more ...
   *        while v_more >= 5 loop ... end loop;
   *        update players set yellows_season = v_more
   *      without having taken the row first. A second fixture committing
   *      a yellow between that read and that write would have it
   *      overwritten -- not a sanction lost, but a fifth yellow lost, and
   *      so a ban that arrives a match late. Every other read before a
   *      write in this function is already "for update"; that one was not.
   *
   *   2. THE ORDER THE ROWS ARE TAKEN IN. The serving loop takes them in
   *      id order; the imposing loop takes them in whatever order the
   *      commentary grouped them. Two callers sharing a club could
   *      therefore want each other's rows and deadlock. A deadlock here
   *      loses nothing -- the claim above rolls back with the rest of the
   *      transaction and the next tick does the work -- but it costs an
   *      alert and a late suspension for no reason.
   *
   * One statement, every player of both clubs, in id order, before any of
   * them is read. Taken in one global order by every caller, so two
   * callers that share a club queue instead of racing; and taken BEFORE
   * the reads, so at READ COMMITTED the statements that follow see what
   * the caller ahead committed rather than a stale snapshot of it.
   *
   * It is the two squads rather than only the players about to change,
   * because which players change is not known until the rows have been
   * read -- and a lock taken after the read is no lock at all.
   */
  perform id from players
   where club_id in (v_m.home_club_id, v_m.away_club_id)
   order by id
     for update;

  -- ----------------------------------------------------------- serving
  -- An unplayed forfeit is not football missed, so it serves nothing.
  if v_m.forfeit is null then
    for v_srv in
      select p.id, p.name, coalesce(p.ban_matches, 0) as total,
             coalesce(p.bans, '[]'::jsonb) as list, p.ban_reason, p.ban_since
        from players p
       where p.club_id in (v_m.home_club_id, v_m.away_club_id)
         and coalesce(p.ban_matches, 0) > 0
         -- A MATCH HE MISSED. If he was on the sheet he played it, and a
         -- match he played serves nothing. (093)
         and not took_part(
               v_m.lineup_before,
               case when p.club_id = v_m.home_club_id then 'home' else 'away' end,
               p.id)
       order by p.id
       for update
    loop
      v_list := v_srv.list;

      /**
       * A BAN WITH NO LIST BEHIND IT. A row written before 092, or set by
       * hand in a test or at the SQL editor: one sanction of the length he
       * has left, of unknown date, which serves normally. Treating it as
       * nothing to serve would quietly make his suspension permanent.
       */
      if jsonb_array_length(v_list) = 0 then
        v_list := jsonb_build_array(jsonb_build_object(
          'since', v_srv.ban_since, 'matches', v_srv.total, 'why', v_srv.ban_reason));
      end if;

      -- the OLDEST sanction already earned when this match was played
      v_idx := null;
      v_best := null;
      for v_i in 0 .. jsonb_array_length(v_list) - 1 loop
        v_at := coalesce(nullif(v_list -> v_i ->> 'since', '')::timestamptz,
                         '-infinity'::timestamptz);
        if coalesce((v_list -> v_i ->> 'matches')::int, 0) > 0
           and v_at < v_when
           and (v_best is null or v_at < v_best) then
          v_best := v_at;
          v_idx := v_i;
        end if;
      end loop;

      -- every sanction he carries was earned after this match was played
      if v_idx is null then continue; end if;

      v_why  := v_list -> v_idx ->> 'why';
      v_left := (v_list -> v_idx ->> 'matches')::int - 1;
      if v_left <= 0 then
        v_list := v_list - v_idx;      -- served in full; it leaves the list
      else
        v_list := jsonb_set(v_list, array[v_idx::text, 'matches'], to_jsonb(v_left));
      end if;

      v_sum := ban_summary(v_list);
      update players
         set bans        = v_list,
             ban_matches = (v_sum ->> 'matches')::int,
             ban_since   = nullif(v_sum ->> 'since', '')::timestamptz,
             ban_reason  = v_sum ->> 'why'
       where id = v_srv.id;

      v_served := v_served + 1;
      v_detail := v_detail || jsonb_build_object(
        'player', v_srv.id, 'name', v_srv.name, 'why', v_why,
        'earned', case when v_best = '-infinity'::timestamptz then null else v_best end,
        'left', (v_sum ->> 'matches')::int);
    end loop;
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
      /* ONE SANCTION PER MATCH, dated by it. A dismissal that also carries
         him through five yellows is one sanction of the two lengths added:
         it was earned in one match, so there is one date and nothing to
         order. */
      select coalesce(bans, '[]'::jsonb) into v_list from players where id = r.pid for update;
      if jsonb_array_length(v_list) = 0 then
        select case when coalesce(ban_matches, 0) > 0
                    then jsonb_build_array(jsonb_build_object(
                           'since', ban_since, 'matches', ban_matches, 'why', ban_reason))
                    else '[]'::jsonb end
          into v_list from players where id = r.pid;
      end if;
      v_list := v_list || jsonb_build_array(jsonb_build_object(
        'since', v_when, 'matches', v_add, 'why', v_why));

      v_sum := ban_summary(v_list);
      update players
         set bans        = v_list,
             ban_matches = (v_sum ->> 'matches')::int,
             ban_since   = nullif(v_sum ->> 'since', '')::timestamptz,
             ban_reason  = v_sum ->> 'why'
       where id = r.pid;

      v_bans := v_bans || jsonb_build_object(
        'player', r.pid, 'matches', v_add, 'why', v_why, 'earned', v_when);
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true, 'match', p_match, 'played', v_when,
    'served', v_served, 'servedDetail', v_detail,
    'banned', v_bans, 'unknownReds', v_unknown);
end;
$fn$;

revoke all on function public.apply_match_discipline(uuid) from public, anon, authenticated;
grant execute on function public.apply_match_discipline(uuid) to service_role;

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
  /**
   * THE RELEASE HAS DRAWN ITS BOUNDARY BUT THE NEW APPLICATION IS NOT
   * CONFIRMED LIVE YET, SO THERE IS NOTHING TO DO HERE (098).
   *
   * Between the boundary and the deployment the previous application is
   * still running, and it can still start and finish a fixture -- played
   * by the old engine, with no pre-kickoff cover and no kickoff gate. The
   * moment the new code arrives, its first tick would discipline that
   * match as though it had been played under the new rules, and it would
   * do it within the minute: long before anybody could look at a list and
   * exclude it by hand. Excluding it afterwards is no answer, because by
   * then real players are suspended.
   *
   * So the pass does nothing at all until confirm_app_live() has been
   * called, which the release runs AFTER the deployment is live and AFTER
   * any old-engine match has been excluded. The race is removed rather
   * than outrun.
   *
   * NO BOUNDARY, NO GUARD: a project that has never been activated -- the
   * bench, and anything before the release -- behaves exactly as before.
   */
  if exists (select 1 from discipline_activation where app_live_at is null) then
    return jsonb_build_object('ok', true, 'processed', 0,
                              'skipped', 'AWAITING_APP_CONFIRMATION');
  end if;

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

-- ---------------------------------------------------------------- rollback
--
-- RECONSTRUCTED, NOT CAPTURED, unless .098-bench/before.sql exists beside
-- this file.
--
-- To undo this and nothing else:
--
--   * re-run 094's apply_match_discipline and 091's apply_due_discipline,
--     which are these two without the confirmation guard;
--   * drop function if exists public.confirm_app_live(boolean);
--   * drop function if exists public.activate_discipline(integer);
--     and re-create 096's no-argument activate_discipline(), which is this
--     one without the two window guards and the margin;
--   * alter table public.discipline_activation drop column if exists app_live_at;
--
-- Nothing here touches a match row or a player row.
