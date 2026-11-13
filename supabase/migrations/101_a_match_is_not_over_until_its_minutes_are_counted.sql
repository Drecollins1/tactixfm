-- ============================================================================
--  101  A MATCH IS NOT OVER UNTIL ITS MINUTES HAVE BEEN COUNTED
-- ============================================================================
--
--  THE DEFECT. Four completed fixtures on production carry
--  `fatigue_applied = false` and never will be fatigued: rounds 8, 19, 21 and
--  25, on three separate days. Their goals, assists, clean sheets,
--  appearances and tired legs were never applied, and nothing will apply them.
--
--  WHY. /api/simulate-due does its work in this order:
--
--      1.  restoreFinished()     restore_lineups, then apply_match_fatigue
--      2.  finishDueMatches()    finish_matches()
--
--  and the two steps selected the same fixtures by TWO DIFFERENT CLOCK READS:
--
--      restoreFinished   .lte('full_time_at', new Date().toISOString())   T1
--      finish_matches     full_time_at is null or full_time_at <= now()   T2
--
--  T2 is later than T1 by however long step 1 took -- and the two are not
--  even the same clock: T1 is the runtime's, T2 is the database's. A fixture
--  whose full time falls in (T1, T2] is completed -- `status = 'completed',
--  stats_applied = true`, set in one statement -- having never been
--  fatigued. It then matches NEITHER selector, so no later tick can find it.
--  Silent, and permanent.
--
--  Reproduced deterministically on the bench in sim/fatigue-clock-gap.ts,
--  which also shows the same loss through a NULL full_time_at, and shows why
--  a retrospective replay is NOT the repair: the freshness, appearances and
--  injury blocks resolve both squads by CURRENT squad_role, so a late replay
--  credits whoever is in the XI at that moment. One application, entirely to
--  the wrong men. `fatigue_applied` being atomic prevents a DOUBLE
--  application and says nothing about whether the single one is correct.
--
--  On production the evidence that this is what happened to those four is
--  that all four are exactly the four completed fixtures whose full_time_at
--  lands on :22 past the minute, against none of the other 1249. That is an
--  inference from a correlation. The bench reproduction is a demonstration
--  of the vulnerability. The two are not the same claim and are not merged.
--
--  WHAT THIS CHANGES. One line:
--
--      and fatigue_applied = true
--
--  A fixture cannot be completed until its played minutes have been applied.
--  Ordering is then enforced by the flag rather than by two clocks, so the
--  skew between the runtime and the database stops mattering, as does the
--  twenty-row page in restoreFinished: a fixture missed on one tick simply
--  stays live and is picked up on the next.
--
--  SOUND BECAUSE THE FLAG MEANS WHAT IT SAYS. apply_match_fatigue claims the
--  match with `set fatigue_applied = true where fatigue_applied = false` as
--  its FIRST statement, before any of the work. If a later statement raises,
--  the whole call rolls back and the flag goes back to false -- verified on
--  the bench by dropping players.goals mid-run, not assumed. So the flag
--  reading true means the work committed.
--
--  THE COST, STATED PLAINLY. A fixture whose fatigue can never succeed now
--  stays live instead of completing without its statistics, which also holds
--  up its clubs' next fixture (whyKickoffWaits, EARLIER_MATCH_LIVE). That
--  trades a silent loss for a visible stall. It is the better failure --
--  noticed, and recoverable -- but it is a behaviour change, and the route
--  now raises an owner alert naming the held fixtures.
--
--  SAFE TO HOLD A FIXTURE LIVE, and not by assumption. While a match is live:
--    complete_offer    refuses a transfer involving either club    (050)
--    replace_squad     refuses outright                            (084)
--    whyKickoffWaits   holds that club's next fixture              EARLIER_MATCH_LIVE
--  so no transfer and no other fixture can move these players while one
--  waits. set_lineup has NO live-match guard and a manager may re-pick --
--  which is what restore_lineups undoes immediately before the fatigue call.
--  The route now also requires restore_lineups to report that it put back
--  EVERY side that has an eleven recorded: it skips a side whose snapshot has
--  gone stale and returns normally, and a skipped side would mean tiring
--  whoever is in the XI now.
--
--  NOTHING ELSE IN THIS FUNCTION CHANGES. The body below is 086's, taken from
--  that file rather than retyped, with the one line inserted. Production's
--  coin rates (3,000 a win and 1,000 a draw, multiplied by league tier --
--  made by hand in the database and recorded by 086), the league table
--  arithmetic, the awarded-score coalesce and the forfeit semantics are all
--  exactly as they stand.
--
--  THE CAPTURE IS TAKEN, 13 November 2026 13:31:20 UTC, and it answers the
--  three questions that were open. Ola ran .release/capture-finish-matches.sql
--  on production; `benchMarker` is absent, so it is production and not the
--  bench. The rollback is
--  .release/wsqkmdopnqsipteswngx-finish-matches-before.sql -- production's own
--  three definitions with their grants, and NOT 086's text. All three carry
--  owner postgres, security INVOKER, search_path=public and an acl of
--  {postgres=X/postgres,service_role=X/postgres}: service_role only, with anon
--  and authenticated denied.
--
--    finish_matches        every executable line IDENTICAL to 086's. So the
--                          body below -- 086's plus the one line -- is
--                          production's own, and the coin rates (3,000 a win
--                          and 1,000 a draw, by league tier), the league table
--                          arithmetic, the awarded-score coalesce and the
--                          forfeit semantics all survive this unchanged.
--                          Production stores it without the comment lines;
--                          nothing executable differs.
--
--    restore_lineups       every executable line IDENTICAL to 082's. It has
--                          the "all eleven are still at this club" check, the
--                          distinct-eleven check, and the per-side count.
--                          THE REPAIR DEPENDS ON THIS: the route reads that
--                          count and refuses to apply fatigue where a side was
--                          skipped. The BENCH runs a pre-082 copy with neither
--                          check, which is why sim/completion-waits.ts installs
--                          082's and puts the bench's own back -- a fact about
--                          the bench, and production is not that.
--
--    apply_match_fatigue   every executable line IDENTICAL to 100's, 160 lines
--                          each. 100 went on this morning, and this is the
--                          first independent comparison of what it installed:
--                          it closes the item release A.2 recorded as "the
--                          full installed body was not independently
--                          compared". Production stores it without 100's
--                          block comments, exactly as it stored the earlier
--                          definition without its comment lines.
--
--  So nothing has drifted in anything this release touches, and no part of
--  this migration has to be rebuilt on a different text. The capture query
--  that produced this is .release/capture-finish-matches.sql.
--
--  HISTORY IS NOT TOUCHED. This changes which fixtures may complete from now
--  on. It credits nothing retrospectively, and the four known fixtures are
--  left exactly as they are, pending a separate decision.
-- ============================================================================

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
       and fatigue_applied = true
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
