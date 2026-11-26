-- 114_RELEASE_DAY.sql
--
-- ===========================================================================
-- THIS ONE WRITES. Everything else in the 114 set reads.
--
-- WHO RUNS IT: Ola, in the Supabase SQL editor, on PRODUCTION, on the day,
-- and ONLY after 114_PREFLIGHT.sql has read `>>> INSTALL VERDICT  OPEN` in
-- the same sitting. A reading expires.
--
-- GENERATED, NOT HAND-WRITTEN, by sim/make-114-release-day.ts. Between the
-- two sentinels below is 114_every_place_pays_and_a_part_season_pays_in_part.sql
-- to the character -- md5 over LF-normalised text, 9347f333075dbae6a5d438993d991519 --
-- and `npx tsx sim/make-114-release-day.ts check` is what says so. Do not
-- edit this file: edit the migration and regenerate.
--
-- ONE TRANSACTION, EXPLICITLY. The column and both splices either all land
-- or none of them do. If any guard inside refuses -- the baseline md5 not
-- matching a reviewed value, an anchor not found exactly once -- the
-- transaction aborts, the COMMIT at the foot becomes a rollback, and the
-- database is exactly as it was. There is no half-installed 114.
--
-- WHAT IT DOES NOT DO: move a coin, pay a prize, change a wage rate, touch
-- wage_activation or backfill a single row. BASE 22 is unchanged. Release B
-- stays off.
--
-- IMMEDIATELY AFTERWARDS: 114_VERIFY_APPLIED.sql, which must read
-- `>>> 114 APPLIED  YES`. THEN deploy the application -- never before it:
-- the new application selects played_under_manager by name.
--
-- IF IT HAS TO COME BACK OUT: 114_ROLLBACK.sql first (a reverse splice; it
-- carries the hand-applied step-8 differences through untouched), and
-- 114_ROLLBACK_PRODUCTION.sql only if that cannot find its anchor. Deploy
-- the pre-114 application BEFORE either one. The column stays: it holds
-- participation counts that cannot be measured again, and dropping it needs
-- its own approval.
--
-- THE SQL EDITOR SCANS PROSE. The words of an `insert into season_results`
-- appear below inside a string literal -- it is the splice anchor -- so the
-- editor may warn about creating a table without RLS. It creates no table.
-- ===========================================================================

begin;

