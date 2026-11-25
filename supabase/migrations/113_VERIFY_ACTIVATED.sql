-- 113_VERIFY_ACTIVATED.sql -- READ-ONLY. Run straight after
-- 113_ACTIVATE.sql, from a fresh session, and read every row.
--
-- WHO RUNS IT: Ola. IT READS ONLY: every row is a select.
--
-- 113_ACTIVATE.sql asserts all of this inside its own transaction, so a
-- violation there aborts and nothing commits. This proves the same things
-- from the outside, after the commit, where an assertion cannot reach --
-- which is the difference between "the script believed it" and "it is so".
--
-- WHAT MUST BE TRUE
--
--   >>> ON              yes, once, with the formula and the rate recorded
--   >>> TOOK NOTHING    switching on charges nobody. Every match that had
--                       already kicked off keeps the preview its kickoff
--                       gave it, so "coins taken" must be 0 until the first
--                       match to kick off AFTER activation settles.
--   >>> EVERYBODY PAID  one grant and one inbox message per managed club,
--                       each the greater of 100,000 and six matches' wages,
--                       each naming a manager who exists.

with
act as (select * from public.wage_activation),
clubs_m as (
  select c.id, c.name, c.claimed_by from clubs c
    join managers m on m.id = c.claimed_by
   where c.claimed_by is not null
),
counts as (
  select
    (select count(*) from clubs_m)                              as clubs,
    (select count(*) from public.wage_grants)                   as grants,
    (select count(*) from notifications where kind = 'wage_grant') as msgs,
    (select coalesce(sum(wages_paid), 0) from public.match_finances) as taken,
    (select count(*) from public.match_finances where mode = 'charge') as charged,
    (select count(*) from public.wage_grants g
      where g.amount <> greatest(100000, g.bill_per_match * 6))  as odd_amount,
    (select count(*) from public.wage_grants g
      where not exists (select 1 from managers m where m.id = g.manager_id))
                                                                 as odd_manager,
    (select count(*) from clubs_m c
      where not exists (select 1 from public.wage_grants g where g.club_id = c.id))
                                                                 as missed
)

select '>>> ON' as row_kind,
       case when (select count(*) from act) = 1 then 'yes'
            when (select count(*) from act) = 0 then 'NO -- nothing was switched on'
            else 'MORE THAN ONE ROW -- STOP' end as item,
       coalesce((select to_char(activated_at at time zone 'Africa/Lagos',
                                'Dy DD Mon HH24:MI:SS') || ' WAT, base '
                        || base_rate || ', ' || formula_tag from act), '') as detail
union all
select '>>> TOOK NOTHING',
       case when taken = 0 and charged = 0 then 'yes'
            else 'STOP -- ' || taken || ' coins taken, ' || charged
                 || ' charge statements' end,
       'every match that had already kicked off keeps its preview'
  from counts
union all
select '>>> EVERYBODY PAID',
       case when grants = clubs and msgs = clubs and missed = 0
                 and odd_amount = 0 and odd_manager = 0 then 'yes'
            else 'STOP' end,
       clubs || ' managed clubs, ' || grants || ' grants, ' || msgs
         || ' messages, ' || missed || ' missed, ' || odd_amount
         || ' with an odd amount, ' || odd_manager || ' naming a manager who '
         || 'does not exist'
  from counts
union all
select 'coins granted', (select coins_granted::text from act), ''
union all
select 'smallest grant', coalesce(min(amount), 0)::text,
       'the floor is 100,000' from public.wage_grants
union all
select 'largest grant', coalesce(max(amount), 0)::text, ''
  from public.wage_grants
union all
select 'bound by the floor', count(*)::text, 'six matches came to less'
  from public.wage_grants where bound_by = 'floor'
union all
select 'bound by six matches', count(*)::text, 'six matches came to more'
  from public.wage_grants where bound_by = 'six_matches'
union all
select 'statements still preview', count(*)::text,
       'the display-only season, kept'
  from public.match_finances where mode = 'preview'
union all
select 'anomalies recorded', count(*)::text, 'read any that are here'
  from public.wage_anomaly
union all
select 'read at (WAT)',
       to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'), ''
order by 1
