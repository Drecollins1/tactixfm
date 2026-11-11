-- 086_a_match_that_stopped.sql
--
-- Tactix FM: a match that was abandoned after football had been played
-- (chat 60). Builds on 085, which handles the other case -- a fixture that
-- could not start at all.
--
-- NOT APPLIED ANYWHERE YET. Prepared for review with the match policy.
--
-- 085 AND THIS FILE ARE TWO DIFFERENT EVENTS, and Ola asked for them to be
-- specified apart:
--
--   085  PRE-MATCH FORFEIT. A side cannot field seven eligible men at
--        kickoff. No football exists. 3-0, and nothing else happens: no
--        statistics, no fatigue, no injury rolls, no coins.
--
--   086  ABANDONMENT IN PLAY. Eleven men started, sendings-off took a side
--        below seven in the 63rd minute. SIXTY-THREE MINUTES OF FOOTBALL
--        EXIST, and they are not undone: the goals were scored, the legs
--        did the running. So the played score, the player statistics and
--        the fatigue all stand, and only the RESULT is awarded.
--
-- THE PLAYED SCORE AND THE AWARDED SCORE ARE DIFFERENT NUMBERS, and the
-- whole design turns on keeping them apart:
--
--   matches.home_score / away_score   what happened on the pitch. Written
--                                     by the engine. Never overwritten.
--   matches.awarded_home / away       what the league table is given.
--                                     Null for an ordinary match.
--
-- Which is also the structural answer to "awarded goals must not become
-- player goals or assists". apply_match_fatigue() credits goals and assists
-- by reading matches.commentary -- the engine's own events. An awarded goal
-- has no event, no scorer and no assister, because it was never kicked. It
-- cannot reach a player's record even by accident, and no rule enforces
-- that: there is simply nothing there to credit.

-- ---------------------------------------------------------------- columns

alter table public.matches
  add column if not exists abandoned jsonb,
  add column if not exists awarded_home integer,
  add column if not exists awarded_away integer;

alter table public.match_archive
  add column if not exists abandoned_minute integer,
  add column if not exists awarded_home integer,
  add column if not exists awarded_away integer;

comment on column public.matches.abandoned is
  'the referee stopping it: { minute, side, men: { home, away } }. Null for a match that finished.';
comment on column public.matches.awarded_home is
  'the score given to the league table, which may differ from the score played. Null for an ordinary match.';

-- ------------------------------------------------------------- the award
--
-- ONE DEFINITION, read by the engine write-back, by finish_matches() and by
-- the pages, so the three can never disagree about what a match was given.
--
-- Ola's rule, chat 60: "preserve the played score if the non-offending side
-- leads by at least three goals; otherwise award 3-0." A club two goals up
-- does not get a better result out of its opponent's collapse, and a club
-- five up is not robbed of four goals. The test is the LEAD, and nothing
-- else:
--
--   played 5-0, away cannot continue  ->  5-0 stands   (lead 5)
--   played 5-2, away cannot continue  ->  5-2 stands   (lead 3, exactly)
--   played 4-1, away cannot continue  ->  4-1 stands   (lead 3, exactly)
--   played 3-0, away cannot continue  ->  3-0 stands   (lead 3; same thing)
--   played 2-1, away cannot continue  ->  3-0 awarded  (lead 1)
--   played 0-2, away cannot continue  ->  3-0 awarded  (lead -2)
--   both cannot continue              ->  0-0, and not a draw
--
-- THIS IS THE SAME FUNCTION IT WAS, WRITTEN HONESTLY. It compared
-- row(goal difference, goals scored) against row(3, 3), which read as a
-- tie-break and invited the question of what happens when the difference is
-- three but fewer than three were scored. It cannot happen: a lead of three
-- or more with a non-negative goals-against means at least three were
-- scored, so the second clause never decided anything. sim/abandoned.ts
-- compares both forms across every score from 0-0 to 7-7.

