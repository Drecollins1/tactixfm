-- 109: a five-yellow group says so
--
-- WHAT THIS IS FOR. The squad screen is to show a player's accumulated
-- bookings, and it must distinguish two things that must never be added
-- together: the FIVE bookings that have already earned a suspension he has
-- not finished serving, and the NEWER bookings counting toward his next
-- five. players.yellows_season holds only the second -- it is a cycle
-- counter, reduced by five the instant a ban is imposed, not a season total
-- -- so the first can only come from the sanction itself.
--
-- AND FOR MOST SANCTIONS IT ALREADY DOES. players.bans holds one entry per
-- sanction, {since, matches, why}, and `why` is 'five-yellows' when the five
-- bookings are the whole of it.
--
-- THE CASE IT CANNOT ANSWER IS A COMBINED ONE. 099's imposing loop writes
-- ONE sanction per match, of the lengths added together, with ONE reason --
-- and the reason is the dismissal's, because a red is set first:
--
--     if r.straight then v_add := 3; v_why := 'straight-red';
--     ...
--     while v_more >= 5 loop v_add := v_add + 1;
--       if v_why is null then v_why := 'five-yellows'; end if; end loop;
--
-- So a man booked for one foul and sent off for another in the same match,
-- whose booking was his fifth, carries {matches: 4, why: 'straight-red'} --
-- three for the red and one for the five. The five bookings are in there and
-- nothing in the record says so. Reading `why` alone would hide them; reading
-- the length would be guessing, because 4 is also what two unrelated
-- sanctions of 3 and 1 look like after one has been served.
--
-- It is reachable by ordinary play, and the cases on the bench and in
-- production today prove nothing about tomorrow's.
--
-- WHAT THIS CHANGES. One integer per sanction, `fives`, counting the
-- five-yellow groups that went into it -- read off the loop that already
-- counts them. Nothing else moves:
--
--   v_add is untouched, so BAN LENGTHS are identical.
--   `since` and `why` are untouched, so ban_summary, the SERVING ORDER and
--     ban_matches/ban_since/ban_reason are identical.
--   the serving pass decrements with jsonb_set on 'matches' alone, so
--     `fives` survives every decrement, and leaves with the entry when the
--     sanction is served in full.
--   no column, no table, no index, no grant: one key inside a jsonb column
--     that already exists, which every reader of it ignores.
--
-- NO BACKFILL, AND NO GUESSING AT HISTORY. Sanctions written before this
-- migration have no `fives`, and nothing here invents one. A reader must
-- treat them as follows, which is what app/squad does:
--
--   fives present          -- authoritative, including 0.
--   absent, why =
--     'five-yellows'       -- the five bookings ARE the sanction, because
--                             099 only reaches that reason when no red was
--                             set. One group, known, shown.
--   absent, any other why  -- the sanction may or may not contain a group,
--                             and the record cannot say. NOT shown, and not
--                             inferred from its remaining length.
--
-- That third case is a real gap in the historical record, for as long as any
-- pre-109 sanction is still unserved. It closes by itself -- the rollover
-- empties `bans`, and every sanction imposed after this migration carries the
-- count -- but it is a gap today and the screen says nothing rather than
-- guessing.
--
-- NOT APPLIED TO PRODUCTION. Bench only (zmbyehqbmvbooxrhxhkw) until Ola
-- says otherwise. The rollback is at the foot of this file.
--
-- BASED ON 099 AS DEPLOYED. The body below is
-- 099_a_card_belongs_to_the_man_who_played.sql with four lines added and one
-- extended; `git diff` of the two files is the whole of the change, and the
-- transfer attribution 099 fixed -- the team sheet asked before the current
-- club -- is carried through untouched.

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
  v_fives    integer;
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
    /**
     * THE MAN WHO PLAYED IT, NOT THE MAN ON THE PAYROLL NOW.
     *
     * This resolved the squad by the player's CURRENT club, and the pass
     * runs on a tick AFTER the whistle. A transfer landing in that gap --
     * seconds to a minute, and managers trade between rounds -- moved him
     * out of both clubs, so this check failed and the "continue" below
     * dropped his card on the floor. No error, no alert, no record: a
     * dismissal simply never happened. On 12 November a swap went through
     * 142 minutes after a booking, which is the only reason it has not
     * already cost somebody a red card.
     *
     * The team sheet is the evidence of who played, it is written at
     * kickoff, and nothing ever clears it. So ask it first.
     *
     * THE CLUB TEST IS KEPT, not replaced, and that is deliberate: this
     * condition is a strict superset of the one it replaces, so no card
     * that is attributed today can stop being attributed. It only adds
     * back the men the old test lost. A fixture with no sheet at all --
     * anything older than lineup_before, a forfeit never played -- still
     * resolves exactly as it did before.
     */
    perform 1 from players p
      where p.id = r.pid
        and (took_part(v_m.lineup_before, 'home', r.pid)
          or took_part(v_m.lineup_before, 'away', r.pid)
          or p.club_id in (v_m.home_club_id, v_m.away_club_id));
    if not found then continue; end if;

    v_add := 0;
    v_why := null;
    v_fives := 0;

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
      v_fives := v_fives + 1;   -- 109: and say how many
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
        'since', v_when, 'matches', v_add, 'why', v_why,
        /* 109: HOW MANY FIVE-YELLOW GROUPS ARE IN THIS SANCTION, which
           `why` cannot say when a dismissal set the reason first. Always
           written, including 0, so that its ABSENCE means a pre-109
           sanction rather than a sanction with no group in it. */
        'fives', v_fives));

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

-- ---------------------------------------------------------------------
-- THE ROLLBACK
--
-- Re-apply 099_a_card_belongs_to_the_man_who_played.sql, which is what
-- production is running today and is in this repository unchanged:
--
--   psql -f supabase/migrations/099_a_card_belongs_to_the_man_who_played.sql
--
-- CREATE OR REPLACE does not touch ownership or privileges, and the two
-- grant lines above are the same two 099 carries, so the body is the only
-- thing that moves in either direction.
--
-- WHAT A ROLLBACK LEAVES BEHIND, and it is harmless. Sanctions imposed while
-- 109 was in force keep their `fives` key: it is one integer inside a jsonb
-- array, every function that reads `bans` reads named keys only, and
-- ban_summary is `immutable` over {since, matches, why}. Those entries serve
-- and expire exactly as any other. There is nothing to undo in the data, and
-- no statement here writes any.
--
-- THE SCREEN AFTER A ROLLBACK. app/squad reads `fives` where it is present
-- and falls back to `why` where it is not, so a rolled-back database shows
-- the groups of the sanctions that have one recorded and stays silent about
-- the rest. The display degrades; it does not become wrong.

-- ---------------------------------------------------------------------
-- AND THE COLUMN SAYS SO TOO. 092 described {since, matches, why}; this is
-- the same sentence with the fourth key in it. A comment changes nothing
-- that runs.

comment on column public.players.bans is
  'The sanctions he has still to serve, each {since, matches, why, fives}: '
  'the match_date that imposed it, how many matches of it are left, why, '
  'and how many five-yellow groups went into it. Every qualifying match '
  'serves one match of the OLDEST sanction already earned when it was '
  'played. ban_matches, ban_since and ban_reason are derived from this and '
  'are what everything else reads. A null since means earned before this '
  'column existed, which serves normally. An ABSENT fives means a sanction '
  'imposed before 109, whose five-yellow component is not recorded and must '
  'not be inferred from its length.';