-- >>> MIGRATION VERBATIM BEGINS: 114_every_place_pays_and_a_part_season_pays_in_part.sql
-- 114_every_place_pays_and_a_part_season_pays_in_part.sql
--
-- APPROVED by Ola, 26 November 2026, in two parts:
--
--   1. EVERY PLACE PAYS. Positions 1 to 20 are paid, not only the top three.
--      The top three amounts and the tier scale are UNCHANGED. The table is
--      in lib/prizes.ts, which is now the only copy of it.
--
--   2. A PART SEASON PAYS IN PART. A manager who took a club on after the
--      first kickoff was paid nothing at all -- `eligible` was a cliff, and
--      SIM lost a whole prize for registering his squad four hours and
--      fifty-two minutes late. He is now paid his place in proportion to the
--      fixtures his own squad played.
--
-- PROMOTION AND RELEGATION ARE NOT TOUCHED. `eligible` still decides those,
-- by the same comparison, in the same place. Only the prize reads the share.
--
-- WHAT THIS FILE DOES TO THE DATABASE. Three things, and nothing else:
--
--   a. season_results gains `played_under_manager integer` -- nullable, no
--      default, NOT backfilled.
--   b. apply_rollover carries that one field from the frozen plan onto the
--      row, by a guarded splice of the installed body.
--   c. season_results_match_frozen_plan compares it too, so a rebuilt plan
--      cannot write a different share while a rollover is frozen.
--
-- It moves no coins, pays no prize, changes no wage rate and does not touch
-- the wage activation row. Release B stays off.
--
-- ===========================================================================
-- WHY THE NUMERATOR IS CAPTURED AT ROLLOVER TIME AND NOWHERE ELSE
--
-- apply_rollover step 4 runs `delete from matches where season_id = v_old`
-- (004:145). The prize is not worked out there: ageIfDue runs afterwards and
-- computes it from a season that is already closed. So by the time anything
-- knows what a prize should be, the fixtures it would have to count are gone,
-- and `match_archive` (048) keeps scores and names but not managers.
--
-- There is no ownership-history table of any kind, and `clubs` has no
-- `claimed_at`: NOTHING records who held a club earlier in a season or when
-- they left. That is why a previous manager is paid nothing -- not as a
-- policy, but because no record identifies him. His share is never created,
-- so a duplicate payment to a former and a current manager is impossible by
-- construction. The club's prize is simply partly unpaid, and the remainder
-- must NOT roll to the new manager.
--
-- The one field therefore travels in the frozen plan beside `manager_id`:
-- who is paid and for how much of the season, decided together, by one pass
-- of buildRolloverPlan, while the fixtures still exist.
--
-- ===========================================================================
-- ZERO IS NOT NULL, AND THE COLUMN HAS NO DEFAULT SO THAT IT CANNOT BECOME
-- ONE
--
--   0     a measurement: none of this club's fixtures were played by this
--         manager's squad. Paid nothing, which is what the old gate did.
--   null  no measurement exists -- a row written before this file, or a plan
--         frozen by older code and resumed. The prize falls back to the OLD
--         `eligible` gate, in full or not at all. No share is guessed, and
--         nothing is backfilled: the fixtures those rows would need are
--         deleted, so a backfill could only be an invention.
--
-- ===========================================================================
-- WHAT THE SHARE IS MEASURED FROM  (the counting is in lib/rollover.ts)
--
--   share = completed league fixtures whose coalesce(started_at, match_date)
--           fell at or after the club's squad_selected_at
--           over the club's completed league fixtures that season
--
--   started_at (010) is the instant the engine actually kicked off. It is
--   null on exactly one route -- forfeit_fixture (085:130) takes a fixture
--   from scheduled straight to completed without the engine -- and for a
--   fixture nobody played, the date it was due is the only fact there is.
--
--   A FORFEIT COUNTS IN BOTH HALVES. 085:153-168 already does
--   `played = played + 1` for a walkover and a double forfeit alike, so the
--   league table charged the club with it; leaving it out of the numerator
--   only would dock a manager for a fixture he was counted for.
--
--   squad_selected_at IS NOT A TAKEOVER TIME. It is when THIS manager's
--   squad was registered: a one-time slot (replace_squad, 003), refused a
--   second time by the squad-select route, set back to null by claimClub for
--   the next manager. The measure is therefore conservative on purpose -- a
--   fixture played between a claim and the squad going in was played with
--   the setup the club was handed, and is not credited.
--
-- ===========================================================================
-- THE BASELINE, AND WHY THIS IS A SPLICE
--
-- apply_rollover IS NOT THIS REPOSITORY'S 004. The body running on
-- production differs from 004 in two places, both in step 8: it reads the
-- club's planned formation and tactic from the plan instead of writing
-- '4-4-2' and 'balanced', and its player insert carries the goalkeeper's
-- profile, handling, reflexes and kicking. Both were hand-applied; both
-- matter. A `create or replace` from a file would silently undo them, which
-- is exactly what 086 did to the coin rates and took a production capture to
-- catch.
--
-- So the installed text is edited in place, through splice_once, which
-- refuses unless its anchor appears EXACTLY ONCE. The anchor used here is
-- step 3's season_results insert, which is identical in 004 and in the
-- production body -- the two differences are both in step 8.
--
-- AND THE BODY'S md5 IS CHECKED AGAINST A LIST OF REVIEWED BASELINES before
-- the splice runs, because "the anchor matched" says nothing about the other
-- two hundred lines. Both accepted values are recorded below. If neither
-- matches, this file REFUSES and prints what it found: run 114_PREFLIGHT.sql,
-- review the difference, and add the md5 here in a reviewed commit. The
-- escape hatch is a code change, not a flag.
--
--   6fdba0593997f8ff46607c8bd52a2cbc
--     PRODUCTION. Production reported md5(pg_get_functiondef()) =
--     414d11a641cf342dcd5ee8aa8bba158c on 15 November 2026; that is the same
--     text with CRLF line endings, because it was pasted into the SQL editor
--     out of a Windows checkout. LF-normalised it is this value. The
--     comparison is made over LF-normalised text at both ends for that
--     reason, exactly as splice_once and 111's verification do.
--
--   3f351d342390443ad49cc4a015bd8474
--     THE BENCH, read 26 November 2026. The bench carries 004's own text, so
--     it is a different body from production's and a different md5. Both are
--     reviewed; both are accepted; the splice does the same thing to either.
--
-- A READING CAN EXPIRE. If somebody hand-edits apply_rollover between now
-- and release day, neither value will match and this file will refuse. That
-- is the intended outcome, not a fault.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. THE COLUMN
-- ---------------------------------------------------------------------------

alter table public.season_results
  add column if not exists played_under_manager integer;

