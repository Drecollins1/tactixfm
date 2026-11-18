-- live-apply-match-discipline.sql
--
-- apply_match_discipline(uuid) AS IT IS INSTALLED ON PRODUCTION, read from
-- the Supabase SQL editor on 18 November 2026 and exported as CSV, then
-- parsed rather than retyped. The row carried its own md5 and it matched the
-- definition beside it.
--
-- WHY IT IS HERE. 099 replaces this function, so the question "does the bug
-- reproduce" has to be asked of the body production is actually running, not
-- of the migration file that is believed to match it. They do match -- the
-- code between the dollar quotes is byte identical to migration 098's -- and
-- this file is the evidence of that, kept so the harness can install the
-- production text itself.
--
-- It is also the ROLLBACK. Running this file restores the pre-099 function;
-- CREATE OR REPLACE leaves ownership and grants untouched, so nothing about
-- permissions needs restoring with it.
--
--   owner     postgres
--   security  SECURITY INVOKER, search_path=public
--   acl       {postgres=X/postgres,service_role=X/postgres}  (not default)
--   EXECUTE   anon false, authenticated false, service_role true
--   captured  definition 2026-11-18T12:58 UTC, permissions 13:22 UTC,
--             cluster 7642734024280108049, bench marker absent -- production.
--             Both readings carry the same definition md5
--             2818918b174b179e492f3b968450475a, so the body did not move
--             between them.
--
-- BECAUSE OF THOSE PERMISSIONS, THIS FILE IS THE WHOLE ROLLBACK. 099's
-- revoke names PUBLIC, anon and authenticated, none of which holds EXECUTE
-- here, and its grant names service_role, which already has it. Both are
-- no-ops against this state, and CREATE OR REPLACE leaves ownership and
-- privileges alone.

CREATE OR REPLACE FUNCTION public.apply_match_discipline(p_match uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
$function$
