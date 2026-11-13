-- 100: a goal belongs to the man who scored it, and a clean sheet to the
--      keeper who played the match
--
-- The same transfer-attribution defect Release A.1 (099) fixed for cards, in a
-- different function: apply_match_fatigue, which credits goals, assists and
-- clean sheets. Kept OUT of A.1 deliberately, so that one stays a
-- one-condition change anybody can read in a minute. This is its own release,
-- and its scope is those three statistics and nothing else.
--
-- NOT APPLIED TO PRODUCTION. Bench only (zmbyehqbmvbooxrhxhkw) until Ola says
-- otherwise, and it must not be applied before the capture described under
-- BEFORE THIS IS APPLIED has been taken.
--
-- ===========================================================================
-- WHAT IS WRONG
--
-- apply_match_fatigue runs on a tick AFTER the final whistle. Until now it
-- decided who to credit like this:
--
--     goals        where p.club_id = x.club_id and <id or name matches>
--     assists      where p.club_id = x.club_id and <id or name matches>
--     clean sheet  where p.club_id = <side> and p.squad_role = 'Starting XI'
--
-- Every one of those reads the player's state as it is AT THE TICK, not as it
-- was at kickoff. A transfer completing in that gap moves him out of both
-- clubs, the row matches nothing, and the goal is never credited. Silently and
-- permanently: no error, no alert, and nothing on a leaderboard to say a goal
-- is missing from it.
--
-- It is not hypothetical. Sixteen transfers completed on production inside a
-- four-hour window on 12 November 2026, and the same mechanism in
-- apply_match_discipline was caught by a swap that landed 142 minutes after a
-- booking (099). 142 minutes is luck; the window that matters is the seconds
-- between the whistle and the tick, and managers trade between rounds.
--
-- THE CLEAN SHEET IS WORSE THAN THE OTHER TWO, because `squad_role` is current
-- state as well. A keeper can lose a clean sheet he earned with no transfer at
-- all -- just by being dropped to the bench before the tick -- and whoever was
-- promoted into the XI after the whistle collects it instead, having played no
-- part in the match.
--
-- AND THE NAME FALLBACK HAS IT TOO. 083 added `playerId` to the engine's
-- events and kept `p.name = x.name` for everything recorded before that. Both
-- branches sat behind the same `p.club_id`, so both lost the goal.
--
-- ===========================================================================
-- WHAT THIS CHANGES
--
-- The team sheet is the evidence of who played. matches.lineup_before holds
-- the eleven and the substitutes each manager had at kickoff -- written by
-- playMatch for EVERY match since migration 009 (lib/playMatch.ts, in the
-- same update that saves the match as live), read by restore_lineups, and
-- never cleared. No transfer afterwards can take a man out of it.
--
-- 1. GOALS AND ASSISTS, WHERE THE EVENT CARRIES AN ID. The id still decides
--    WHO, exactly as 083 left it. What is widened is only the test that he
--    belongs to this fixture: the sheet, or failing that the club. Strictly
--    more generous than before, so no id-attributed goal can stop being
--    credited.
--
-- 2. GOALS AND ASSISTS, WHERE THE EVENT CARRIES ONLY A NAME. With a sheet for
--    that side, the name is resolved AGAINST THE SHEET and only where it
--    belongs to exactly one man on it. Where it belongs to none, or to two,
--    nobody is credited and the event is reported (see IDENTIFIABLE below).
--
--    THIS IS A TIGHTENING, and the only one in this file. It is deliberate:
--    the alternative, widening the name test to the sheet AND keeping the
--    club, credits a transferred participant and a same-named player now at
--    his old club BOTH, for one goal. The rule here is already the game's own
--    rule elsewhere -- lib/formerClub.ts, on the same evidence: "A goal needs
--    a name that belongs to ONE man... Where two men of a name were on the
--    pitch, the goal is not attributed to either." The generator repeats
--    surnames heavily, so this is the common case, not the exotic one.
--
-- 3. GOALS AND ASSISTS WITH NO SHEET FOR THAT SIDE. 086's fallback, byte for
--    byte in effect: the club and the name, namesakes and all. Anything older
--    than migration 009 and any fixture whose sheet is missing resolves
--    exactly as it does today.
--
-- 4. THE CLEAN SHEET. Where that side's sheet names an XI, the XI is the
--    authority and the only authority: the keeper who started gets it, and a
--    keeper promoted after the whistle gets nothing. Where there is no sheet
--    for that side, the old club-and-role test is the fallback, unchanged.
--
--    started_the_match (new, below) and not took_part (093): took_part counts
--    the bench, which is right for a card or a goal -- a substitute who comes
--    on can be booked and can score -- and wrong for a clean sheet, which a
--    reserve keeper who never left the bench did not keep.
--
-- IT CHANGES FUTURE ATTRIBUTION ONLY. Nothing here subtracts a total, rewrites
-- a record or backfills anything. apply_match_fatigue claims each match once
-- (`fatigue_applied`), so a match already credited is never re-credited by
-- this or any other definition, and the rows it wrote while 086 was installed
-- stay as they are. Correcting history is a separate decision with a separate
-- approval, exactly as 083 said of the two statistics it found wrong at FMT.
--
-- IDENTIFIABLE, AND WHY THE RETURN VALUE IS NOT ENOUGH ON ITS OWN. The
-- function now returns `unattributed`: one entry per event group it could not
-- place, with the statistic, the side, the name, the id if there was one, how
-- many events, and which of the reasons it was. That is the honest record of
-- what this pass decided.
--
-- But app/api/simulate-due/route.ts discards the return value, so in the
-- running game nobody reads it. No second copy of the facts is written here --
-- lib/formerClub.ts makes that argument and it holds: a copy drifts. Instead,
-- every such event is derivable at any time from the match row itself, which
-- holds both the commentary and the sheet. READ-ONLY, and it answers "which
-- goals went to nobody":
--
--     select m.id, m.match_date, e ->> 'team' as side,
--            e ->> 'player' as name, count(*) as events
--       from matches m
--       cross join lateral
--            jsonb_array_elements(coalesce(m.commentary, '[]'::jsonb)) e
--      where e ->> 'type' in ('goal', 'penalty_goal')
--        and nullif(e ->> 'playerId', '') is null
--        and jsonb_typeof(m.lineup_before -> (e ->> 'team') -> 'xi') = 'array'
--        and (select count(*) from players p
--              where p.name = e ->> 'player'
--                and took_part(m.lineup_before, e ->> 'team', p.id)) <> 1
--      group by 1, 2, 3, 4
--      order by m.match_date desc;
--
-- For assists, swap `'player'` for `'assist'` and drop the type filter to
-- `e ->> 'type' = 'goal' and coalesce(e ->> 'assist', '') <> ''`. Teaching
-- simulate-due to record what it is handed is a reasonable next step and is
-- NOT in this release.
--
-- ===========================================================================
-- WHAT IS OUT OF SCOPE HERE
--
-- The freshness, rest, injury and healing blocks are 086's, unchanged, and
-- this release makes no claim about whether resolving them by current squad
-- membership is the right policy. That question is not examined here and
-- nothing below depends on the answer; they are copied across untouched
-- because changing them is not what this release is for.
--
-- Also untouched: the claim and its once-only guarantee, the own-goal
-- exclusion, the rule that an awarded goal is never a player's goal (the
-- source is the engine's events, and an awarded goal has none), 086's forfeit
-- guard on the clean sheet, and the function's volatility, owner, search_path
-- and grants. apply_match_fatigue is not SECURITY DEFINER and is not made so.
--
-- There is no activation guard in this file and none is wanted. 098's guard
-- exists because discipline was brand new and one tick of it under the old
-- engine would have suspended real players. apply_match_fatigue has credited
-- every fixture for months; this only changes who it credits.
--
-- ONE LATENT UNDER-COUNT GOES WITH IT, unavoidably. 086 credited each
-- statistic with a single `update players ... from (grouped events)`, and
-- `UPDATE ... FROM` applies one source row per target row: a man with both an
-- id-carrying event AND a name-only event in the same match was therefore
-- credited for one of them, not both. Resolving each event group to a player
-- and crediting it on its own, as this does, credits both. It can only arise
-- in a match whose commentary mixes the two kinds for the same man -- a match
-- played across the 083 deploy -- and the new answer is the right one.
--
-- ===========================================================================
-- BEFORE THIS IS APPLIED: THE CAPTURE IS THE ROLLBACK
--
-- `create or replace function` replaces the WHOLE definition -- body,
-- volatility, security attribute and all -- and the 11 November 2026 audit
-- found three functions on production whose bodies did not match the
-- repository's last word on them. This file's text is 086's plus the changes
-- above, so if production has drifted from 086, applying this reverts that
-- drift silently.
--
-- THE REPOSITORY IS NOT THE ROLLBACK, and neither is a hash. What production
-- actually holds has to be read out of pg_proc and kept. That is what
-- sim/capture-definitions.ts is for, and it is the same tool and the same
-- base64-in-numbered-pieces path the cards release used:
--
--   1. generate the read-only query (no connection needed):
--
--        npx --yes tsx sim/capture-definitions.ts --print-sql \
--          --release-from 100 --release-to 100 \
--          --also-functions took_part \
--          --columns players.goals,players.assists,players.clean_sheets \
--          --label apply-match-fatigue
--
--      It is committed at .release/capture-apply-match-fatigue.sql so it can
--      be pasted straight in without generating it again.
--
--   2. Ola runs it in the Supabase SQL editor on production
--      (wsqkmdopnqsipteswngx) and downloads the result as CSV. It reads the
--      catalogue only: no game row is touched and nothing is written.
--
--   3. turn that file into the rollback:
--
--        npx --yes tsx sim/capture-definitions.ts \
--          --from <that file> --expect wsqkmdopnqsipteswngx \
--          --release-from 100 --release-to 100 \
--          --also-functions took_part \
--          --columns players.goals,players.assists,players.clean_sheets \
--          --label apply-match-fatigue
--
--      which writes .release/wsqkmdopnqsipteswngx-apply-match-fatigue-before
--      .sql and .json. Running that SQL file puts apply_match_fatigue back
--      exactly as it was found, with the grants that were on it, and says
--      whether started_the_match and took_part were there at all. The
--      `--label` is what keeps it from overwriting the cards release's
--      capture, which is the only exact record of what was there before 089.
--
-- ---------------------------------------------------------------------------
-- THE CAPTURE HAS BEEN TAKEN. 13 November 2026, 07:06:56 UTC, by Ola in the
-- SQL editor on production. It is committed at
--
--     .release/wsqkmdopnqsipteswngx-apply-match-fatigue-before.sql
--     .release/wsqkmdopnqsipteswngx-apply-match-fatigue-before.json
--
-- and running that SQL file is the rollback for this release. `benchMarker`
-- came back null, so it is production and not the bench.
--
-- WHAT IT FOUND, and one thing in it is worth reading twice.
--
--   apply_match_fatigue   DIFFERS from 086's text in this repository --
--                         and the difference is SEVEN COMMENT LINES and
--                         nothing else. Every executable line is identical,
--                         086's forfeit guard on the clean sheet included.
--                         Diffed line by line and then again with all
--                         comment lines stripped from both sides, which
--                         come out equal.
--
--                         production  md5 d09ab4da5e054a9c3946fe90bc58cdce
--                                     3558 characters
--                         086         md5 afa7644b49c3c0ebc1773d7acef9c76d
--                                     3980 characters
--                         (both with carriage returns stripped; production's
--                         copy is stored CRLF, the repository's LF)
--
--                         The missing lines are the two comment blocks above
--                         the goals statement and above the clean sheet.
--                         Somebody pasted a stripped copy at some point. It
--                         changes no behaviour, and applying this migration
--                         puts those comments back, which is also no change.
--                         The bench, by contrast, held 086 character for
--                         character.
--
--   took_part             same as 093. Immutable, invoker, search_path
--                         public, service_role only.
--   started_the_match     not on production. So the helper below is new
--                         there, as intended, and the rollback's `drop
--                         function` is safe.
--   players.goals,
--   .assists,
--   .clean_sheets         all three present.
--   apply_match_fatigue   owner postgres, security INVOKER, volatile,
--                         search_path public, acl
--                         {postgres=X/postgres,service_role=X/postgres}
--
-- That last line is what this migration reproduces: not SECURITY DEFINER,
-- and service_role only. The tool refuses a capture that is the editor's
-- abbreviated preview rather than the cell, and it will not overwrite a
-- capture that already exists.
--
-- ===========================================================================
-- ROLLBACK
--
--   1. the function and its grants: run
--      .release/wsqkmdopnqsipteswngx-apply-match-fatigue-before.sql, which
--      is production's own definition read out of pg_proc with the grants
--      that were on it. Do NOT reconstruct it from 086's text in this
--      repository: that text is not what production holds -- it carries
--      seven comment lines production's copy does not -- and reconstructing
--      is what the capture exists to avoid.
--
--   2. the helper, which nothing else uses:
--
--        drop function if exists public.started_the_match(jsonb, text, uuid);
--
--      If the capture shows started_the_match already on production, do not
--      drop it: restore it from the capture instead.
--
-- Nothing else needs undoing: no columns, no tables, no data. The statements
-- this release changed only ever ADD to goals, assists and clean_sheets, and
-- the rows they wrote while it was installed were earned.
--
-- took_part(jsonb, text, uuid) is 093's and stays: apply_match_discipline
-- needs it, and this file only reads it.
--
-- ===========================================================================
-- TESTED. sim/goal-attribution.ts processes one bench fixture twice, once with
-- 086's definition installed and once with this one, and requires 086 to lose
-- the goal, the assist and the clean sheet and this one to keep them. It
-- includes the transferred scorer and assister with a same-named replacement
-- at the old club, the legacy name-only event with a same-named player now at
-- the club, the genuinely ambiguous name-only event that must go to nobody and
-- be reported, the keeper promoted after the whistle who must get nothing, a
-- no-transfer case where the two definitions must agree exactly down to the
-- counts the untouched blocks return, and a retry.

-- ------------------------------------------------------ was he in the eleven?

/**
 * Did this man START the match?
 *
 * took_part (093) answers "was he on the team sheet", counting the bench,
 * which is the right question for a card or a goal: a substitute who came on
 * can be booked and can score. It is the wrong question for a clean sheet. A
 * reserve keeper who sat on the bench for ninety minutes kept nothing out, and
 * the statement below would otherwise have credited him.
 *
 * So: the xi list only. Same shape as took_part, same immutability, same
 * grants. A missing sheet cannot say he started, so it says false -- and the
 * caller, not this function, decides what a missing sheet means.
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
  /* the team sheets, read once: does each side's sheet name an XI at all? */
  v_sh_home boolean;
  v_sh_away boolean;
  /* one event group at a time */
  r         record;
  v_club    uuid;
  v_sheet   boolean;
  v_who     uuid;
  v_cnt     integer;
  v_why     text;
  v_lost    jsonb := '[]'::jsonb;
begin
  update matches set fatigue_applied = true
   where id = p_match and fatigue_applied = false
  returning * into v_m;

  if not found then
    return jsonb_build_object('ok', true, 'alreadyDone', true);
  end if;

  /**
   * THE FOUR SQUAD-WIDE BLOCKS ARE 086's, COPIED ACROSS UNCHANGED. They
   * resolve both squads by current club membership. Whether that is the right
   * rule for freshness, appearances, injuries and recovery is not a question
   * this release examines or answers -- it is simply out of its scope, and
   * nothing below depends on it. Nothing in this comment block until the
   * goals is different from 086.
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

  /**
   * DOES EACH SIDE'S SHEET NAME AN XI? Asked once, here, because it is the
   * question that decides whether the sheet or the club is the authority for
   * everything below.
   *
   * A CASE rather than `jsonb_typeof(...) = 'array' and jsonb_array_length(..)
   * > 0`: SQL does not promise to evaluate an AND left to right, and
   * jsonb_array_length raises on a value that is not an array. A malformed
   * sheet must fall back to the club, not abort the whole pass.
   */
  v_sh_home := case
    when jsonb_typeof(v_m.lineup_before -> 'home' -> 'xi') = 'array'
    then jsonb_array_length(v_m.lineup_before -> 'home' -> 'xi') > 0
    else false end;
  v_sh_away := case
    when jsonb_typeof(v_m.lineup_before -> 'away' -> 'xi') = 'array'
    then jsonb_array_length(v_m.lineup_before -> 'away' -> 'xi') > 0
    else false end;

  /**
   * GOALS AND ASSISTS, from the match itself (chat 41), credited by row where
   * the event carries one (chat 59), and attributed to the man who PLAYED
   * rather than the man on the payroll at tick time (100).
   *
   * One loop over both statistics, because the resolution rule is the same for
   * both and there should be one copy of it. `stat` says which column the
   * group belongs to; the update adds zero to the other.
   *
   * An event whose `team` is neither 'home' nor 'away' is credited to the away
   * club, as it always has been -- and the sheet it is asked against is the
   * away one, since took_part on a side that is not in the sheet returns
   * false.
   *
   * An own goal has never been counted and still is not.
   */
  for r in
    with ev as (
      select 'goals'::text as stat,
             e ->> 'team' as side,
             nullif(e ->> 'playerId', '') as pid,
             e ->> 'player' as name
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e ->> 'type' in ('goal', 'penalty_goal')
      union all
      select 'assists'::text,
             e ->> 'team',
             nullif(e ->> 'assistId', ''),
             e ->> 'assist'
        from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
       where e ->> 'type' = 'goal' and coalesce(e ->> 'assist', '') <> ''
    )
    select stat, side, pid, name, count(*)::int as n
      from ev
     group by 1, 2, 3, 4
  loop
    v_club  := case when r.side = 'home' then v_m.home_club_id
                    else v_m.away_club_id end;
    v_sheet := case when r.side = 'home' then v_sh_home else v_sh_away end;
    v_who   := null;
    v_why   := null;

    if r.pid is not null then
      /**
       * THE ROW THE ENGINE RECORDED. The id decides who, exactly as 083 left
       * it. All that is widened is the test that he belongs to this fixture:
       * the sheet first, the club as the alternative -- strictly more
       * generous, so no id-attributed goal can stop being credited.
       */
      select p.id into v_who
        from players p
       where p.id::text = r.pid
         and (took_part(v_m.lineup_before, r.side, p.id) or p.club_id = v_club);
      if v_who is null then
        v_why := 'no-row-for-that-id-at-this-fixture';
      end if;

    elsif v_sheet then
      /**
       * A LEGACY EVENT, AND A SHEET TO ASK. One man of that name on this
       * side's sheet and it is his; none or several and it is nobody's. The
       * bench counts, because a substitute who came on could have scored it.
       *
       * Counted first and then read, rather than `select ... limit 1`: the
       * whole point is to know whether the name belongs to one man or to
       * more, and a query that quietly takes the first row cannot tell.
       */
      select count(*) into v_cnt
        from players p
       where p.name = r.name
         and took_part(v_m.lineup_before, r.side, p.id);
      if v_cnt = 1 then
        select p.id into v_who
          from players p
         where p.name = r.name
           and took_part(v_m.lineup_before, r.side, p.id);
      else
        v_why := case when v_cnt = 0 then 'name-not-on-the-sheet'
                      else 'name-shared-by-' || v_cnt::text || '-men-on-the-sheet'
                 end;
      end if;

    else
      /**
       * NO SHEET FOR THIS SIDE: 086's fallback, unchanged in effect. The club
       * and the name, and if two men at the club share it they are both
       * credited, which is what 086 does today. Anything older than migration
       * 009 lands here.
       */
      update players p
         set goals   = p.goals   + case when r.stat = 'goals'   then r.n else 0 end,
             assists = p.assists + case when r.stat = 'assists' then r.n else 0 end
       where p.club_id = v_club and p.name = r.name;
      if not found then
        v_why := 'no-sheet-and-no-such-name-at-the-club';
      end if;
    end if;

    if v_who is not null then
      update players p
         set goals   = p.goals   + case when r.stat = 'goals'   then r.n else 0 end,
             assists = p.assists + case when r.stat = 'assists' then r.n else 0 end
       where p.id = v_who;
    end if;

    if v_why is not null then
      v_lost := v_lost || jsonb_build_object(
        'stat', r.stat, 'side', r.side, 'name', r.name,
        'playerId', r.pid, 'events', r.n, 'why', v_why);
    end if;
  end loop;

  /**
   * THE CLEAN SHEET, from the PLAYED score -- which is what the goalkeeper
   * actually faced -- but never to a club that caused the abandonment (086).
   *
   * Where the side's sheet names an XI it is the authority and the only
   * authority, so a keeper promoted into the XI after the whistle gets
   * nothing. Where there is no sheet, the club-and-role test is the fallback,
   * exactly as 086 had it.
   *
   * started_the_match and not took_part: the eleven, not the eighteen.
   */
  update players p set clean_sheets = p.clean_sheets + 1
   where p.position = 'GK'
     and ((coalesce(v_m.away_score, 0) = 0
           and coalesce(v_m.forfeit, '') not in ('home', 'both')
           and case when v_sh_home
                    then started_the_match(v_m.lineup_before, 'home', p.id)
                    else p.club_id = v_m.home_club_id
                         and p.squad_role = 'Starting XI'
               end)
       or (coalesce(v_m.home_score, 0) = 0
           and coalesce(v_m.forfeit, '') not in ('away', 'both')
           and case when v_sh_away
                    then started_the_match(v_m.lineup_before, 'away', p.id)
                    else p.club_id = v_m.away_club_id
                         and p.squad_role = 'Starting XI'
               end));

  return jsonb_build_object('ok', true, 'tired', v_tired, 'rested', v_rested,
                            'hurt', v_hurt, 'recovering', v_healed,
                            'unattributed', v_lost);
end;
$function$;

revoke all on function public.apply_match_fatigue(uuid) from public, anon, authenticated;
grant execute on function public.apply_match_fatigue(uuid) to service_role;
