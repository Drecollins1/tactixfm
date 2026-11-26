-- 114_PREFLIGHT.sql
--
-- ===========================================================================
-- READ-ONLY.  ONE STATEMENT.  ONE GRID.
--
-- A single SELECT. It opens no transaction, creates nothing, alters nothing
-- and writes nothing anywhere. ACCESS SHARE on the catalogues and on four
-- tables, so it is safe while matches are live.
--
-- WHO RUNS IT: Ola, in the Supabase SQL editor, on the project about to be
-- installed into. It READS. Run it on the day, in the hour, immediately
-- before pasting 114_RELEASE_DAY.sql -- and again if anything delays you.
--
-- READ THE LAST ROW. `>>> INSTALL VERDICT` is OPEN only when every gate
-- above it is ok. Anything else names what is holding it.
-- ===========================================================================
--
-- THE GATES, AND WHY EACH ONE IS THERE
--
--   THE CAPTURED BASELINES ARE UNCHANGED. 114 splices two installed bodies.
--   The capture taken on 26 November 2026 at 10:41 London is what the
--   rollback restores, and it is what the rehearsal was run against. If
--   either body has been touched since, the capture is stale: the splice
--   would edit text nobody has reviewed, and the rollback would later
--   restore the OLD text over somebody's fix. 105 records exactly that
--   happening to apply_rollover. A DIFFERS row stops the release until the
--   change is explained and the capture retaken.
--
--   NOTHING IS BEING PLAYED. Zero live, zero in_progress.
--
--   NOTHING IS OVERDUE. A scheduled fixture whose kickoff has passed is a
--   match the scheduler is about to start.
--
--   AT LEAST 25 MINUTES TO THE NEXT KICKOFF. Twenty-five, not fifteen.
--
--   AND A NEXT KICKOFF MUST EXIST.
--
--     THIS IS THE ONE PLACE THIS FILE DEPARTS FROM 113's. 113_WHEN_TO_RECHECK
--     reads `when (select count(*) from nxt) = 0 then 'ok'` -- no fixture
--     ahead, therefore all the time in the world. That is the wrong way
--     round. An empty fixture list is not quiet; it is unexplained. It means
--     the season has run out, or the rollover is imminent, or the fixtures
--     failed to generate -- every one of which is a worse moment to install
--     than a Tuesday afternoon, not a better one. So here it HOLDS, and
--     somebody says out loud which of those it is before anything is pasted.
--
--   NO ROLLOVER IS FROZEN. A plan frozen before 114 has no share in it. It
--   resumes correctly -- that case is tested -- but a rollover in flight is
--   not the moment.
--
--   NO CLOSED SEASON IS WAITING TO BE AGED. A season sitting there is a
--   prize waiting to be paid, and which rules pay it would depend on when
--   the paste landed.
--
--   114 HAS NOT ALREADY RUN, and no row carries a share yet. 114 backfills
--   nothing: every existing row must still be null.
--
-- Times are London. A READING EXPIRES: a friendly arranged this afternoon or
-- a match that runs long moves the answer. Nothing may be pasted on the
-- strength of a reading taken an hour ago.

