-- CAPTURE PRODUCTION BEFORE 113 -- read-only. Run on PRODUCTION
-- (wsqkmdopnqsipteswngx). It writes nothing, creates nothing, changes nothing:
-- one statement, one grid, every row a select.
--
-- WHY THIS FILE EXISTS, AND WHY IT COMES FIRST
--
--   113 does not add a new corner of the game. It changes functions that
--   already move coins -- settlement, sales, offers, loan fees, prizes -- and
--   several of those live bodies have been SPLICED by 110 and may have been
--   hand-edited since. 105 records exactly that happening to apply_rollover:
--   two differences from the repository and no migration to explain them.
--
--   THE REPOSITORY IS NOT THE ROLLBACK. The bodies below are. Whatever this
--   file returns is the baseline 113 is written against and the text 113's
--   rollback restores, character for character.
--
--   Of the six credit entry points, only loan_accept has ever been
--   fingerprinted against production (111's verification, re-confirmed by
--   112's release-day read). The other five have not.
--
-- WHAT TO DO WITH IT
--
--   Run it and send back the result -- the CSV from the SQL editor is ideal,
--   because group 1 returns whole function bodies and they are long.
--
--   Nothing in 113 gets written until this is in hand. If a body comes back
--   differing from the repository's composed text, that difference is the
--   truth and 113 is written to it.
--
-- GROUPS
--
--   1  the functions 113 WILL CHANGE -- full body, so the rollback can
--      restore them exactly
--   2  the functions 113 DEPENDS ON but will not touch -- fingerprint only,
--      so drift is detectable
--   3  the splice markers, so we know which of 110's and 111's edits are
--      actually live
--   4  the names 113 would create -- all must be free
--   5  size, for the record

with
/* ------------------------------------------------------------------ group 1
   Every function whose body 113 edits. settlement and the four credit paths,
   plus the two acquisition doors D4 must gate and the forfeit path D2 adds. */
changing(name) as (values
  ('finish_matches'),        -- per-match statements, relief, the claim
  ('apply_ageing'),          -- prizes through the claim, prize loop moved first
  ('sell_player'),           -- the pool sale credit
  ('respond_offer'),         -- the seller's credit (110-18 / 110-19 live here)
  ('complete_offer'),        -- the same, by the other door (110-17)
  ('loan_accept'),           -- the owner's fee credit
  ('resolve_forfeit'),       -- D2: forfeits are charged, and this never
                             --     reaches finish_matches
  ('promote_prospect'),      -- the atomic replacement's first half
  ('buy_player'),            -- D4: blocked while in arrears
  ('offer_for_star')         -- D4: blocked while in arrears
),
/* ------------------------------------------------------------------ group 2
   Read, not written. A fingerprint is enough: if one of these has moved, the
   arithmetic or the lock order underneath 113 has moved with it. */
depends(name) as (values
  ('player_price'), ('sell_value'), ('playable'), ('squad_load'),
  ('loan_fee_cap'), ('loan_min_fee'), ('transfer_window_open'),
  ('loan_lock'), ('position_line'), ('loan_close'), ('answer_loan'),
  ('propose_loan'), ('loan_listing_state'), ('loan_window')
),
fn as (
  select p.oid, p.proname as name,
         pg_get_function_identity_arguments(p.oid) as args,
         pg_get_userbyid(p.proowner) as owner,
         case p.provolatile when 'i' then 'immutable'
              when 's' then 'stable' else 'volatile' end as volatility,
         coalesce(array_to_string(p.proconfig, ' '), '(none)') as config,
         coalesce(array_to_string(p.proacl, ' '),
                  '(no ACL: the default, EXECUTE TO PUBLIC)') as acl,
         md5(replace(p.prosrc, chr(13), '')) as md5_lf,
         length(p.prosrc) as chars,
         (length(p.prosrc) - length(replace(p.prosrc, chr(10), ''))) + 1 as lines,
         p.prosrc
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
),
/* ------------------------------------------------------------------ group 4
   Everything 113 would create. Any non-zero here and we stop and rename. */
mine(kind, name) as (values
  ('table',    'wage_activation'),
  ('table',    'match_finances'),
  ('table',    'wage_credits'),
  ('table',    'wage_ledger'),
  ('table',    'wage_grants'),
  ('table',    'wage_protection'),
  ('function', 'wage_of'),
  ('function', 'wage_bill_of'),
  ('function', 'wage_debt_of'),
  ('function', 'wage_settle_credit'),
  ('function', 'wage_charge_match'),
  ('function', 'wage_fix_at_kickoff'),
  ('function', 'wage_protection_state'),
  ('function', 'wage_write_off_regime'),
  ('function', 'activate_wages'),
  ('function', 'match_finances_immutable'),
  ('trigger',  'match_finances_immutable'),
  ('column',   'relief_applied')
),
taken as (
  select m.kind, m.name,
    case m.kind
      when 'table' then (select count(*) from information_schema.tables
                          where table_schema = 'public' and table_name = m.name)
      when 'function' then (select count(*) from pg_proc
                             where pronamespace = 'public'::regnamespace
                               and proname = m.name)
      when 'trigger' then (select count(*) from pg_trigger
                            where tgname = m.name and not tgisinternal)
      else 0
    end::int as there
    from mine m
),
rows_out as (
  select 0 as grp, 'read at (UTC)' as item, now()::text as detail,
         '' as md5_lf, ''::text as body
  union all
  select 0, 'read at (WAT)',
         to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'),
         '', ''

  /* ------------------------------------------------- 1. the bodies to keep */
  union all
  select 1,
         'BODY ' || c.name,
         case when f.oid is null then 'MISSING FROM PRODUCTION'
              else f.name || '(' || f.args || ')'
                   || ' | owner ' || f.owner
                   || ' | ' || f.volatility
                   || ' | config ' || f.config
                   || ' | acl ' || f.acl
                   || ' | ' || f.lines::text || ' lines, '
                   || f.chars::text || ' chars' end,
         coalesce(f.md5_lf, ''),
         coalesce(f.prosrc, '')
    from changing c
    left join fn f on f.name = c.name

  /* -------------------------------------- 2. the ones that must not move */
  union all
  select 2,
         'DEPENDS ' || d.name,
         case when f.oid is null then 'MISSING FROM PRODUCTION'
              else f.name || '(' || f.args || ')'
                   || ' | ' || f.volatility
                   || ' | acl ' || f.acl
                   || ' | ' || f.lines::text || ' lines' end,
         coalesce(f.md5_lf, ''),
         ''
    from depends d
    left join fn f on f.name = d.name

  /* ------------------------------------------------- 3. which splices live */
  union all
  select 3, 'splice marker census',
         'functions carrying a /* 110- */ marker', '',
         (select count(*)::text from pg_proc
           where pronamespace = 'public'::regnamespace
             and prosrc like '%/* 110-%')
  union all
  select 3, 'marker ' || m,
         case when exists (select 1 from pg_proc
                            where pronamespace = 'public'::regnamespace
                              and prosrc like '%/* ' || m || ' %'
                               or prosrc like '%/* ' || m || ' */%')
              then 'LIVE' else 'not present' end, '', ''
    from unnest(array['110-8b','110-9','110-10','110-11','110-12','110-13',
                      '110-14','110-17','110-18','110-19','110-21','110-21a']) m

  /* ------------------------------------------ 4. the names 113 would take */
  union all
  select 4, 'free? ' || t.kind || ' ' || t.name,
         case when t.there = 0 then 'free' else 'TAKEN -- STOP' end,
         '', t.there::text
    from taken t
  union all
  select 4, 'names taken in all (must be 0)',
         (select sum(there)::text from taken), '',
         case when (select sum(there) from taken) = 0 then 'clear' else 'STOP' end

  /* -------------------------------------------------------- 5. the size */
  union all
  select 5, 'managed clubs',
         (select count(*)::text from clubs where claimed_by is not null), '', ''
  union all
  select 5, 'paid players at managed clubs',
         (select count(*)::text from players p join clubs c on c.id = p.club_id
           where c.claimed_by is not null and p.academy_club_id is null), '', ''
  union all
  select 5, 'matches this season',
         (select count(*)::text from matches m join seasons s
             on s.id = m.season_id where s.is_active), '', ''
  union all
  select 5, 'loans running',
         (select count(*)::text from players where owner_club_id is not null),
         '', ''
)
select grp, item, detail, md5_lf, body from rows_out order by grp, item;
