-- WHEN TO RECHECK, FOR 113 -- read-only. Run this FIRST, days before, to
-- pick the hour. It changes nothing and it is not the release gate.
--
-- 113_RELEASE_DAY.sql is the gate, and only its `>>> WINDOW VERDICT` row
-- opens a release. This file answers a different question: when is the next
-- gap long enough to be worth sitting down for?
--
-- THE THREE CONDITIONS ARE UNCHANGED, and all three must hold at the moment
-- the migration is pasted:
--
--   1. no match live or in_progress
--   2. nothing scheduled in the past and still unplayed
--   3. at least 25 minutes before the next kickoff
--
-- 113 IS THE HEAVIEST RELEASE OF THE FOUR. It creates eight tables and
-- replaces ten deployed function bodies, finish_matches among them -- the
-- function that settles a match. Applying it while one is being played is
-- the single worst moment available, and the gaps between rounds are two
-- hours wide, so there is no reason to be near one.
--
-- A READING EXPIRES. These are the fixtures as they stand now; a friendly
-- arranged this afternoon, a forfeit resolved, or a match that runs long
-- all move the answer. Re-read 113_RELEASE_DAY.sql on the day, in the hour,
-- and do not paste anything on the strength of this file alone.

with
sched as (
  select m.id, m.match_date, m.status,
         coalesce(l.name, '(friendly)') as league
    from matches m
    left join leagues l on l.id = m.league_id
   where m.status in ('scheduled','live','in_progress')
),
nxt as (
  select match_date from sched where status = 'scheduled'
     and match_date > now() order by match_date limit 1
),
gaps as (
  select s.match_date as kickoff,
         lead(s.match_date) over (order by s.match_date) as following,
         floor(extract(epoch from (
           lead(s.match_date) over (order by s.match_date) - s.match_date
         )) / 60)::int as minutes
    from (select distinct match_date from sched
           where status = 'scheduled' and match_date > now()) s
)

select * from (
select 0 as sort, 'live or in_progress now' as item, count(*)::text as value,
       case when count(*) = 0 then 'ok' else 'WAIT' end as verdict
  from sched where status in ('live','in_progress')
union all
select 1, 'overdue and unplayed', count(*)::text,
       case when count(*) = 0 then 'ok' else 'WAIT' end
  from sched where status = 'scheduled' and match_date < now()
union all
select 2, 'minutes to the next kickoff',
       coalesce((select floor(extract(epoch from (match_date - now())) / 60)::int
                   from nxt)::text, 'none scheduled'),
       case when (select count(*) from nxt) = 0 then 'ok'
            when (select floor(extract(epoch from (match_date - now())) / 60)
                    from nxt) >= 25 then 'ok' else 'WAIT' end
union all
select 3, 'the next kickoff (WAT)',
       coalesce((select to_char(match_date at time zone 'Africa/Lagos',
                                'Dy DD Mon HH24:MI') from nxt), '—'), ''
union all
/* the next few gaps wide enough to sit down in, soonest first */
select 10 + (row_number() over (order by kickoff))::int,
       'a gap starts (WAT)',
       to_char(kickoff at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI'),
       minutes || ' min until the following kickoff'
  from gaps
 where minutes >= 40
) z
 order by sort
 limit 14;
