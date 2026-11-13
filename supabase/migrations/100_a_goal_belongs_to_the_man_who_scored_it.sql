-- 100: a goal belongs to the man who scored it, not to whoever is on the
--      payroll a minute later
--
-- The same defect Release A.1 (099) fixed for cards, in a different function:
-- apply_match_fatigue, which credits goals, assists and clean sheets. Kept
-- OUT of A.1 deliberately, so that one stays a one-condition change anybody
-- can read in a minute. This is its own release.
--
-- NOT APPLIED TO PRODUCTION. Bench only (zmbyehqbmvbooxrhxhkw) until Ola
-- says otherwise. The rollback is at the foot of this file, and the
-- pre-flight query below is the thing to run BEFORE any of it.
--
-- ---------------------------------------------------------------------------
-- WHAT IS WRONG
--
-- apply_match_fatigue runs on a tick AFTER the final whistle. Until now it
-- asked who to credit like this:
--
--     where p.club_id = x.club_id
--       and case when x.pid is not null then p.id::text = x.pid
--                else p.name = x.name end;
--
-- `p.club_id` is the player's CURRENT club. A transfer completing between the
-- whistle and the tick moves him out of both clubs, so the row matches
-- nothing and the goal is never credited. Silently: no error, no alert, no
-- record. Nobody looking at a leaderboard can tell a goal is missing from it.
--
-- It is not hypothetical. On 12 November 2026, sixteen transfers completed on
-- production inside a four-hour window; the same mechanism in
-- apply_match_discipline was caught by a swap that landed 142 minutes after a
-- booking (099). 142 minutes is luck. The window that matters is the seconds
-- between the whistle and the tick, and managers trade between rounds.
--
-- THREE STATEMENTS HAVE IT, each slightly differently:
--
--   goals        p.club_id = x.club_id          -- current club
--   assists      p.club_id = x.club_id          -- current club
--   clean sheet  p.club_id = <side> and p.squad_role = 'Starting XI'
--
-- The clean sheet is the worst of the three, because `squad_role` is current
-- too. A keeper can lose a clean sheet he earned with no transfer at all --
-- just by being dropped to the bench before the tick -- and the man who
-- replaced him in the XI collects it instead, having played nothing.
--
-- AND THE NAME FALLBACK HAS IT TOO. 083 added `playerId` to the engine's
-- events and kept `p.name = x.name` for everything recorded before that. Both
-- branches sat behind the same `p.club_id = x.club_id`, so both lost the
-- goal. The fallback is fixed here as well, by widening the membership test
-- and leaving the name test exactly as it was.
--
-- ---------------------------------------------------------------------------
-- WHAT THIS CHANGES
--
-- The team sheet is asked first. matches.lineup_before holds the eleven and
-- the substitutes each manager had at kickoff -- written by playMatch, read by
-- restore_lineups, and never cleared. A man who played this match is in one of
-- those two lists, and no transfer afterwards can take him out of them.
--
-- Two helpers, and the difference between them is the whole of the care in
-- this file:
--
--   took_part(sheet, side, id)          xi OR bench      (093, unchanged)
--   started_the_match(sheet, side, id)  xi only          (new, below)
--
-- GOALS AND ASSISTS USE took_part, because a substitute who comes on and
-- scores has scored. A CLEAN SHEET USES started_the_match, because a
-- substitute keeper who never left the bench did not keep one -- and
-- `took_part` would have handed him one. That is the one place where copying
-- 099 verbatim would have introduced a new wrong credit instead of removing
-- an old one.
--
-- THE OLD TEST IS KEPT AS AN ALTERNATIVE, not replaced. Every new condition
-- is a strict superset of the one it replaces:
--
--     (p.club_id = x.club_id or took_part(...))
--
-- so nothing credited today stops being credited, and a fixture with no sheet
-- at all -- anything older than lineup_before, a forfeit never played --
-- resolves exactly as it does now. It only adds back the men the old test
-- lost.
--
-- WHAT THE SUPERSET COSTS, said out loud. For the clean sheet the kept
-- alternative can now credit TWO keepers for one clean sheet: the man who was
-- in the XI on the sheet (correct, and new), and whoever is at the club with
-- squad_role 'Starting XI' at tick time (wrong, and exactly what happens
-- today). The second credit is not introduced here -- it is today's
-- behaviour, preserved on purpose so that no keeper's total can go DOWN when
-- this is applied. Taking it away is a one-line change and a separate
-- decision:
--
--     or (v_m.lineup_before -> 'home' is null
--         and p.club_id = v_m.home_club_id and p.squad_role = 'Starting XI')
--
-- i.e. fall back to the club and the role only where there is no sheet to
-- ask. That is the stricter and, I think, the more correct rule. It is NOT in
-- this migration, because it would take a credit off a row somebody can see.
--
-- ---------------------------------------------------------------------------
-- WHAT THIS DOES NOT CHANGE
--
-- The freshness, rest, injury and healing blocks still resolve both squads by
-- CURRENT club membership, and that is intended: those apply to a squad, not
-- to the men who played a particular fixture, and a player who has just
-- joined a club trains with it. Byte for byte as 086 left them.
--
-- Nor the claim (`fatigue_applied`), the once-only guarantee, the own-goal
-- exclusion, the rule that an awarded goal is never a player's goal, the
-- 086 forfeit guard on the clean sheet, or the function's volatility, owner,
-- search_path and grants. apply_match_fatigue is not SECURITY DEFINER and is
-- not made so here.
--
-- There is no activation guard in this file and none is wanted. 098's guard
-- exists because discipline was brand new and a tick of it under the old
-- engine would have suspended real players. apply_match_fatigue has been
-- running on every fixture for months; this only widens who it credits.
--
-- ---------------------------------------------------------------------------
-- PRE-FLIGHT, AND WHY IT IS NOT OPTIONAL
--
-- `create or replace function` replaces the WHOLE definition -- body,
-- volatility, security attribute and all. The 11 November 2026 audit found
-- three functions on production whose bodies did not match the repository's
-- last word on them. This file's text is 086's plus the three conditions
-- below, so if production has drifted from 086, applying this reverts that
-- drift silently.
--
-- SO RUN THIS FIRST, in the Supabase SQL editor on production
-- (wsqkmdopnqsipteswngx). It reads and writes nothing:
--
--     select p.proname, p.prosecdef, p.provolatile, p.proconfig,
--            pg_get_userbyid(p.proowner) as owner, p.proacl::text,
--            md5(replace(p.prosrc, chr(13), '')) as body_md5,
--            length(p.prosrc) as len
--       from pg_proc p
--       join pg_namespace n on n.oid = p.pronamespace
--      where n.nspname = 'public'
--        and p.proname in ('apply_match_fatigue', 'took_part');
--
-- 086's body, with carriage returns stripped, is
--
--     md5  afa7644b49c3c0ebc1773d7acef9c76d      3980 characters
--
-- sim/goal-attribution.ts asserts the same thing against the bench, by
-- comparing the whole body rather than a digest of it, and the bench matched
-- 086 character for character on 13 November 2026. A different md5 on
-- production is not necessarily wrong -- it is something to look at before it
-- is overwritten. `prosecdef` must be false and `provolatile` must be 'v'.
--
-- ---------------------------------------------------------------------------
-- TESTED. sim/goal-attribution.ts processes one bench fixture twice, once
-- with 086's definition installed and once with this one, and REQUIRES 086 to
-- lose the goal, the assist and the clean sheet and this one to keep them --
-- plus a no-transfer case where the two must agree exactly, down to the
-- counts the untouched blocks return. A fix that changed nothing would fail
-- there, and so would one that changed the ordinary case.

