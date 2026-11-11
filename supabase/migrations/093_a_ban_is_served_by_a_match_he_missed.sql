-- Tactix FM — a ban is served by a match he missed
--
-- NOT APPLIED TO PRODUCTION. Bench only (zmbyehqbmvbooxrhxhkw) until Ola
-- says otherwise. The rollback is at the foot of this file.
--
-- WHAT 092 STILL GOT WRONG, found by writing the timeline out by hand and
-- then processing the same football in a different order.
--
-- 092 fixed the arithmetic: a man carries his sanctions with the date each
-- was earned, and every qualifying match serves one match of the oldest one
-- already earned. The counts come out right in any order. But it still
-- decremented for EVERY player of either club who had a ban, whether or not
-- he was on the team sheet.
--
-- In the ordinary flow that is invisible, because a man with a ban is
-- covered out before kickoff, so a ban at kickoff means he did not play.
-- Where a completion is delayed it is not invisible at all:
--
--   he is sent off in fixture 2
--   fixture 2's completion is delayed, so he is NOT suspended for fixture 3
--   he plays fixture 3, and is sent off again
--   both completions are then processed
--
-- Under 092, fixture 3 -- which he played, and was sent off in -- served a
-- match of his fixture-2 ban. A suspension he sat out nothing for.
--
-- WHAT A SUSPENSION ACTUALLY IS: football he missed. So the test is now
-- whether he was on that match's team sheet, and the evidence is already on
-- the row. matches.lineup_before holds the eleven and the substitutes each
-- manager had at kickoff -- written by playMatch, read by restore_lineups,
-- and NOT cleared afterwards. A man covered out for a suspension is in
-- neither list; a man who played is in one of them.
--
-- THE APPROVED RULES ARE UNTOUCHED. Five yellows one match, second-yellow
-- one, straight red three; league matches generate and serve, friendlies
-- neither; completed league matches and played abandonments serve, unplayed
-- forfeits do not; the rollover clears everything. This decides WHICH
-- matches count as serving, and the answer is the ones he was not part of --
-- which is what "miss a match" has meant all along.
--
-- A NULL SNAPSHOT SERVES, as it did before. A match with no lineup_before
-- cannot say he played, and refusing to serve on no evidence would make a
-- suspension permanent in any database where the snapshot is missing. Said
-- out loud here because it is the one lenient edge in this file.

-- ------------------------------------------------------ was he involved?

/**
 * Was this man on that match's team sheet?
 *
 * lineup_before is {home:{xi,bench}, away:{xi,bench}} of player ids, as
 * playMatch writes it at kickoff. The bench counts: a substitute was
 * available to play, so that is not a match he missed.
 */
create or replace function public.took_part(p_lineup jsonb, p_side text, p_player uuid)
returns boolean
language sql
immutable
set search_path to 'public'
as $fn$
  select case when p_lineup is null or p_lineup -> p_side is null then false
              else exists (
                select 1
                  from jsonb_array_elements_text(
                         coalesce(p_lineup -> p_side -> 'xi', '[]'::jsonb)
                         || coalesce(p_lineup -> p_side -> 'bench', '[]'::jsonb)) t
                 where t = p_player::text)
         end;
$fn$;

revoke all on function public.took_part(jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.took_part(jsonb, text, uuid) to service_role;

-- ------------------------------------------------------- the match itself

/**
 * Serve the bans this match served, then impose the ones it earned.
 *
 * 092's function with ONE condition added to the serving query: he must not
 * have been on the team sheet. Everything else is 092 unchanged -- the
 * sanction list and its dates, the oldest-first rule, the order (serve
 * first, impose second), the claim that makes it once, the friendly and
 * forfeit rules, the season watermark, and the refusal to guess at a red
 * with no redKind.
 *
 * TWO GUARDS, NOT ONE, AND THEY ANSWER DIFFERENT QUESTIONS.
 *   took_part   -- was this a match he missed? If he played, it serves
 *                  nothing, however the completions arrived.
 *   since       -- had the sanction been earned when this football was
 *                  played? A match played before the offence serves nothing
 *                  of it.
 * Together they make the served count equal the imposed count in any
 * processing order, and make each sanction served by matches he actually
 * sat out.
 *
 * WHAT IS STILL POSSIBLE, and is a consequence of not knowing rather than a
 * rule being broken: if a completion is delayed past the NEXT kickoff, he is
 * still carrying the ban at that kickoff and is covered out of that match
 * too. He then misses more football than the sanction asks for, and no
 * amount of bookkeeping here can prevent it -- at that kickoff nothing has
 * yet told the game the earlier match was played. The scheduler applies
 * discipline on the same tick that finishes a match, and again on the
 * backlog path, so the window is a tick.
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

-- ------------------------------------------------------------ the way back
--
-- The exact pre-change capture is at .093-bench/before.sql if
-- sim/apply-bench-migration.ts recorded one; prefer it. What follows is a
-- RECONSTRUCTION from this repository -- a claim about what should have been
-- there, not evidence of what was.
--
--   re-run 092's apply_match_discipline, then:
--
--   drop function if exists public.took_part(jsonb, text, uuid);
--
-- Reverting brings back the case above: a match a man played can serve his
-- ban when a completion arrives late. Nobody's total gets longer or shorter
-- by reverting -- only which matches are counted as missed.
