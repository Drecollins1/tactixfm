-- RELEASE DAY FOR 111 -- read-only. Run this on PRODUCTION on the day, and
-- read it before you paste anything that writes.
--
-- NOT A MIGRATION. One statement, one grid, every row a select.
--
-- The same shape as 110_RELEASE_DAY.sql and for the same reasons; what it
-- asks about is different, because 111 replaces two functions that 110
-- created rather than splicing ten that were already there.
--
-- WHAT TO DO WITH THE ANSWERS
--
--   >>> WINDOW VERDICT   must read OPEN. The three conditions are unchanged:
--                        zero live or in_progress, zero overdue unplayed,
--                        25+ minutes to the next kickoff. 111's propose_loan
--                        takes loan_lock, so it wants match rows -- scheduled
--                        ones included -- exactly as 110 did.
--
--   base: <two>          THE ONE THAT STOPS THE RELEASE. propose_loan and
--                        answer_loan must still be the bodies 110 installed.
--                        111_ROLLBACK.sql puts those exact bodies back, so if
--                        either has been hand-edited in the SQL editor since,
--                        the rollback would restore something that was never
--                        running. Regenerate with sim/make-111-rollback.ts
--                        against what is actually there, and re-rehearse.
--
--   already_applied      all zero. 111 is `create or replace` throughout, so
--                        running it twice is harmless -- but if it is already
--                        on, something applied it and nobody said so, and
--                        that is worth stopping for.
--
--   pending requests     a loan request waiting for an answer is answered
--                        under whichever rules are live when it is answered.
--                        Not a blocker; tell the manager, or let it settle.
--                        111_ROLLBACK.sql refuses outright while any is open.

with
w as (
  select
    (select count(*) from matches
      where status in ('live','in_progress'))::int as live_now,
    (select count(*) from matches
      where status = 'scheduled' and match_date < now())::int as overdue,
    (select min(match_date) from matches
      where status = 'scheduled' and match_date > now()) as next_off
),
wv as (
  select w.*,
    case when w.next_off is null then null
         else floor(extract(epoch from (w.next_off - now())) / 60)::int
    end as mins
    from w
),
/* the two bodies 110 installed, from supabase/migrations/110_a_player_can_be
   _borrowed.sql, carriage returns ignored exactly as 110_RELEASE_DAY does */
