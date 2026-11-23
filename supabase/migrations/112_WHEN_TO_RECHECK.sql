-- WHEN TO RECHECK, FOR 112 -- read-only. Run on PRODUCTION. Writes nothing.
--
-- 110's copy of this file, with ONE thing changed: the line at the bottom
-- that says which release-day file to come back and run. 110's said
-- 110_RELEASE_DAY.sql, and a handoff that names the wrong release-day file
-- is a mistake this release has already made once. 110's own copy is left
-- exactly as it is.
--
-- NOT A GATE AND NOT A MIGRATION. This file exists only so the big
-- release-day file does not have to be pasted every six minutes while a round
-- plays out. It says where the round ends and where the next one starts, so a
-- sensible moment to come back can be picked.
--
-- EVERYTHING IT CALLS A WINDOW IS AN ESTIMATE. It reads the fixture list,
-- which is a plan, and adds the engine's own 6-7 minutes to a kickoff to guess
-- a finish. A settled window is a READING, and only
-- 112_RELEASE_DAY.sql's `>>> WINDOW VERDICT` row is that reading. Nothing
-- here authorises a write, however clear it looks:
--
--   estimated finish   arithmetic on scheduled times. The scheduler can be
--                      late (that is what `overdue unplayed` catches), a match
--                      can run long, and a fixture can be added.
--   observed settled   zero live or in_progress, zero overdue unplayed, and
--                      25+ minutes to the next kickoff, read on the day.
--
-- A ROUND IS BATCHES OF FIVE EVERY SIX MINUTES, each lasting 6-7 real
-- minutes, so two batches overlap and a dozen matches can be live at once.
-- The round's end is therefore found as the last kickoff before the first gap
-- of 25 minutes or more -- the same 25 the release gate uses.

with
live as (
  select count(*)::int as n,
         min(started_at)  as first_started,
         max(started_at)  as last_started
    from matches
   where status in ('live', 'in_progress')
),
b as (
  select match_date as off, count(*)::int as n
    from matches
   where status = 'scheduled' and match_date > now()
   group by match_date
   order by match_date
   limit 40
),
bg as (
  select b.*,
         row_number() over (order by off)              as k,
         off - lag(off) over (order by off)            as gap_before
    from b
),
/* The first batch that is separated from the one before it by 25+ minutes
   starts the NEXT round. The batch before it is where this round ends. */
split as (
  select min(k) as k from bg where gap_before >= interval '25 minutes'
),
edges as (
  select
    (select max(off) from bg
      where k < coalesce((select k from split), 2147483647))  as round_last_off,
    (select off from bg
      where k = (select k from split))                        as next_round_off,
    (select max(k) from bg)                                   as batches
),
est as (
  select e.*,
         l.n as live_now, l.first_started, l.last_started,
         /* 7 minutes is the engine's own worst case for a match. */
         greatest(
           coalesce(e.round_last_off, now()) + interval '7 minutes',
           coalesce(l.last_started, now()) + interval '7 minutes'
         )                                   as est_all_done,
         e.next_round_off - interval '25 minutes' as est_latest_start
    from edges e cross join live l
),
rows_out as (
  select 1 as seq, 'read at (UTC)' as item, now()::text as value,
         'an estimate made now, not a verdict' as note
  union all
  select 1, 'read at (WAT)',
         to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'), ''

  /* ------------------------------------------------------------- live now */
  union all
  select 2, 'live or in_progress now', est.live_now::text,
         case when est.live_now = 0 then 'none on a pitch at this instant'
              else 'a round is in flow' end
    from est
  union all
  select 2, 'earliest of them started (UTC)',
         coalesce(est.first_started::text, 'n/a'), '' from est
  union all
  select 2, 'latest of them started (UTC)',
         coalesce(est.last_started::text, 'n/a'),
         'a match lasts 6-7 real minutes' from est

  /* ------------------------------------------------- the batches to come */
  union all
  /* THE DATE IS PART OF THE LABEL, not just the time. A round is usually
     intra-day, but the next one can be tomorrow -- and `batch 06 at 08:00Z`
     with no date is exactly how a release gets pasted on the wrong day. */
  select 3, 'batch ' || lpad(bg.k::text, 2, '0') || ' at '
         || to_char(bg.off, 'DD Mon HH24:MI') || 'Z ('
         || to_char(bg.off at time zone 'Africa/Lagos', 'DD Mon HH24:MI')
         || ' WAT)',
         bg.n::text || ' match' || case when bg.n = 1 then '' else 'es' end,
         case when bg.gap_before is null then 'the next kickoff'
              when bg.gap_before >= interval '25 minutes'
                then '>>> ' || floor(extract(epoch from bg.gap_before) / 60)::text
                  || ' min after the previous batch -- THE ROUND ENDS BEFORE THIS'
              else '+' || floor(extract(epoch from bg.gap_before) / 60)::text
                || ' min' end
    from bg
  union all
  select 3, 'no scheduled fixture ahead', '(none)',
         'nothing is queued. Check whether the season is played out and a'
         || ' rollover is due -- that is a different question, and the'
         || ' rollover reading answers it'
   where not exists (select 1 from bg)

  /* -------------------------------------------------------- the estimate */
  union all
  select 4, 'this round''s last kickoff (UTC)',
         coalesce(est.round_last_off::text, 'n/a -- no round ahead'),
         'scheduled, not observed' from est
  union all
  select 4, 'ESTIMATED all matches done (UTC)',
         est.est_all_done::text,
         'last kickoff + 7 min. AN ESTIMATE. The scheduler can be late and a'
         || ' match can run long' from est
  union all
  select 5, 'next round''s first kickoff (UTC)',
         coalesce(est.next_round_off::text,
                  'not within the next ' || est.batches::text || ' batches'),
         'the thing the 25 minutes is measured to' from est
  union all
  select 5, 'ESTIMATED latest safe start (UTC)',
         coalesce(est.est_latest_start::text, 'open-ended on this reading'),
         'next round''s first kickoff minus 25 min' from est
  union all
  select 6, '>>> ESTIMATED WINDOW (NOT A VERDICT)',
         case
           when est.round_last_off is null
             then 'no round ahead to wait for -- read the release-day file now'
           when est.next_round_off is null
             then 'from about ' || to_char(est.est_all_done, 'DD Mon HH24:MI')
               || 'Z ('
               || to_char(est.est_all_done at time zone 'Africa/Lagos',
                          'DD Mon HH24:MI')
               || ' WAT), open-ended: no next round within the batches read'
           when est.est_latest_start <= est.est_all_done
             then 'NONE in this gap -- the next round starts too soon after'
               || ' this one ends. Look further down the batch list'
           else 'about ' || to_char(est.est_all_done, 'DD Mon HH24:MI') || 'Z to '
             || to_char(est.est_latest_start, 'DD Mon HH24:MI') || 'Z ('
             || to_char(est.est_all_done at time zone 'Africa/Lagos',
                        'DD Mon HH24:MI')
             || ' - '
             || to_char(est.est_latest_start at time zone 'Africa/Lagos',
                        'DD Mon HH24:MI')
             || ' WAT), about '
             || floor(extract(epoch from
                  (est.est_latest_start - est.est_all_done)) / 60)::text
             || ' min wide'
         end,
         'COME BACK THEN AND RUN 112_RELEASE_DAY.sql. That file''s'
         || ' >>> WINDOW VERDICT is the only thing that opens the release'
    from est
)
select seq, item, value, note from rows_out order by seq, item, value;
