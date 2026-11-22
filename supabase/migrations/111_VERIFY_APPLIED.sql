-- VERIFY 111 AFTER THE APPLY -- read-only. Run on PRODUCTION, straight after
-- the commit. ONE statement, ONE grid, every row a select. Writes nothing.
--
-- It creates no loan, moves no player and spends no manager's coins: it reads
-- the catalogue and calls three functions that only do arithmetic.
--
-- WHAT IT ASSERTS
--
--   the five        line_need, loan_cover_ok, loan_min_fee, loan_accept and
--                   decide_loan_ai are there, by body fingerprint -- not
--                   merely present, but the bodies this branch tested.
--   the two         propose_loan and answer_loan are 111's, and propose_loan
--                   really does keep v_locked and compare it.
--   the column      loans.decision_note.
--   permissions     all seven service_role only. A function `authenticated`
--                   can execute is one a browser can call with a user's token.
--   the arithmetic  line_need and loan_min_fee are asked for known answers
--                   rather than trusted -- 4-4-2 wants four at the back,
--                   3-5-2 five in midfield, and a 25,000 cap takes 12,500.
--   110 is intact   its ten markers are still there and nothing of 110 moved.
--   nothing yet     no loan was created by applying this.
--
-- IF A FUNCTION IS NOT THERE AT ALL, THIS FILE DOES NOT PRINT A VERDICT --
-- IT REFUSES TO RUN, with `function public.<name>(...) does not exist`.
-- That is not an oversight and it cannot be worked around: the arithmetic
-- rows below CALL line_need, loan_min_fee and loan_fee_cap, and Postgres
-- resolves every function in a statement when it parses it, before any CASE
-- can decide not to use one. A verification that quietly skipped the call
-- would be a verification that passed without doing the check.
--
-- So there are two shapes of failure, and both stop the release: a verdict
-- that reads FAILED, or an error saying a function is missing.
-- sim/release-111-run.ts covers both.