with
ar as (
  select replace(pg_get_functiondef(p.oid), chr(13), '') as body
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'apply_rollover'
),
fp as (
  select replace(pg_get_functiondef(p.oid), chr(13), '') as body
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'season_results_match_frozen_plan'
),
-- THE WHOLE ANCHOR, not a proxy. A short substring can appear once while the
-- multi-line anchor splice_once actually looks for does not: one changed
-- space anywhere in it is enough.
--
-- AND THE ANCHOR IS LF-NORMALISED TOO, which is the whole of the lesson 113
-- learned the hard way and this file had to learn again on 26 November 2026:
-- the first run of it on production reported 0 hits for both anchors while
-- both md5s matched their baselines exactly -- a flat contradiction, since
-- the capture's own checker had found each anchor exactly once in that very
-- text. The body was being stripped of carriage returns and the anchor was
-- not. THE SQL EDITOR SUBMITS CRLF. The file on disk is LF, so every bench
-- run through node-postgres passed and proved nothing about the paste path.
-- Strip both sides or match nothing, exactly as splice_once does.
atxt as (
  select replace(
$ar$  insert into season_results (season_id, season_number, club_id, manager_id,
    club_name, league_name, tier, position, played, won, drawn, lost,
    goals_for, goals_against, points, outcome, eligible)
  select v_old, v_old_number, r.club_id, r.manager_id, r.club_name, r.league_name,
         r.tier, r.position, r.played, r.won, r.drawn, r.lost,
         r.goals_for, r.goals_against, r.points, r.outcome, r.eligible
    from jsonb_to_recordset(coalesce(p_plan->'results', '[]'::jsonb)) as r(
      club_id uuid, manager_id uuid, club_name text, league_name text, tier text,
      position integer, played integer, won integer, drawn integer, lost integer,
      goals_for integer, goals_against integer, points integer,
      outcome text, eligible boolean);$ar$, chr(13), '') as ar_t,
         replace(
$fp$        as r(club_id uuid, position integer, outcome text, eligible boolean)
     where r.club_id  = new.club_id
       and r.position = new.position
       and r.outcome  = new.outcome
       and r.eligible = new.eligible$fp$, chr(13), '') as fp_t
),
sched as (
  select m.id, m.match_date, m.status
    from matches m
   where m.status in ('scheduled', 'live', 'in_progress')
),
nxt as (
  select match_date from sched
   where status = 'scheduled' and match_date > now()
   order by match_date limit 1
),
checks as (

  -- ---- the captured baselines ------------------------------------------
  select 1 as ord, 'BASELINE' as sect,
         'apply_rollover md5 (LF-normalised)' as item,
         coalesce((select md5(body) from ar), '(no such function)') as value,
         case
           when (select count(*) from ar) <> 1 then 'STOP'
           when (select md5(body) from ar) = '6fdba0593997f8ff46607c8bd52a2cbc'
             then 'ok'
           else 'STOP'
         end as verdict,
         'must equal 6fdba0593997f8ff46607c8bd52a2cbc -- captured from '
         'production 26 Nov 2026 10:41 London, and the figure the 105 audit '
         'recorded on 15 November. DIFFERS means the body was touched since: '
         'do not install, retake the capture and review what changed.' as note
  union all
  select 2, 'BASELINE', 'frozen-plan trigger md5 (LF-normalised)',
         coalesce((select md5(body) from fp), '(no such function)'),
         case
           when (select count(*) from fp) <> 1 then 'STOP'
           when (select md5(body) from fp) = '922182b5bdedc1c529072d8851623a6b'
             then 'ok'
           else 'STOP'
         end,
         'must equal 922182b5bdedc1c529072d8851623a6b -- the same capture. '
         'This is 075''s text to the character.'
  union all
  select 3, 'BASELINE', 'the season_results insert anchor',
         coalesce((select ((length(ar.body) - length(replace(ar.body, atxt.ar_t, '')))
                           / length(atxt.ar_t))::text from ar, atxt), '0'),
         case when (select (length(ar.body) - length(replace(ar.body, atxt.ar_t, '')))
                           / length(atxt.ar_t) from ar, atxt) = 1 then 'ok' else 'STOP' end,
         'splice_once refuses at anything but exactly 1. Both sides are '
         'LF-normalised here: 0 against a matching md5 would mean this file '
         'was comparing CRLF with LF, not that the body had changed.'
  union all
  select 4, 'BASELINE', 'the frozen-plan eligibility anchor',
         coalesce((select ((length(fp.body) - length(replace(fp.body, atxt.fp_t, '')))
                           / length(atxt.fp_t))::text from fp, atxt), '0'),
         case when (select (length(fp.body) - length(replace(fp.body, atxt.fp_t, '')))
                           / length(atxt.fp_t) from fp, atxt) = 1 then 'ok' else 'STOP' end,
         'likewise'
  union all
  select 5, 'BASELINE', '114 has not already run',
         case when (select position('/* 114-1 */' in body) > 0 from ar)
               or (select position('/* 114-2 */' in body) > 0 from fp)
              then 'A MARKER IS PRESENT' else 'no marker' end,
         case when (select position('/* 114-1 */' in body) > 0 from ar)
               or (select position('/* 114-2 */' in body) > 0 from fp)
              then 'STOP' else 'ok' end,
         'a marker here means 114 is already installed; re-running it is a '
         'no-op, but find out who ran it before doing anything else'

  -- ---- the window ------------------------------------------------------
  union all
  select 10, 'WINDOW', 'live or in_progress now',
         (select count(*)::text from sched where status in ('live', 'in_progress')),
         case when (select count(*) from sched where status in ('live','in_progress')) = 0
              then 'ok' else 'STOP' end,
         'must be 0'
  union all
  select 11, 'WINDOW', 'overdue and unplayed',
         (select count(*)::text from sched where status = 'scheduled' and match_date < now()),
         case when (select count(*) from sched where status = 'scheduled'
                      and match_date < now()) = 0 then 'ok' else 'STOP' end,
         'a scheduled fixture whose kickoff has passed is one the scheduler '
         'is about to start'
  union all
  select 12, 'WINDOW', 'a next kickoff exists at all',
         case when (select count(*) from nxt) = 1 then 'yes' else 'NONE SCHEDULED' end,
         case when (select count(*) from nxt) = 1 then 'ok' else 'STOP' end,
         'NO FUTURE FIXTURE DOES NOT MEAN OPEN. An empty fixture list is '
         'unexplained, not quiet: the season has run out, the rollover is '
         'imminent, or the fixtures failed to generate. Say which, out loud, '
         'before anything is pasted. (113_WHEN_TO_RECHECK treats this as ok; '
         'that is the one thing this file does differently.)'
  union all
  select 13, 'WINDOW', 'minutes to the next kickoff',
         coalesce((select floor(extract(epoch from (match_date - now())) / 60)::int::text
                     from nxt), 'none scheduled'),
         case when (select count(*) from nxt) = 0 then 'STOP'
              when (select floor(extract(epoch from (match_date - now())) / 60)
                      from nxt) >= 25 then 'ok'
              else 'STOP' end,
         'at least 25. Twenty-five, not fifteen.'
  union all
  select 14, 'WINDOW', 'the next kickoff (London)',
         coalesce((select to_char(match_date at time zone 'Europe/London',
                                  'Dy DD Mon HH24:MI') from nxt), '(none)'),
         'note', 'for the record'
  union all
  select 15, 'WINDOW', 'now (London)',
         to_char(now() at time zone 'Europe/London', 'Dy DD Mon HH24:MI'),
         'note', 'a reading expires; re-run this immediately before pasting'

  -- ---- nothing else in flight ------------------------------------------
  union all
  select 20, 'IN FLIGHT', 'a rollover frozen right now',
         (select count(*)::text from rollover_plan),
         case when (select count(*) from rollover_plan) = 0 then 'ok' else 'STOP' end,
         'a plan frozen before 114 carries no share. It resumes correctly, '
         'and that is tested -- but a rollover in flight is not the moment.'
  union all
  select 21, 'IN FLIGHT', 'closed seasons not yet aged',
         (select count(*)::text from seasons where is_active = false and aged_at is null),
         case when (select count(*) from seasons where is_active = false
                      and aged_at is null) = 0 then 'ok' else 'STOP' end,
         'a season waiting here is a prize waiting to be paid, and which '
         'rules pay it would depend on when the paste landed'

  -- ---- the column ------------------------------------------------------
  union all
  select 30, 'COLUMN', 'played_under_manager already present',
         (select count(*)::text from information_schema.columns
           where table_schema = 'public' and table_name = 'season_results'
             and column_name = 'played_under_manager'),
         case when (select count(*) from information_schema.columns
                     where table_schema = 'public' and table_name = 'season_results'
                       and column_name = 'played_under_manager') = 0
              then 'ok' else 'STOP' end,
         'expected 0 before a first install'
  union all
  -- read through to_jsonb so this runs before the column exists as well as
  -- after: a row with no such key simply has no such key
  select 31, 'COLUMN', 'rows that already carry a share',
         (select count(*)::text from season_results s
           where (to_jsonb(s) ->> 'played_under_manager') is not null),
         case when (select count(*) from season_results s
                     where (to_jsonb(s) ->> 'played_under_manager') is not null) = 0
              then 'ok' else 'STOP' end,
         '114 backfills nothing. Every existing row must still be null.'
  union all
  select 32, 'COLUMN', 'season_results rows that must survive',
         (select count(*)::text from season_results),
         'note',
         'the install adds a nullable column and touches no row. Read this '
         'number now and again in 114_VERIFY_APPLIED.sql.'

  -- ---- what is true either way -----------------------------------------
  union all
  select 40, 'STANDING', 'wage charging is on',
         (select case when exists (select 1 from wage_activation) then 'YES' else 'no' end),
         'note',
         'if YES, a prize settles arrears first and a manager holding more '
         'than one club raises WAGE_PRIZE_AMBIGUOUS. 114 changes neither. '
         'Release B stays off and BASE 22 is unchanged.'
  union all
  select 41, 'STANDING', 'managers not holding exactly one club',
         (select count(*)::text from (
            select m.id from managers m
              left join clubs c on c.claimed_by = m.id
             group by m.id having count(c.id) <> 1) x),
         'note',
         'a standing notice while charging is off; each one refuses its '
         'prize once charging is on. Not a gate for 114.'
)

select c.ord, c.sect, c.item, c.value, c.verdict, c.note from checks c
union all
select 99, 'VERDICT', '>>> INSTALL VERDICT',
       case when (select count(*) from checks where verdict = 'STOP') = 0
            then 'OPEN' else 'HOLD' end,
       case when (select count(*) from checks where verdict = 'STOP') = 0
            then 'OPEN' else 'HOLD' end,
       case when (select count(*) from checks where verdict = 'STOP') = 0
            then 'Every gate is ok. Paste 114_RELEASE_DAY.sql now, then run '
                 '114_VERIFY_APPLIED.sql, then deploy the application. Never '
                 'the application first.'
            else 'HOLDING on: ' || (select string_agg(item, '; ' order by ord)
                                      from checks where verdict = 'STOP')
       end
 order by 1;