comment on column public.season_results.played_under_manager is
  'How many of this club''s completed league fixtures were played at or after '
  'the present manager''s squad setup: the numerator of the prize share, with '
  '`played` as the denominator. Counted at rollover time by '
  'buildRolloverPlan, because apply_rollover deletes the fixtures. NULLABLE '
  'WITH NO DEFAULT ON PURPOSE: 0 means "none of them", null means "never '
  'measured", and a null row is paid by the old `eligible` gate rather than '
  'have a share guessed for it. Never backfilled.';


-- ---------------------------------------------------------------------------
-- 2. THE SPLICE HELPERS
--
-- 113 created these and dropped them again at the end of its own run
-- (113:3360-3361), so they are not there to be used. Re-created here
-- verbatim and dropped again at the foot of this file, for the same reason
-- 113 gave: they are a tool for installing a migration, not part of the
-- schema, and nothing should be able to call them afterwards.
-- ---------------------------------------------------------------------------

create or replace function public.one_def(p_name text)
returns text language plpgsql as $function$
declare v text; n integer;
begin
  select count(*) into n from pg_proc p
    join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.proname = p_name;
  if n <> 1 then
    raise exception '114: expected exactly one public.%, found %', p_name, n;
  end if;
  select pg_get_functiondef(p.oid) into v from pg_proc p
    join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.proname = p_name;
  return v;
end;
$function$;

create or replace function public.splice_once(
  p_name text, p_find text, p_replace text, p_marker text
)
returns text language plpgsql as $function$
declare v text; n integer; m text;
begin
  /**
   * CARRIAGE RETURNS ARE STRIPPED FROM BOTH SIDES FIRST, which is 113's
   * hard-won rule and not a nicety. A body installed through the SQL editor
   * keeps the editor's CRLF endings; the submitted anchor carries them too.
   * Strip one side only and the splice reports "found 0" against a body that
   * plainly contains the text -- which is how 113_DRY_RUN aborted on
   * production on 25 November while every bench run passed, because the
   * bench submits the file's own LF bytes through node-postgres.
   *
   * A carriage return is the only character treated as insignificant, on
   * both sides equally. Nothing is trimmed, folded or made case-insensitive,
   * and a wrong anchor still refuses.
   */
  v := replace(public.one_def(p_name), chr(13), '');
  p_find    := replace(p_find,    chr(13), '');
  p_replace := replace(p_replace, chr(13), '');
  m := '/* ' || p_marker || ' */';
  if position(m in v) > 0 then return p_name || ': already'; end if;
  n := (length(v) - length(replace(v, p_find, ''))) / length(p_find);
  if n <> 1 then
    raise exception '114: expected "%" exactly once in %, found %',
      p_find, p_name, n;
  end if;
  execute replace(v, p_find, p_replace);
  return p_name || ': spliced';
end;
$function$;


-- ---------------------------------------------------------------------------
-- 3. THE BASELINE GUARD
-- ---------------------------------------------------------------------------

do $do$
declare
  v_body text;
  v_md5  text;
  v_ok   text[] := array[
    '6fdba0593997f8ff46607c8bd52a2cbc',   /* production, 15 Nov 2026 */
    '3f351d342390443ad49cc4a015bd8474'    /* the bench, 26 Nov 2026 */
  ];
begin
  v_body := replace(public.one_def('apply_rollover'), chr(13), '');
  v_md5  := md5(v_body);

  if position('/* 114-1 */' in v_body) > 0 then
    raise notice '114: apply_rollover already carries 114-1. Baseline check skipped; the splice below will report "already".';
  elsif not (v_md5 = any(v_ok)) then
    raise exception
      '114: apply_rollover is not a reviewed baseline. Found md5 % over '
      'LF-normalised pg_get_functiondef, which is neither of the two values '
      'recorded in this file. REFUSING to splice a body nobody has read. Run '
      '114_PREFLIGHT.sql, review the difference against migration 004 and '
      'the notes in this header, then add the md5 to v_ok in a reviewed '
      'commit.', v_md5;
  else
    raise notice '114: apply_rollover baseline % accepted.', v_md5;
  end if;
end $do$;


-- ---------------------------------------------------------------------------
-- 4. apply_rollover CARRIES THE FIELD
--
-- One field added in three places in one statement: the insert's column
-- list, the select list, and the recordset signature. Nothing else in the
-- two-hundred-line body is read or rewritten.
--
-- A PLAN THAT DOES NOT CARRY THE KEY STILL WORKS, and that is the whole
-- point of doing it this way: jsonb_to_recordset yields NULL for a key the
-- object does not have, so an old frozen plan resumed after this file is
-- installed writes null -- the "never measured" value -- and the prize falls
-- back to the old gate. The rollover completes. Nothing is estimated.
-- ---------------------------------------------------------------------------

