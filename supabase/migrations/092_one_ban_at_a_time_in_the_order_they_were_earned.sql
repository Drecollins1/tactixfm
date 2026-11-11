-- Tactix FM — one ban at a time, in the order they were earned
--
-- NOT APPLIED TO PRODUCTION. Bench only (zmbyehqbmvbooxrhxhkw) until Ola
-- says otherwise. The rollback is at the foot of this file.
--
-- WHAT WAS WRONG, AND IT WAS MINE.
--
-- 091 recorded a player's suspension as two numbers: ban_matches, and one
-- ban_since holding the date of the LATEST sanction imposed on him. A match
-- served a ban only if ban_since was earlier than the match -- which closes
-- the case where a late completion would serve a ban earned after it, and
-- opens another where two bans overlap.
--
--   a one-match ban earned at fixture 2, unserved
--   a three-match ban earned at fixture 4
--   fixture 3 completed LATE, after fixture 4
--
-- The timeline says he misses fixture 3 for the first and fixtures 5, 6 and
-- 7 for the second: four matches. Under 091 his ban_since was fixture 4's
-- date, so fixture 3 served nothing, and he still had a match outstanding
-- after fixture 7 -- a sanction stretched by a fixture that was played and
-- paid for. I reported that as "can delay a sanction by a match but can
-- never shorten one", as though erring long were harmless. It is not
-- approved, and it is not what was approved.
--
-- NO SCALAR FIXES IT. Holding the EARLIEST imposition instead goes wrong the
-- other way: once the first sanction is served the date is stale, and a
-- fixture played before the second offence serves it anyway -- a ban
-- shortened. The two numbers cannot answer "which of his sanctions does this
-- match serve" because they do not know he has more than one.
--
-- SO HE CARRIES HIS SANCTIONS, each with the date it was earned, and every
-- qualifying match serves ONE match of the oldest sanction that had already
-- been earned when that football was played. ban_matches, ban_since and
-- ban_reason stay exactly where they were and mean exactly what they meant,
-- now DERIVED from that list -- so is_suspended, set_lineup,
-- cover_suspensions, the squad screen, Auto-pick and every message are
-- untouched.
--
-- THE APPROVED RULES ARE UNCHANGED. Five yellows is one match, a
-- second-yellow dismissal one, a straight red three; league matches generate
-- and serve, friendlies neither; completed league matches and played
-- abandonments serve, unplayed forfeits do not; the rollover clears
-- everything. Nothing here touches any of that. This is about WHICH match
-- serves WHICH sanction, which no rule had to change to get right.

-- ------------------------------------------------------- what he carries

alter table public.players
  add column if not exists bans jsonb not null default '[]'::jsonb;

comment on column public.players.bans is
  'The sanctions he has still to serve, each {since, matches, why}: the '
  'match_date that imposed it, how many matches of it are left, and why. '
  'Every qualifying match serves one match of the OLDEST sanction already '
  'earned when it was played. ban_matches, ban_since and ban_reason are '
  'derived from this and are what everything else reads. A null since means '
  'earned before this column existed, which serves normally.';

/**
 * THE BACKFILL. A player already carrying a ban keeps it, as one sanction of
 * the length he had left. Its date is whatever ban_since held, which may be
 * null for a row written before 091 -- and a null date serves normally,
 * because the alternative is refusing to serve a ban nobody can date.
 */
update public.players
   set bans = jsonb_build_array(jsonb_build_object(
         'since', ban_since, 'matches', ban_matches, 'why', ban_reason))
 where coalesce(ban_matches, 0) > 0
   and (bans is null or jsonb_array_length(bans) = 0);

-- --------------------------------------------------------- the derivation

/**
 * The three numbers everything else reads, worked out from the list.
 *
 * ONE PLACE, because they are written in two -- when a sanction is imposed
 * and when one is served -- and two copies of this arithmetic is how the
 * total comes to disagree with the list it is a total of.
 *
 * `since` and `why` describe the sanction he is CURRENTLY SERVING: the
 * oldest one still outstanding. That is what a manager is told, and it is
 * the one the next qualifying match will take a match off.
 */