create or replace function public.awarded_from(
  p_side text, p_home integer, p_away integer
) returns integer[]
language sql
immutable
set search_path = public
as $$
  select case
    -- neither side could carry on: nil-nil, labelled, no points to anyone
    when p_side = 'both' then array[0, 0]

    -- home could not carry on, so away is the side that gets the result
    when p_side = 'home' then
      case when coalesce(p_away, 0) - coalesce(p_home, 0) >= 3
           then array[coalesce(p_home, 0), coalesce(p_away, 0)]
           else array[0, 3]
      end

    -- away could not carry on
    when p_side = 'away' then
      case when coalesce(p_home, 0) - coalesce(p_away, 0) >= 3
           then array[coalesce(p_home, 0), coalesce(p_away, 0)]
           else array[3, 0]
      end
  end;
$$;

comment on function public.awarded_from(text, integer, integer) is
  'the score a forfeited or abandoned fixture is given: 3-0 against the side that could not play, or the played score where that was already at least as good on goal difference then goals scored';

grant execute on function public.awarded_from(text, integer, integer)
  to anon, authenticated, service_role;

-- ------------------------------------------------- the engine's write-back
--
-- save_advance() is the one writer of a live match's minutes, and its guard
-- is the reason the abandonment goes through it rather than beside it:
--
--   select ... for update, then a check that engine_state's fromMinute and
--   event count are STILL the ones the caller started from
--
-- Two watching browsers and the scheduler all play the same minutes at the
-- same moment; exactly one of them holds a state that matches, so exactly
-- one writes and the others return false. Putting the abandonment in the
-- same statement makes it impossible for the stopping of the match to be
-- recorded twice, or to be recorded by a caller whose minutes were thrown
-- away. "Applied once, including after retries" is not a second mechanism
-- bolted on; it is this one.
--
-- WHAT IT DOES NOT DO IS COMPLETE THE MATCH. It sets full_time_at = now()
-- and leaves the row live with stats_applied false, so the ordinary ending
-- machinery -- restore_lineups, apply_match_fatigue, finish_matches -- runs
-- on it on the very next tick, exactly as it does for a match that reached
-- ninety minutes. One completion path, not two. Two is how a squad gets
-- tired twice.
--
-- The argument list grows by one, which create-or-replace cannot do, so the
-- old signature is dropped. p_abandoned defaults to null, so a caller
-- passing the eleven original named arguments still works -- which matters
-- for the minute during a deploy when old code is still being served.

drop function if exists public.save_advance(
  uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb,
  timestamptz, integer, integer);

create or replace function public.save_advance(
  p_match uuid, p_from integer, p_count integer, p_home integer, p_away integer,
  p_commentary jsonb, p_stats jsonb, p_state jsonb,
  p_full_time_at timestamp with time zone, p_pause_minute integer,
  p_pause_seconds integer,
  p_abandoned jsonb default null
)
returns boolean
language plpgsql
set search_path to 'public'
as $function$
declare
  v_m     matches%rowtype;
  v_side  text;
  v_award integer[];
begin
  select * into v_m from matches where id = p_match for update;
  if not found or v_m.status <> 'live' then return false; end if;
  if v_m.paused_until is not null then return false; end if;
  if (v_m.engine_state ->> 'fromMinute') is distinct from p_from::text
     or jsonb_array_length(coalesce(v_m.engine_state -> 'events', '[]'::jsonb)) <> p_count then
    return false;
  end if;

  -- ALREADY STOPPED. The engine carries the abandonment forward in its own
  -- state and replays it, so a second caller can arrive holding a matching
  -- state and the same abandonment. The row keeps the first one: the minute
  -- a match was abandoned in is a fact, and a retry must not move it.
  if p_abandoned is not null and v_m.abandoned is null then
    v_side  := p_abandoned ->> 'side';
    if v_side is null or v_side not in ('home', 'away', 'both') then
      raise exception 'BAD_ABANDONMENT: side was %', coalesce(v_side, 'null');
    end if;
    v_award := awarded_from(v_side, p_home, p_away);
  end if;

  update matches
     set home_score   = p_home,
         away_score   = p_away,
         commentary   = p_commentary,
         match_stats  = p_stats,
         engine_state = p_state,
         abandoned    = coalesce(matches.abandoned, p_abandoned),
         forfeit      = coalesce(matches.forfeit, v_side),
         awarded_home = coalesce(matches.awarded_home, v_award[1]),
         awarded_away = coalesce(matches.awarded_away, v_award[2]),
         -- a stopped match has reached its end, so the ordinary finishing
         -- pass picks it up on the next tick
         full_time_at = case
           when v_side is not null then now()
           else coalesce(p_full_time_at, full_time_at)
         end
   where id = p_match;

  -- NO HALF-TIME BREAK FOR A MATCH THAT HAS JUST BEEN STOPPED. The engine
  -- suppresses events after the abandonment, so there is usually no
  -- stoppage to pause at; this makes sure of it, because a thirty-second
  -- break in a match nobody is going to play again would hold the fixture
  -- open and, on a Sunday, hold up the rollover behind it.
  if p_abandoned is null
     and p_pause_minute is not null
     and (coalesce(v_m.pause_requests -> 'waiting', '{}'::jsonb) <> '{}'::jsonb
          or coalesce(v_m.pause_requests -> 'atHalfTime', '{}'::jsonb) <> '{}'::jsonb) then
    perform pause_now(p_match, p_pause_minute, p_pause_seconds);
  end if;

  return true;
