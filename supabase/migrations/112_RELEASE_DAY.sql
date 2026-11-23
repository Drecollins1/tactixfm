-- RELEASE DAY FOR 112 -- read-only. Run this on PRODUCTION on the day, and
-- read it before you paste anything that writes.
--
-- NOT A MIGRATION. One statement, one grid, every row a select. It changes
-- nothing, creates nothing, and advertises nobody.
--
-- The same shape as 110_RELEASE_DAY.sql and 111_RELEASE_DAY.sql. What it
-- asks about is simpler than either, and for one reason worth saying first:
--
--   112 REPLACES NOTHING. It adds two columns, five functions, two triggers
--   and one index, and it re-creates no deployed function at all. So there
--   is no `base:` row here -- 111 needed one because its rollback restores
--   110's bodies character for character, and a body hand-edited since
--   would have been restored to something that was never running. 112's
--   rollback is a list of drops. Nothing of 108, 110 or 111 is at risk,
--   which is the whole argument for releasing it the cheap way.
--
-- WHAT TO DO WITH THE ANSWERS
--
--   >>> WINDOW VERDICT   must read OPEN. The three conditions are unchanged:
--                        zero live or in_progress, zero overdue unplayed,
--                        25+ minutes to the next kickoff. 112 itself takes
--                        no player locks, but applying it is a schema change
--                        and a schema change during a match is not a thing
--                        anybody should be explaining afterwards.
--
--   already_applied      ALL ZERO. 112's own preflight refuses if
--                        players.loan_listed exists as something else, and
--                        every object is `if not exists` or `create or
--                        replace`, so a second run is harmless. But if it is
--                        already on, somebody applied it and did not say so,
--                        and that is worth stopping for.
--
--   name is free         nothing else may already be called loan_listed,
--                        loan_listed_at, loan_window, loan_listing_state or
--                        players_loan_listed_idx. 112 would take the name.
--
--   111 is intact        its seven bodies by fingerprint, 110's ten spliced
--                        markers, and loans.decision_note. 112 is built on
--                        loan_fee_cap, loan_min_fee, playable and loan_lock;
--                        if any of those has moved, the window's arithmetic
--                        and the listing's lock order have moved with it.
--
--   what it will read    the tables and columns loan_window joins. A missing
--                        one is a function that compiles and then fails on
--                        its first call, which is a worse day than a refusal
--                        now.
--
--   the size of it       how many players and clubs the window will scan.
--                        For the record, and so the first slow page has a
--                        number to be compared against.
--
--   loans in flight      NOT A BLOCKER, unlike 111. 112 touches no loan, no
--                        request and no coin, and its rollback refuses
--                        nothing. Printed because a release goes in beside
--                        whatever is already happening, and it is better to
--                        know what that is.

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
/* 111's seven, from 111_VERIFY_APPLIED.sql -- the bodies that branch
   tested and the ones 112 is built on top of */