create or replace function public.ban_summary(p_bans jsonb)
returns jsonb
language sql
immutable
set search_path to 'public'
as $fn$
  with live as (
    select e,
           coalesce(nullif(e ->> 'since', '')::timestamptz, '-infinity'::timestamptz) as at
      from jsonb_array_elements(coalesce(p_bans, '[]'::jsonb)) e
     where coalesce((e ->> 'matches')::int, 0) > 0
  )
  select jsonb_build_object(
    'matches', coalesce((select sum((e ->> 'matches')::int) from live), 0),
    'since',   (select e ->> 'since' from live order by at, e ->> 'why' limit 1),
    'why',     (select e ->> 'why'   from live order by at, e ->> 'why' limit 1));
$fn$;

revoke all on function public.ban_summary(jsonb) from public, anon, authenticated;
grant execute on function public.ban_summary(jsonb) to service_role;

-- ------------------------------------------------------- the match itself

/**
 * Serve the bans this match served, then impose the ones it earned.
 *
 * 091's function with its serving pass rewritten. Everything else is
 * unchanged: the order (serve first, impose second, so the match a man was
 * sent off in cannot serve the ban it earned him), the claim that makes it
 * once, the friendly and forfeit rules, the season watermark, and the
 * refusal to guess at a red with no redKind.
 *
 * WHAT ONE MATCH SERVES. One match of the oldest sanction that had already
 * been earned when this football was played. "Oldest" is min(since) rather
 * than the first element, because completions processed out of order append
 * out of date order. A sanction earned after this match was played is not
 * touched -- which is the guarantee 091 bought with ban_since and this keeps.
 *
 * WHAT IT CANNOT DO ANY MORE: leave a sanction partly unserved because a
 * later one arrived first. Each match serves exactly one match of exactly
 * one sanction, so the number served across a season equals the number
 * imposed, whatever order the completions arrive in.
 *
 * WHERE PROCESSING IS OUT OF ORDER, which sanction a given match serves can
 * differ from the in-order answer -- fixture 3 may serve what fixture 3b
 * would have -- because nothing can know at fixture 3's completion what
 * fixture 4 has not yet reported. The COUNT is identical, no match serves a
 * sanction earned after it, and in-order processing gives the timeline
 * exactly. sim/ban-timeline.ts states that timeline by hand and checks all
 * three.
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
      select id, name, coalesce(ban_matches, 0) as total,
             coalesce(bans, '[]'::jsonb) as list, ban_reason, ban_since
        from players
       where club_id in (v_m.home_club_id, v_m.away_club_id)
         and coalesce(ban_matches, 0) > 0
       order by id
       for update
    loop
      v_list := v_srv.list;

      /**
       * A BAN WITH NO LIST BEHIND IT. A row written before this column
       * existed, or set by hand in a test or by somebody at the SQL editor:
       * one sanction of the length he has left, of unknown date, which
       * serves normally. Treating it as nothing to serve would quietly make
       * his suspension permanent.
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
        -- the same courtesy as above, so a hand-set ban is not lost by the
        -- append that follows it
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

-- ------------------------------------------------- the rollover, completed

/**
 * 091's rollover clear, now emptying the list as well.
 *
 * Leaving sanctions in `bans` behind a ban_matches of zero would be a man
 * who is eligible until the next match he plays serves a suspension the
 * rollover had already lifted.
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
         ban_since = null, ban_reason = null, bans = '[]'::jsonb
   where yellows_season <> 0 or ban_matches <> 0
      or ban_since is not null or ban_reason is not null
      or jsonb_array_length(coalesce(bans, '[]'::jsonb)) > 0;

  return jsonb_build_object('ok', true, 'season', p_season,
                            'yellowsCleared', v_yellows, 'bansCleared', v_bans);
end;
$fn$;

revoke all on function public.clear_discipline_at_rollover(uuid) from public, anon, authenticated;
grant execute on function public.clear_discipline_at_rollover(uuid) to service_role;

-- ------------------------------------------------------------ the way back
--
-- The exact pre-change capture is at .092-bench/before.sql if
-- sim/apply-bench-migration.ts recorded one; prefer it. What follows is a
-- RECONSTRUCTION from this repository -- a claim about what should have been
-- there, not evidence of what was.
--
--   re-run 091's apply_match_discipline and clear_discipline_at_rollover,
--   then:
--
--   drop function if exists public.ban_summary(jsonb);
--   alter table public.players drop column if exists bans;
--
-- Dropping the column loses which sanction is which, and a player carrying
-- two overlapping bans goes back to the single ban_since that is the reason
-- this migration exists. ban_matches is unaffected, so nobody's suspension
-- gets shorter or longer by reverting -- only the timing of it.