end;
$function$;

revoke all on function public.save_advance(uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb, timestamptz, integer, integer, jsonb) from public, anon, authenticated;
grant execute on function public.save_advance(uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb, timestamptz, integer, integer, jsonb) to service_role;

-- ---------------------------------------------------- finishing the match
--
-- The same function that ends an ordinary match ends an abandoned one, so
-- there is one place where a result reaches the league table and one claim
-- protecting it: `status = 'live' and stats_applied = false`, flipped to
-- true in the same statement that reads the row. The scheduler may run this
-- twice over, and the second pass finds nothing.
--
-- Three things change for a forfeited fixture, and nothing changes for any
-- other:
--
--   1. the table is given awarded_home/away instead of the played score
--   2. a double forfeit increments `forfeited`, never won, drawn or lost,
--      and adds no goals and no points -- so it cannot be read as a draw,
--      while played = won + drawn + lost + forfeited still holds
--   3. no coins. The result was awarded rather than earned.
--
-- POINT 3 IS A DECISION, NOT A DERIVATION. Ola's rule says an unplayed
-- fixture pays no match-result coins; this extends it to the awarded result
-- of an abandoned one, which means the club that turned up and was given
-- 3-0 gets its three points and no money. The alternative -- paying the
-- non-offending club as for a win -- is one line here. It needs his word.