base(name, md5_lf) as (values
  ('line_need',      'f9f2183ae2fcfac47b39dce88a762f4a'),
  ('loan_cover_ok',  '72a37b0498523aadf705794c62ea5d89'),
  ('loan_min_fee',   'c2470abbe1ffbe48559c3ca9528ee561'),
  ('loan_accept',    '9a8ca8d33d8ed129dccc179e07e249e9'),
  ('decide_loan_ai', 'd4afc1933bb4abfc576f531e42ffb21c'),
  ('propose_loan',   '084c017443edb8216f4b12fa62530874'),
  ('answer_loan',    'b1c972a28095ce79ac9adb8498b45d8a')
),
/* every name 112 will create */
mine(kind, name) as (values
  ('column',   'loan_listed'),
  ('column',   'loan_listed_at'),
  ('function', 'loan_listing_state'),
  ('function', 'loan_listing_states'),
  ('function', 'loan_window'),
  ('function', 'loan_window_count'),
  ('function', 'set_loan_listed'),
  ('function', 'players_loan_listing_clears'),
  ('function', 'clubs_manager_clears_listings'),
  ('trigger',  'players_loan_listing_clears'),
  ('trigger',  'clubs_manager_clears_listings'),
  ('index',    'players_loan_listed_idx')
),
taken as (
  select m.kind, m.name,
    case m.kind
      when 'column' then (select count(*) from information_schema.columns
                           where table_schema='public' and table_name='players'
                             and column_name = m.name)
      when 'function' then (select count(*) from pg_proc
                             where pronamespace='public'::regnamespace
                               and proname = m.name)
      when 'trigger' then (select count(*) from pg_trigger
                            where tgname = m.name and not tgisinternal)
      else (select count(*) from pg_class where relname = m.name)
    end::int as there
    from mine m
),
/* the things loan_window joins and reads */
needs(kind, obj, col) as (values
  ('table',  'league_clubs', null),
  ('table',  'leagues',      null),
  ('column', 'leagues',      'name'),
  ('column', 'clubs',        'selected_formation'),
  ('column', 'clubs',        'claimed_by'),
  ('column', 'clubs',        'league_tier'),
  ('column', 'players',      'academy_club_id'),
  ('column', 'players',      'owner_club_id'),
  ('column', 'players',      'not_for_sale'),
  ('column', 'players',      'retired_at'),
  ('column', 'players',      'squad_role'),
  ('column', 'players',      'potential_rating')
),
rows_out as (
  select 1 as seq, 'read at (UTC)' as item, now()::text as value, '' as note
  union all
  select 1, 'read at (WAT)',
         to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'), ''

  /* ----------------------------------------------------------- the window */
  union all
  select 2, 'matches live or in progress', wv.live_now::text,
         case when wv.live_now = 0 then '' else 'STOP' end from wv
  union all
  select 2, 'overdue, still unplayed', wv.overdue::text,
         case when wv.overdue = 0 then '' else 'STOP' end from wv
  union all
  select 2, 'next kickoff',
         coalesce(to_char(wv.next_off at time zone 'Africa/Lagos',
                          'Dy DD Mon HH24:MI') || ' WAT', 'none scheduled'),
         coalesce(wv.mins::text || ' minutes away',
                  'no fixture -- settle the rollover question first')
    from wv
  union all
  select 2, '>>> WINDOW VERDICT',
         case when wv.live_now > 0 or wv.overdue > 0 then 'HOLD'
              when wv.next_off is null then 'NO FIXTURE -- decide'
              when wv.mins < 25 then 'HOLD -- too close to kickoff'
              else 'OPEN -- ' || wv.mins::text || ' min' end,
         'zero live, zero overdue, 25+ minutes' from wv

  /* --------------------------------------------- 112 is not already on */
  union all
  select 3, 'already_applied: ' || t.kind || ' ' || t.name, t.there::text,
         case when t.there = 0 then '' else 'STOP -- the name is taken' end
    from taken t
  union all
  select 3, 'names taken in all (must be 0)',
         (select sum(there)::text from taken),
         case when (select sum(there) from taken) = 0 then 'clear'
              else 'STOP' end

  /* ------------------------------------------------------ 111 is intact */
  union all
  select 4, 'body: ' || b.name,
         case when p.oid is null then 'MISSING -- STOP'
              when md5(replace(p.prosrc, chr(13), '')) = b.md5_lf
                then 'as 111 installed it'
              else 'DIFFERENT -- STOP' end,
         case when p.oid is null or md5(replace(p.prosrc, chr(13), '')) <> b.md5_lf
              then 'expected ' || b.md5_lf else '' end
    from base b
    left join pg_proc p
      on p.proname = b.name and p.pronamespace = 'public'::regnamespace
  union all
  select 4, '110 markers still there', (select count(*)::text from pg_proc
     where pronamespace='public'::regnamespace and prosrc like '%/* 110-%'),
         'must be 10'
  union all
  select 4, 'loans.decision_note (111)',
         case when exists (select 1 from information_schema.columns
                            where table_schema='public' and table_name='loans'
                              and column_name='decision_note')
              then 'present' else 'MISSING -- STOP' end, ''
  union all
  select 4, 'what 112 is built on: ' || x,
         case when exists (select 1 from pg_proc
                            where proname = x
                              and pronamespace='public'::regnamespace)
              then 'present' else 'MISSING -- STOP' end, ''
    from unnest(array['loan_fee_cap','loan_min_fee','playable','loan_lock',
                      'position_line','clubs_manager_changed',
                      'players_not_for_sale_guard']) x

  /* ---------------------------------------------- what the window reads */
  union all
  select 5, 'reads ' || n.obj || coalesce('.' || n.col, ''),
         case
           when n.col is null then
             case when exists (select 1 from information_schema.tables
                                where table_schema='public' and table_name=n.obj)
                  then 'present' else 'MISSING -- STOP' end
           else
             case when exists (select 1 from information_schema.columns
                                where table_schema='public' and table_name=n.obj
                                  and column_name=n.col)
                  then 'present' else 'MISSING -- STOP' end
         end, ''
    from needs n

  /* ------------------------------------------------------- the size of it */
  union all
  select 6, 'players in the game', (select count(*)::text from players), ''
  union all
  select 6, 'of those, seniors at a club',
         (select count(*)::text from players
           where club_id is not null and academy_club_id is null), ''
  union all
  select 6, 'clubs', (select count(*)::text from clubs), ''
  union all
  select 6, 'managed clubs',
         (select count(*)::text from clubs where claimed_by is not null),
         'only a managed club can advertise, so this bounds the window'

  /* ------------------------------------------------------ loans in flight */
  union all
  select 7, 'loans running now',
         (select count(*)::text from players where owner_club_id is not null),
         'not a blocker: 112 touches no loan'
  union all
  select 7, 'requests waiting for an answer',
         (select count(*)::text from loans
           where status='pending' and expires_at > now()),
         'not a blocker either, unlike 111'
  union all
  select 7, 'transfer window',
         case when transfer_window_open() then 'open' else 'shut' end,
         'for the record; 112 does not care either way'
)
select seq, item, value, note from rows_out order by seq, item, value;