-- ------------------------------------------------------ was he in the eleven?

/**
 * Did this man START the match?
 *
 * took_part (093) answers "was he on the team sheet", counting the bench,
 * which is the right question for a card or a goal: a substitute who came on
 * can be booked and can score. It is the WRONG question for a clean sheet. A
 * reserve keeper who sat on the bench for ninety minutes kept nothing out, and
 * the statement below would have credited him.
 *
 * So: the xi list only. Same shape, same leniency about a missing sheet (no
 * sheet cannot say he started, so it says false and the club test decides),
 * same immutability, same grants.
 */
create or replace function public.started_the_match(p_lineup jsonb, p_side text, p_player uuid)
returns boolean
language sql
immutable
set search_path to 'public'
as $fn$
  select case when p_lineup is null or p_lineup -> p_side is null then false
              else exists (
                select 1
                  from jsonb_array_elements_text(
                         coalesce(p_lineup -> p_side -> 'xi', '[]'::jsonb)) t
                 where t = p_player::text)
         end;
$fn$;

revoke all on function public.started_the_match(jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.started_the_match(jsonb, text, uuid) to service_role;

-- ------------------------------------------------- the played minutes, again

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

  /**
   * THE FOUR SQUAD-WIDE BLOCKS ARE 086 UNCHANGED, and they resolve the two
   * squads by CURRENT club membership on purpose. Freshness, rest, the injury
   * roll and recovery belong to a squad rather than to the eleven who played
   * a particular fixture, so a man who joined this morning trains with his new
   * club tonight. Nothing below this comment until the goals is different.
   */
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

  /**
   * THE MAN WHO SCORED IT, NOT THE MAN ON THE PAYROLL NOW (100).
   *
   * `x.side` is new, and it is only there so the team sheet can be asked for
   * the right half of it. It is the event's own `team`, which is also what
   * `club_id` is derived from, so grouping by it changes no count: one is a
   * function of the other.
   *
   * An event whose `team` is neither 'home' nor 'away' is credited to the away
   * club, as it always has been, and `took_part` returns false for it -- so a
   * malformed side falls back to exactly the old behaviour rather than to
   * nothing.
   *
   * took_part, not started_the_match: a substitute who comes on and scores has
   * scored.
   */
  update players p set goals = p.goals + x.n
    from (
      select e->>'team' as side,
             case when e->>'team' = 'home' then v_m.home_club_id else v_m.away_club_id end as club_id,
             nullif(e->>'playerId', '') as pid,
             e->>'player' as name, count(*)::int as n
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e->>'type' in ('goal', 'penalty_goal')
       group by 1, 2, 3, 4
    ) x
   where (p.club_id = x.club_id
       or took_part(v_m.lineup_before, x.side, p.id))
     and case when x.pid is not null then p.id::text = x.pid else p.name = x.name end;

  /**
   * The assist, the same way. The name branch is reached only by events
   * recorded before 083 wrote `assistId`, and it still requires the name to
   * match exactly -- all that is widened is which clubs a matching name may
   * be at. Two men of the same name remain as ambiguous as 083 found them;
   * this neither fixes that nor makes it worse in any case the old test did
   * not already have.
   */
  update players p set assists = p.assists + x.n
    from (
      select e->>'team' as side,
             case when e->>'team' = 'home' then v_m.home_club_id else v_m.away_club_id end as club_id,
             nullif(e->>'assistId', '') as pid,
             e->>'assist' as name, count(*)::int as n
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e->>'type' = 'goal' and coalesce(e->>'assist', '') <> ''
       group by 1, 2, 3, 4
    ) x
   where (p.club_id = x.club_id
       or took_part(v_m.lineup_before, x.side, p.id))
     and case when x.pid is not null then p.id::text = x.pid else p.name = x.name end;

  /**
   * THE CLEAN SHEET, from the PLAYED score -- which is what the goalkeeper
   * actually faced -- but never to a club that caused the abandonment (086).
   *
   * started_the_match, NOT took_part: the xi only. A keeper on the bench for
   * ninety minutes kept nothing out.
   *
   * `squad_role = 'Starting XI'` has moved from the top of the condition into
   * the club alternative, where it belongs: it is half of the OLD test for
   * "did he play", and the sheet is the new one. The condition is still a
   * strict superset of 086's -- every row 086 credits is credited here -- so
   * no keeper's total goes down. See the header for what that costs and for
   * the one line that would take it back.
   */
  update players p set clean_sheets = p.clean_sheets + 1
   where p.position = 'GK'
     and ((coalesce(v_m.away_score, 0) = 0
           and coalesce(v_m.forfeit, '') not in ('home', 'both')
           and (started_the_match(v_m.lineup_before, 'home', p.id)
             or (p.club_id = v_m.home_club_id and p.squad_role = 'Starting XI')))
       or (coalesce(v_m.home_score, 0) = 0
           and coalesce(v_m.forfeit, '') not in ('away', 'both')
           and (started_the_match(v_m.lineup_before, 'away', p.id)
             or (p.club_id = v_m.away_club_id and p.squad_role = 'Starting XI'))));

  return jsonb_build_object('ok', true, 'tired', v_tired, 'rested', v_rested,
                            'hurt', v_hurt, 'recovering', v_healed);
end;
$function$;

revoke all on function public.apply_match_fatigue(uuid) from public, anon, authenticated;
grant execute on function public.apply_match_fatigue(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- ROLLBACK
--
-- Put 086's definition back and drop the helper. Run the pre-flight query
-- above BEFORE applying this migration: if production's body did not match
-- 086, this rollback restores 086 and not what was actually there, and the
-- capture from that query is the real rollback.
--
-- Nothing else needs undoing: no columns, no tables, no data. The three
-- statements this migration changed only ever ADD to goals, assists and
-- clean_sheets, and the rows they wrote while it was installed were earned.
--
--   -- 1. the function, as 086 left it
--   --    (take it verbatim from
--   --     supabase/migrations/086_a_match_that_stopped.sql, the block
--   --     beginning `create or replace function public.apply_match_fatigue`
--   --     and ending at its `$function$;`, then the two grant lines below it)
--
--   -- 2. the helper, which nothing else uses
--   drop function if exists public.started_the_match(jsonb, text, uuid);
--
-- took_part(jsonb, text, uuid) is 093's and stays: apply_match_discipline
-- needs it.