create or replace function public.finish_matches()
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_n integer;
begin
  with done as (
    update matches
       set status = 'completed', stats_applied = true
     where status = 'live'
       and stats_applied = false
       and (full_time_at is null or full_time_at <= now())
    returning league_id, home_club_id, away_club_id,
              home_score, away_score, forfeit, awarded_home, awarded_away
  ),
  sides as (
    -- THE TABLE READS THE AWARDED SCORE where there is one. coalesce, not a
    -- branch: awarded_home is null on every ordinary match, so this is the
    -- played score for all of them and the arithmetic below is untouched.
    select league_id, home_club_id as club_id,
           coalesce(awarded_home, home_score) as gf,
           coalesce(awarded_away, away_score) as ga,
           forfeit
      from done
    union all
    select league_id, away_club_id,
           coalesce(awarded_away, away_score),
           coalesce(awarded_home, home_score),
           forfeit
      from done
  ),
  totals as (
    select league_id, club_id,
           (count(*))::int as p,
           (count(*) filter (where forfeit is distinct from 'both' and gf > ga))::int as w,
           (count(*) filter (where forfeit is distinct from 'both' and gf = ga))::int as d,
           (count(*) filter (where forfeit is distinct from 'both' and gf < ga))::int as l,
           (count(*) filter (where forfeit = 'both'))::int as ff,
           (coalesce(sum(gf) filter (where forfeit is distinct from 'both'), 0))::int as gf_total,
           (coalesce(sum(ga) filter (where forfeit is distinct from 'both'), 0))::int as ga_total,
           -- coins follow football, not an awarded result
           (count(*) filter (where forfeit is null and gf > ga))::int as cw,
           (count(*) filter (where forfeit is null and gf = ga))::int as cd
      from sides
     group by league_id, club_id
  ),
  applied as (
    update league_clubs lc
       set played        = coalesce(lc.played, 0) + t.p,
           won           = coalesce(lc.won, 0) + t.w,
           drawn         = coalesce(lc.drawn, 0) + t.d,
           lost          = coalesce(lc.lost, 0) + t.l,
           forfeited     = coalesce(lc.forfeited, 0) + t.ff,
           goals_for     = coalesce(lc.goals_for, 0) + t.gf_total,
           goals_against = coalesce(lc.goals_against, 0) + t.ga_total,
           points        = coalesce(lc.points, 0) + 3 * t.w + t.d
      from totals t
     where lc.league_id = t.league_id
       and lc.club_id = t.club_id
    returning 1
  ),
  coins as (
    -- PRODUCTION'S RATE, NOT THE REPOSITORY'S. 3,000 a win and 1,000 a draw,
    -- multiplied by league tier (chat 41; was 1,500 and 500 flat). NO
    -- MIGRATION IN THIS REPOSITORY CARRIES THAT -- it was made by hand in the
    -- database, and recording production on 11 November 2026 is the only
    -- reason this file knows about it. Written as 006's version, applying 086
    -- would have cut every manager's match earnings: halved in Bronze, and
    -- forty-five times smaller for an Elite club. Restoring the drift is the
    -- conservative act here, not the bold one.
    --
    -- cw and cd rather than w and d: coins follow football, not an awarded
    -- result, which is this migration's own change and is kept.
    update managers mg
       set coins = coalesce(mg.coins, 0) + round((3000 * t.cw + 1000 * t.cd) * case lg.tier when 'Silver' then 2.5 when 'Gold' then 5.5 when 'Platinum' then 11.25 when 'Elite' then 22.5 else 1 end)::int
      from totals t
      join clubs c on c.id = t.club_id join leagues lg on lg.id = t.league_id
     where c.claimed_by = mg.id
    returning 1
  )
  select count(*) into v_n from done;

  return v_n;
end;
$$;

revoke all on function public.finish_matches() from public, anon, authenticated;
grant execute on function public.finish_matches() to service_role;

-- ------------------------------------------- the played minutes, applied once
--
-- apply_match_fatigue() is left alone in all but one respect. Its claim --
-- `set fatigue_applied = true where fatigue_applied = false` -- already
-- makes it once-only under any number of retries, and an abandoned match is
-- played football, so the appearances, the goals, the assists, the tired
-- legs and the injury roll all apply to it exactly as they do to a match
-- that ran to ninety.
--
-- THE CLEAN SHEET IS THE EXCEPTION. It is credited from the played score,
-- which is right -- a keeper who was beaten nil-nil for sixty-three minutes
-- did keep them out -- but it must not be credited to the side that caused
-- the abandonment. A club does not earn anything from a match it walked
-- away from.
--
-- Rewritten in full rather than patched, because a function this long
-- should be readable in one place. Everything above the last statement is
-- 083 unchanged.