with
fns(name, md5_lf) as (values
  ('line_need',      'f9f2183ae2fcfac47b39dce88a762f4a'),
  ('loan_cover_ok',  '72a37b0498523aadf705794c62ea5d89'),
  ('loan_min_fee',   'c2470abbe1ffbe48559c3ca9528ee561'),
  ('loan_accept',    '9a8ca8d33d8ed129dccc179e07e249e9'),
  ('decide_loan_ai', 'd4afc1933bb4abfc576f531e42ffb21c'),
  ('propose_loan',   '084c017443edb8216f4b12fa62530874'),
  ('answer_loan',    'b1c972a28095ce79ac9adb8498b45d8a')
),
now_fns as (
  select f.name, f.md5_lf,
         p.oid is not null as there,
         case when p.oid is null then null
              else md5(replace(p.prosrc, chr(13), '')) end as live_md5,
         coalesce(array_to_string(p.proacl, ' '), '(default)') as acl
    from fns f
    left join pg_proc p
      on p.proname = f.name and p.pronamespace = 'public'::regnamespace
),
tally as (
  select
    (select count(*) from now_fns
      where not there or live_md5 is distinct from md5_lf)::int as wrong_body,
    (select count(*) from now_fns
      where acl = '(default)' or acl like '%anon=%'
         or acl like '%authenticated=%')::int                   as too_open,
    (select count(*) from information_schema.columns
      where table_schema='public' and table_name='loans'
        and column_name='decision_note')::int                   as col,
    (select count(*) from pg_proc
      where pronamespace='public'::regnamespace
        and prosrc like '%/* 110-%')::int                       as markers110
),
rows_out as (
  select 1 as seq, 'read at (UTC)' as item, now()::text as value,
         'after the commit' as verdict
  union all
  select 1, 'read at (WAT)',
         to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'), ''

  /* ---------------------------------------------------- the seven bodies */
  union all
  select 2, 'body: ' || n.name,
         case when not n.there then 'MISSING -- STOP'
              when n.live_md5 = n.md5_lf then 'as this branch tested it'
              else 'DIFFERENT BODY -- STOP' end,
         case when n.there and n.live_md5 = n.md5_lf then ''
              else 'expected ' || n.md5_lf
                || coalesce(', found ' || n.live_md5, '') end
    from now_fns n
  union all
  select 2, 'bodies right (of 7)',
         (7 - (select wrong_body from tally))::text,
         case when (select wrong_body from tally) = 0 then 'all seven'
              else 'STOP' end

  /* --------------------------------------------------- the lock-order fix */
  union all
  select 3, 'propose_loan keeps the club it locked',
         case when (select count(*) from pg_proc
                     where proname='propose_loan'
                       and pronamespace='public'::regnamespace
                       and position('v_locked' in prosrc) > 0) = 1
              then 'yes' else 'NO -- STOP' end,
         'it must compare the locked club by id after the lock, not just'
         || ' re-read claimed_by'
  union all
  select 3, 'answer_loan hands over to loan_accept',
         case when (select count(*) from pg_proc
                     where proname='answer_loan'
                       and pronamespace='public'::regnamespace
                       and position('loan_accept(' in prosrc) > 0) = 1
              then 'yes' else 'NO -- STOP' end,
         'one accept path, one lock order. The bracket matters:'
         || ' ''loan_accept'' alone also matches ''loan_accepted'''

  /* --------------------------------------------------------- the column */
  union all
  select 4, 'loans.decision_note',
         case when (select col from tally) = 1 then 'present' else 'MISSING -- STOP' end,
         'why a computer club said no, kept for when the screen is reopened'

  /* ---------------------------------------------------------- the grants */
  union all
  select 5, 'grant ' || n.name, n.acl,
         case when not n.there then 'missing'
              when n.acl = '(default)' then 'DEFAULT ACL -- STOP, that is EXECUTE TO PUBLIC'
              when n.acl like '%anon=%' or n.acl like '%authenticated=%'
                then 'REACHABLE FROM A BROWSER -- STOP'
              else 'service_role only' end
    from now_fns n

  /* ------------------------------------------------------ the arithmetic */
  union all
  select 6, 'line_need(4-4-2, DEF)', public.line_need('4-4-2','DEF')::text,
         'must be 4'
  union all
  select 6, 'line_need(3-5-2, MID)', public.line_need('3-5-2','MID')::text,
         'must be 5'
  union all
  select 6, 'line_need(null, FWD)', public.line_need(null,'FWD')::text,
         'must be 2 -- a club that never chose a shape is read as 4-4-2'
  union all
  select 6, 'loan_min_fee at the ceiling',
         public.loan_min_fee(90, 28)::text,
         'must be 12500, half of the 25,000 cap'
  union all
  select 6, 'loan_fee_cap at the ceiling',
         public.loan_fee_cap(90, 28)::text, 'must be 25000, unchanged by 111'

  /* ------------------------------------------------------- 110 is intact */
  union all
  select 7, '110 markers still there', (select markers110 from tally)::text,
         'must be 10. 111 replaces two of 110''s own functions and must not'
         || ' have touched the ten it spliced'
  union all
  select 7, 'loans running', (select count(*)::text from players
                               where owner_club_id is not null),
         'for the record; applying 111 creates nothing'

  /* ----------------------------------------------------------- the verdict */
  union all
  select 9, '>>> VERIFICATION VERDICT',
         case when (select wrong_body from tally) <> 0
                then 'FAILED -- ' || (select wrong_body from tally)
                  || ' of the seven bodies are missing or different'
              when (select too_open from tally) <> 0
                then 'FAILED -- ' || (select too_open from tally)
                  || ' are reachable by more than service_role'
              when (select col from tally) <> 1
                then 'FAILED -- loans.decision_note is missing'
              when (select markers110 from tally) <> 10
                then 'FAILED -- 110 has ' || (select markers110 from tally)
                  || ' markers, not 10'
              when public.line_need('3-5-2','MID') <> 5
                or public.line_need(null,'FWD') <> 2
                or public.loan_min_fee(90, 28) <> 12500
                then 'FAILED -- the arithmetic is not what was tested'
              when (select count(*) from pg_proc
                     where proname='propose_loan'
                       and pronamespace='public'::regnamespace
                       and position('v_locked' in prosrc) > 0) <> 1
                then 'FAILED -- propose_loan does not keep the club it locked'
              else 'PASSED -- 111 is applied as this branch tested it' end,
         'read the rows above before acting on this one'
)
select seq, item, value, verdict from rows_out order by seq, item, value;