do $do$
declare r text;
begin
  r := public.splice_once('apply_rollover',
$anchor$  insert into season_results (season_id, season_number, club_id, manager_id,
    club_name, league_name, tier, position, played, won, drawn, lost,
    goals_for, goals_against, points, outcome, eligible)
  select v_old, v_old_number, r.club_id, r.manager_id, r.club_name, r.league_name,
         r.tier, r.position, r.played, r.won, r.drawn, r.lost,
         r.goals_for, r.goals_against, r.points, r.outcome, r.eligible
    from jsonb_to_recordset(coalesce(p_plan->'results', '[]'::jsonb)) as r(
      club_id uuid, manager_id uuid, club_name text, league_name text, tier text,
      position integer, played integer, won integer, drawn integer, lost integer,
      goals_for integer, goals_against integer, points integer,
      outcome text, eligible boolean);$anchor$,
$repl$  /* 114-1 */
  insert into season_results (season_id, season_number, club_id, manager_id,
    club_name, league_name, tier, position, played, won, drawn, lost,
    goals_for, goals_against, points, outcome, eligible, played_under_manager)
  select v_old, v_old_number, r.club_id, r.manager_id, r.club_name, r.league_name,
         r.tier, r.position, r.played, r.won, r.drawn, r.lost,
         r.goals_for, r.goals_against, r.points, r.outcome, r.eligible,
         r.played_under_manager
    from jsonb_to_recordset(coalesce(p_plan->'results', '[]'::jsonb)) as r(
      club_id uuid, manager_id uuid, club_name text, league_name text, tier text,
      position integer, played integer, won integer, drawn integer, lost integer,
      goals_for integer, goals_against integer, points integer,
      outcome text, eligible boolean, played_under_manager integer);$repl$,
    '114-1');
  raise notice '%', r;
end $do$;


-- ---------------------------------------------------------------------------
-- 5. THE FROZEN PLAN GUARDS THE SHARE TOO
--
-- 075's trigger refuses any season_results row that disagrees with the
-- frozen plan -- same club, same position, same outcome, same eligibility.
-- The share is now part of the recorded verdict, so it joins that list:
-- otherwise a rebuilt plan could write a different numerator for a season a
-- frozen plan had already decided, which is the exact failure 075 exists to
-- stop.
--
-- `is not distinct from`, NOT `=`. AN OLD FROZEN PLAN HAS NO SUCH KEY: the
-- recordset yields null on that side, apply_rollover writes null on the
-- other, and `null = null` is NULL -- so `=` would make `not exists` true
-- and ABORT AN OTHERWISE VALID ROLLOVER on the first resumed plan after
-- install. `is not distinct from` treats two nulls as agreeing, which is the
-- truth of the matter: neither says anything.
--
-- Spliced, not replaced, for 004's reason: the installed body is the one
-- that must be preserved, whatever has been done to it by hand.
-- ---------------------------------------------------------------------------

do $do$
declare r text;
begin
  r := public.splice_once('season_results_match_frozen_plan',
$anchor$        as r(club_id uuid, position integer, outcome text, eligible boolean)
     where r.club_id  = new.club_id
       and r.position = new.position
       and r.outcome  = new.outcome
       and r.eligible = new.eligible$anchor$,
$repl$        /* 114-2 */
        as r(club_id uuid, position integer, outcome text, eligible boolean,
             played_under_manager integer)
     where r.club_id  = new.club_id
       and r.position = new.position
       and r.outcome  = new.outcome
       and r.eligible = new.eligible
       and r.played_under_manager is not distinct from new.played_under_manager$repl$,
    '114-2');
  raise notice '%', r;
end $do$;


-- ---------------------------------------------------------------------------
-- 6. THE HELPERS GO AGAIN
-- ---------------------------------------------------------------------------

drop function if exists public.splice_once(text, text, text, text);
drop function if exists public.one_def(text);


-- ---------------------------------------------------------------------------
-- 7. WHAT TO CHECK AFTERWARDS
--
-- 114_VERIFY_APPLIED.sql, which asserts the column exists and is nullable
-- with no default, that both splices are present exactly once, that no row
-- was backfilled, and that nothing was paid.
-- ---------------------------------------------------------------------------

do $do$
begin
  raise notice '114: installed. Every place pays; a part season pays in part.';
  raise notice '114: no coins moved, no prize paid, no wage rate touched.';
  raise notice '114: deploy the application AFTER this file, never before -- ';
  raise notice '114: ageIfDue selects played_under_manager by name.';
end $do$;
-- >>> MIGRATION VERBATIM ENDS

commit;

-- Now run 114_VERIFY_APPLIED.sql. Then, and only then, deploy the application.