create or replace function public.apply_match_fatigue(p_match uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_m       matches%rowtype;
  v_tired   integer := 0;
  v_rested  integer := 0;
  v_hurt    integer := 0;
  v_healed  integer := 0;
begin
  update matches set fatigue_applied = true
   where id = p_match and fatigue_applied = false
  returning * into v_m;

  if not found then
    return jsonb_build_object('ok', true, 'alreadyDone', true);
  end if;

  with played as (
    update players p
       set freshness = greatest(0, least(100,
             p.freshness
             + round((100 - p.freshness) * 0.20)::int
             - greatest(4, round(
                 (10 * (1.9 - (coalesce(p.stamina, 60)::numeric / 60))) + (random() * 4 - 2)
               )::int))),
           apps = coalesce(p.apps, 0) + 1
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and p.squad_role = 'Starting XI'
       and coalesce(p.injured_for, 0) = 0
    returning 1
  )
  select count(*) into v_tired from played;

  with rested as (
    update players p
       set freshness = least(100, p.freshness + round((100 - p.freshness) * 0.50)::int)
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and (p.squad_role is distinct from 'Starting XI' or coalesce(p.injured_for, 0) > 0)
    returning 1
  )
  select count(*) into v_rested from rested;

  with hurt as (
    update players p
       set injured_for = 1 + floor(random() * 6)::int
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and p.squad_role = 'Starting XI'
       and coalesce(p.injured_for, 0) = 0
       and random() < (0.0025 + (100 - p.freshness)::numeric / 100 * 0.0175)
    returning 1
  )
  select count(*) into v_hurt from hurt;

  with healed as (
    update players p
       set injured_for = p.injured_for - 1
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and coalesce(p.injured_for, 0) > 0
    returning 1
  )
  select count(*) into v_healed from healed;

  -- goals, assists and clean sheets, from the match itself (chat 41),
  -- credited by row where the event carries one (chat 59).
  --
  -- THIS IS WHY AN AWARDED GOAL CANNOT BECOME A PLAYER'S GOAL. The source
  -- is v_m.commentary -- the engine's events. An awarded goal has no event.
  update players p set goals = p.goals + x.n
    from (
      select case when e->>'team' = 'home' then v_m.home_club_id else v_m.away_club_id end as club_id,
             nullif(e->>'playerId', '') as pid,
             e->>'player' as name, count(*)::int as n
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e->>'type' in ('goal', 'penalty_goal')
       group by 1, 2, 3
    ) x
   where p.club_id = x.club_id
     and case when x.pid is not null then p.id::text = x.pid else p.name = x.name end;

  update players p set assists = p.assists + x.n
    from (
      select case when e->>'team' = 'home' then v_m.home_club_id else v_m.away_club_id end as club_id,
             nullif(e->>'assistId', '') as pid,
             e->>'assist' as name, count(*)::int as n
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e->>'type' = 'goal' and coalesce(e->>'assist', '') <> ''
       group by 1, 2, 3
    ) x
   where p.club_id = x.club_id
     and case when x.pid is not null then p.id::text = x.pid else p.name = x.name end;

  -- from the PLAYED score, which is what the goalkeeper actually faced --
  -- but never to a club that caused the abandonment (086)
  update players p set clean_sheets = p.clean_sheets + 1
   where p.position = 'GK' and p.squad_role = 'Starting XI'
     and ((p.club_id = v_m.home_club_id and coalesce(v_m.away_score, 0) = 0
           and coalesce(v_m.forfeit, '') not in ('home', 'both'))
       or (p.club_id = v_m.away_club_id and coalesce(v_m.home_score, 0) = 0
           and coalesce(v_m.forfeit, '') not in ('away', 'both')));

  return jsonb_build_object('ok', true, 'tired', v_tired, 'rested', v_rested,
                            'hurt', v_hurt, 'recovering', v_healed);
end;
$function$;

revoke all on function public.apply_match_fatigue(uuid) from public, anon, authenticated;
grant execute on function public.apply_match_fatigue(uuid) to service_role;

-- --------------------------------------------------------- the archive again
--
-- 085 re-created archive_match() to carry `forfeit`. The abandonment's
-- minute and the awarded score have to travel with it too, or the fixtures
-- history loses the only thing that explains why a 3-0 is in the table with
-- no goalscorers under it.

create or replace function public.archive_match()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  insert into match_archive (
    id, season_id, season_number, league_id, league_name, round, played_at,
    home_club_id, home_name, home_score, away_club_id, away_name, away_score,
    forfeit, abandoned_minute, awarded_home, awarded_away
  )
  values (
    old.id,
    old.season_id,
    (select s.season_number from seasons s where s.id = old.season_id),
    old.league_id,
    (select l.name from leagues l where l.id = old.league_id),
    old.round,
    old.match_date,
    old.home_club_id,
    (select c.name from clubs c where c.id = old.home_club_id),
    old.home_score,
    old.away_club_id,
    (select c.name from clubs c where c.id = old.away_club_id),
    old.away_score,
    old.forfeit,
    (old.abandoned ->> 'minute')::integer,
    old.awarded_home,
    old.awarded_away
  )
  on conflict (id) do nothing;
  return old;
end;
$$;

-- the trigger itself is unchanged (048): before delete, when completed.