base(name, md5_lf) as (values
  ('propose_loan', '959c4a2c35ec4e47fa1ddb4a58390933'),
  ('answer_loan',  '19d73caf4e8603eaf167cd1508d64ac8')
),
rows_out as (
  select 1 as seq, 'read at (UTC)' as item, now()::text as value,
         'every row below is as of this instant' as what_to_do
  union all
  select 1, 'read at (WAT)',
         to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'),
         'the clock the managers are on'

  /* --------------------------------------------------------- the window */
  union all
  select 2, 'window: live or in_progress', wv.live_now::text,
         case when wv.live_now = 0 then 'clear'
              else 'HOLD -- men are on a pitch' end from wv
  union all
  select 2, 'window: overdue unplayed', wv.overdue::text,
         case when wv.overdue = 0 then 'clear'
              else 'HOLD -- a fixture that should have kicked off has not' end from wv
  union all
  select 2, 'window: next kickoff (UTC)',
         coalesce(wv.next_off::text, 'NO FUTURE FIXTURE SCHEDULED'),
         case when wv.next_off is null
              then 'a reported state, not a missing value. Check whether a'
                || ' rollover is due before reading this as clear air'
              else 'the thing the 25 minutes is measured to' end from wv
  union all
  select 2, 'window: next kickoff (WAT)',
         coalesce(to_char(wv.next_off at time zone 'Africa/Lagos',
                          'Dy DD Mon HH24:MI'), 'none'), '' from wv
  union all
  select 2, 'window: minutes to next kickoff',
         coalesce(wv.mins::text, 'n/a -- no future fixture'),
         case when wv.next_off is null then 'nothing to wait for'
              when wv.mins >= 25 then 'clear -- 25 or more required'
              else 'HOLD -- 25 required' end from wv
  union all
  select 2, '>>> WINDOW VERDICT',
         case when wv.live_now > 0
                then 'HOLD -- ' || wv.live_now || ' live or in progress'
              when wv.overdue > 0
                then 'HOLD -- ' || wv.overdue || ' overdue unplayed'
              when wv.next_off is null
                then 'OPEN -- but NO FUTURE FIXTURE is scheduled; read that'
                  || ' row before treating this as clear air'
              when wv.mins < 25
                then 'HOLD -- only ' || wv.mins || ' min to the next kickoff'
              else 'OPEN -- ' || wv.mins || ' min of clear air' end,
         'nothing is pasted that writes unless this says OPEN' from wv

  /* ------------------------------------------------------- the baseline */
  union all
  select 3, 'base: ' || b.name,
         case when p.oid is null then 'MISSING -- STOP'
              when md5(replace(p.prosrc, chr(13), '')) = b.md5_lf
                then 'unchanged since 110'
              when position('decide_loan_ai' in p.prosrc) > 0
                or position('loan_accept(' in p.prosrc) > 0
                then 'ALREADY 111 -- see already_applied below'
              else 'CHANGED SINCE 110 -- STOP' end,
         case when p.oid is not null
               and md5(replace(p.prosrc, chr(13), '')) = b.md5_lf
              then '111_ROLLBACK.sql puts this exact body back'
              else 'the rollback would restore a body that was never running.'
                || ' Regenerate with sim/make-111-rollback.ts against what is'
                || ' actually there, and re-rehearse' end
    from base b
    left join pg_proc p
      on p.proname = b.name and p.pronamespace = 'public'::regnamespace

  /* -------------------------------------------------- is 111 already on */
  union all
  select 4, 'already_applied: 111 functions',
         (select count(*)::text from pg_proc
           where pronamespace = 'public'::regnamespace
             and proname in ('line_need','loan_cover_ok','loan_min_fee',
                             'loan_accept','decide_loan_ai')),
         'MUST BE 0 before the apply, and 5 after it'
  union all
  select 4, 'already_applied: loans.decision_note',
         (select count(*)::text from information_schema.columns
           where table_schema = 'public' and table_name = 'loans'
             and column_name = 'decision_note'),
         'MUST BE 0 before the apply'

  /* ------------------------------------------------- 110 is really there */
  union all
  select 5, '110 is applied: markers',
         (select count(*)::text from pg_proc
           where pronamespace = 'public'::regnamespace and prosrc like '%/* 110-%'),
         'MUST BE 10. 111 sits on top of 110 and makes no sense without it'
  union all
  select 5, '110 is applied: players.owner_club_id',
         (select count(*)::text from information_schema.columns
           where table_schema = 'public' and table_name = 'players'
             and column_name = 'owner_club_id'),
         'MUST BE 1'

  /* ---------------------------------------------------- what is in flight */
  union all
  select 6, 'loan requests waiting for an answer',
         (select count(*)::text from loans
           where status = 'pending' and expires_at > now()),
         'not a blocker for the apply. 111_ROLLBACK.sql refuses while any is'
         || ' open, so a rollback wants this at 0'
  union all
  select 6, 'loans running right now',
         (select count(*)::text from players where owner_club_id is not null),
         'they are 110s and they keep running through 111 and through its'
         || ' rollback. For the record'

  /* ----------------------------------------------------- for the record */
  union all
  select 7, 'for the record: transfer_window_open()',
         public.transfer_window_open()::text,
         'does not gate the apply -- 111 writes no game row'
  union all
  select 7, 'for the record: active season end_date',
         (select end_date::text from seasons where is_active),
         'loan_returns_at() is 22:00 WAT on that week''s Sunday'
)
select seq, item, value, what_to_do from rows_out order by seq, item, value;
