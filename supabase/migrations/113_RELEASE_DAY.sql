-- RELEASE DAY FOR 113 -- read-only. Run this on PRODUCTION on the day, and
-- read it before you paste anything that writes.
--
-- NOT A MIGRATION. One statement, one grid, every row a select. It changes
-- nothing, creates nothing and charges nobody.
--
-- The same shape as 110, 111 and 112's release-day files, with one row they
-- did not all need:
--
--   113 REPLACES TWELVE DEPLOYED FUNCTIONS, and its rollback restores them
--   from captured text. So `base:` is not a formality here.
--   If one of those bodies has been hand-edited since the capture -- 105
--   records exactly that happening to apply_rollover, with two differences
--   from the repository and no migration to explain them -- then applying
--   113 would splice the new text, and 113_WITHDRAW would later restore the
--   OLD text, silently undoing somebody's fix. Twelve green rows here is
--   what makes the withdrawal safe.
--
--   TEN WERE CAPTURED ON 23 NOVEMBER. upgrade_stadium and upgrade_training
--   followed on 24 November, once the approved capital rule had to be
--   enforced inside them: they were not in the first capture, and an inverse
--   splice -- safe as it is -- establishes nothing about what production
--   holds.
--
-- WHAT TO DO WITH THE ANSWERS
--
--   >>> WINDOW VERDICT   must read OPEN. The three conditions, unchanged:
--                        zero live or in_progress, zero overdue unplayed,
--                        25+ minutes to the next kickoff. 113 replaces
--                        finish_matches, which is the function that settles
--                        a match, so applying it while one is being played
--                        is the single worst moment available.
--
--   base: twelve bodies  ALL `same`. See above. A `DIFFERS` row stops the
--                        release until somebody establishes what changed and
--                        the capture is retaken.
--
--   110's twelve         ALL `live`. 113 splices into bodies that already
--                        carry 110's repairs, and its anchors are the
--                        composed text. A missing marker means the body is
--                        not the one 113 was written against.
--
--   already_applied      ALL ZERO. If 113 is already on, somebody applied it
--                        and did not say so.
--
--   name is free         nothing may already be called any of these. 113
--                        would take the name.
--
--   what it will read    the tables and columns 113's functions join. A
--                        missing one is a function that compiles and then
--                        fails on its first league match, which is a worse
--                        day than a refusal now.
--
--   the size of it       how many clubs, players and matches the first
--                        settlement will touch, and the number of managed
--                        clubs the grant would be paid to if anybody
--                        switched wages on. FOR THE RECORD ONLY: applying
--                        113 switches nothing on and pays nobody.
--
--   nothing is on        wage_activation must not exist yet. After the
--                        release it must exist and be EMPTY. Wages begin
--                        when somebody runs activate_wages() and not before,
--                        and that is a separate approval.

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
/* THE TEN BODIES 113 EDITS, as captured from production on 23 November 2026
   at 23:34:39 UTC by 113_CAPTURE_PRODUCTION.sql. These same ten fingerprints
   are what 113_WITHDRAW.sql restores and re-checks. */
base(name, args, md5_lf) as (values
  ('apply_ageing',     'p_plan jsonb',
     '28888dfdb9efebdccd7e17e5b0eebb5a'),
  ('buy_player',       'p_manager uuid, p_player uuid, p_expected integer',
     'd7dd86e0e52786cb483759adc9be6a23'),
  ('complete_offer',   'p_offer uuid',
     'f8c7e90d9683d6808cb952a8517a3033'),
  ('finish_matches',   '',
     '8494827a974c85108907afe04f19e3db'),
  ('loan_accept',      'p_loan uuid, p_expect_owner uuid',
     '9a8ca8d33d8ed129dccc179e07e249e9'),
  ('offer_for_star',   'p_manager uuid, p_player uuid, p_offer integer',
     'e3a96fd493ec7fcad8c99b12f4acce89'),
  ('promote_prospect', 'p_manager uuid, p_player uuid',
     'f1ab26c49f18985f01b46c5608669260'),
  ('resolve_forfeit',  'p_match uuid, p_side text',
     'e989fd1b473e9c2bdabfae410bfc3908'),
  ('respond_offer',    'p_manager uuid, p_offer uuid, p_action text, p_counter integer',
     'd7b1b4e31bf8b557012a646e8c598b01'),
  ('sell_player',      'p_manager uuid, p_player uuid, p_expected integer',
     '7f8db34ae853df72d708b7fe144f5c1f'),
  /* captured 24 November 2026 by 113_CAPTURE_CAPITAL.sql */
  ('upgrade_stadium',  'p_manager uuid',
     'b679e90879a16827300e5f0e2bec07ea'),
  ('upgrade_training', 'p_manager uuid',
     '29d383b0ff591b89e71b26ae7738d418')
),
based as (
  select b.name, b.args,
    coalesce((select md5(replace(p.prosrc, chr(13), ''))
                from pg_proc p
                join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname = b.name
                 and pg_get_function_arguments(p.oid) = b.args),
             '(missing)') as now_md5,
    b.md5_lf
    from base b
),
/* 110's twelve splices. 113 is written against the composed bodies. */
marks(m) as (values
  ('110-8b'),('110-9'),('110-10'),('110-11'),('110-12'),('110-13'),
  ('110-14'),('110-17'),('110-18'),('110-19'),('110-21'),('110-21a')
),
/* every name 113 will create */
mine(kind, name) as (values
  ('table',    'wage_activation'),
  ('table',    'wage_system'),
  ('table',    'match_finances'),
  ('table',    'wage_credits'),
  ('table',    'wage_ledger'),
  ('table',    'wage_grants'),
  ('table',    'wage_protection'),
  ('table',    'wage_anomaly'),
  ('function', 'wage_base'),
  ('function', 'wage_tier_mult'),
  ('function', 'wage_tier_avg'),
  ('function', 'wage_of'),
  ('function', 'wage_bill_of'),
  ('function', 'wage_own_bill_of'),
  ('function', 'wage_squad_count'),
  ('function', 'wage_club_tier'),
  ('function', 'wage_outstanding'),
  ('function', 'wage_regime_of'),
  ('function', 'wage_debt_of'),
  ('function', 'wage_threshold_bill'),
  ('function', 'wage_protected'),
  ('function', 'wage_has_borrowed'),
  ('function', 'wage_entry_block'),
  ('function', 'wage_buffer_bills'),
  ('function', 'wage_protection_step'),
  ('function', 'wage_spend_block'),
  ('function', 'wage_gate'),
  ('function', 'wage_delta_of'),
  ('function', 'wage_settle_credit'),
  ('function', 'wage_write_off_regime'),
  ('function', 'wage_writeoff_on_manager_delete'),
  ('function', 'wage_fix_match'),
  ('function', 'wage_settle_match'),
  ('function', 'activate_wages'),
  ('function', 'match_finances_immutable'),
  ('function', 'matches_wage_fix'),
  ('trigger',  'match_finances_immutable'),
  ('trigger',  'matches_wage_fix'),
  ('trigger',  'wage_writeoff_on_manager_delete')
),
taken as (
  select m.kind, m.name,
    case m.kind
      when 'function' then (select count(*) from pg_proc
                             where pronamespace = 'public'::regnamespace
                               and proname = m.name)
      when 'trigger' then (select count(*) from pg_trigger
                            where tgname = m.name and not tgisinternal)
      else (select count(*) from pg_class c
             join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relname = m.name)
    end::int as there
    from mine m
),
/* what 113's own functions join and read. A missing one compiles fine and
   fails at the final whistle. */
needs(kind, obj, col) as (values
  ('table',  'matches',        null),
  ('column', 'matches',        'league_id'),
  ('column', 'matches',        'match_date'),
  ('column', 'matches',        'forfeit'),
  ('column', 'matches',        'awarded_home'),
  ('column', 'matches',        'awarded_away'),
  ('column', 'matches',        'stats_applied'),
  ('column', 'matches',        'fatigue_applied'),
  ('column', 'matches',        'full_time_at'),
  ('table',  'leagues',        null),
  ('column', 'leagues',        'tier'),
  ('column', 'leagues',        'name'),
  ('table',  'league_clubs',   null),
  ('table',  'clubs',          null),
  ('column', 'clubs',          'claimed_by'),
  ('column', 'clubs',          'league_tier'),
  ('table',  'players',        null),
  ('column', 'players',        'academy_club_id'),
  ('column', 'players',        'owner_club_id'),
  ('column', 'players',        'overall_rating'),
  ('column', 'players',        'age'),
  ('table',  'managers',       null),
  ('column', 'managers',       'coins'),
  ('column', 'managers',       'username'),
  ('table',  'seasons',        null),
  ('column', 'seasons',        'season_number'),
  ('table',  'notifications',  null),
  ('table',  'market_log',     null),
  ('column', 'market_log',     'id'),
  ('table',  'loans',          null),
  ('table',  'offers',         null)
),
there as (
  select n.kind, n.obj, n.col,
    case n.kind
      when 'table' then (select count(*) from information_schema.tables
                          where table_schema='public' and table_name = n.obj)
      else (select count(*) from information_schema.columns
             where table_schema='public' and table_name = n.obj
               and column_name = n.col)
    end::int as found
    from needs n
),
/* the arithmetic 113 is built on. If player_price has moved, every wage has. */
arith(name) as (values ('player_price'),('sell_value'),('squad_load'),('playable'))

select '>>> WINDOW VERDICT' as row_kind,
       case when live_now = 0 and overdue = 0 and coalesce(mins, 999) >= 25
            then 'OPEN' else 'HOLD' end as item,
       'live ' || live_now || ', overdue ' || overdue
         || ', next kickoff in ' || coalesce(mins::text, 'none') || ' min' as detail
  from wv
union all
select 'base: ' || name || '(' || args || ')',
       case when now_md5 = md5_lf then 'same' else 'DIFFERS' end,
       now_md5
  from based
union all
select 'base: all twelve',
       case when count(*) = 12 then 'same' else 'STOP' end,
       count(*) || ' of 12 match the production captures'
  from based where now_md5 = md5_lf
union all
select '110 splice ' || m,
       case when exists (select 1 from pg_proc p
                          join pg_namespace n on n.oid = p.pronamespace
                         where n.nspname = 'public'
                           and p.prosrc like '%/* ' || m || ' */%')
            then 'live' else 'MISSING' end,
       ''
  from marks
union all
select 'already_applied: ' || kind || ' ' || name,
       case when there = 0 then 'free' else 'TAKEN' end,
       there::text
  from taken where there > 0
union all
select 'name is free', case when sum(there) = 0 then 'all free' else 'STOP' end,
       sum(there) || ' of ' || count(*) || ' names already exist'
  from taken
union all
select 'what it will read: ' || kind || ' ' || obj
         || coalesce('.' || col, ''),
       case when found > 0 then 'there' else 'MISSING' end, ''
  from there where found = 0
union all
select 'what it will read', case when sum(case when found = 0 then 1 else 0 end) = 0
         then 'all there' else 'STOP' end,
       count(*) || ' objects checked'
  from there
union all
select 'arithmetic: ' || name,
       case when exists (select 1 from pg_proc p
                          join pg_namespace n on n.oid = p.pronamespace
                         where n.nspname='public' and p.proname = a.name)
            then 'there' else 'MISSING' end,
       (select count(*)::text || ' overload(s)' from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname='public' and p.proname = a.name)
  from arith a
union all
select 'nothing is on',
       case when to_regclass('public.wage_activation') is null
            then 'not applied yet' else 'ALREADY THERE -- STOP' end,
       coalesce((select count(*)::text || ' row(s)'
                   from pg_class where relname = 'wage_activation'), '0')
union all
/**
 * THE TWO CAPITAL FUNCTIONS, WHICH THE 23 NOVEMBER CAPTURE DID NOT COVER.
 *
 * 113 splices one line into upgrade_stadium (019) and upgrade_training (033)
 * to enforce the approved capital rule. Neither was in the capture, so until
 * 113_CAPTURE_CAPITAL.sql has been run there is no record of what production
 * holds. These rows are the minimum the release gate can check for itself:
 * exactly one function of each name, the anchor present exactly once, and no
 * 113 marker already there. A `STOP` here means the migration would abort
 * mid-release, which is safe but wastes the window.
 */
select 'capital: ' || x.name,
       case when (select count(*) from pg_proc p
                    join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public' and p.proname = x.name) <> 1
            then 'NOT EXACTLY ONE -- STOP'
            when coalesce((select (length(v) - length(replace(v, a.anchor, '')))
                                  / length(a.anchor)
                             from (select replace(p.prosrc, chr(13), '') as v
                                     from pg_proc p
                                     join pg_namespace n on n.oid = p.pronamespace
                                    where n.nspname = 'public'
                                      and p.proname = x.name) q), 0) <> 1
            then 'ANCHOR NOT FOUND EXACTLY ONCE -- STOP'
            when exists (select 1 from pg_proc p
                           join pg_namespace n on n.oid = p.pronamespace
                          where n.nspname = 'public' and p.proname = x.name
                            and p.prosrc like '%113-%')
            then 'ALREADY SPLICED -- STOP'
            else 'one function, anchor once, not yet spliced' end,
       coalesce((select coalesce(p.proacl::text, 'default, which is PUBLIC')
                   from pg_proc p
                   join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = x.name), 'missing')
  /**
   * THE ANCHOR, MINUS ITS TRAILING SEMICOLON, AND THAT IS NOT TIDINESS.
   *
   * The first version of 113_CAPTURE_CAPITAL.sql embedded the whole two-line
   * anchor here, semicolons and doubled quotes and all, and the Supabase SQL
   * editor cut the query in the middle of the literal:
   *
   *   ERROR: 42P01: relation "v_club" does not exist
   *
   * 110, 111 and 112 all carry splice anchors with semicolons in them and
   * all three were applied through that editor without trouble -- because
   * every one of those literals lives inside a `do $do$ ... $do$` block,
   * which the splitter treats as one statement. A multi-line literal at TOP
   * LEVEL, as this is, gets cut.
   *
   * AND IT CANNOT QUOTE THE ANCHOR LINE EITHER, even without its
   * semicolon. That line begins SELECT * INTO v_club -- which in plain SQL
   * is a CREATE TABLE -- so the editor read it as one and offered to run it:
   * "This query creates a table without enabling Row Level Security." The
   * advisor scans the text, and a cut literal would have made it true.
   *
   * So the fragment matched here contains no SELECT, no INTO, no semicolon
   * and no quote. It is still distinctive: FOR UPDATE appears once in each
   * of these two bodies, on the line 113 splices after. The full anchor is
   * verified against the body 113_CAPTURE_CAPITAL.sql returns, which is the
   * text 113 will actually splice and the better place to check it anyway.
   */
  from (values ('upgrade_stadium'), ('upgrade_training')) as x(name)
  cross join (values
    ('claimed_by = p_manager for update')
  ) as a(anchor)
union all
/* approved rule 8 refuses an ambiguous prize, which means apply_ageing
   raises and the rollover stops. Listed here so it is known days ahead
   rather than discovered during one. */
select 'prize attribution: managers not holding exactly one club',
       count(*)::text,
       case when count(*) = 0 then 'none' else 'a prize for one of these '
         || 'would stop a rollover until it is resolved' end
  from (select m.id from managers m
          left join clubs c on c.claimed_by = m.id
         group by m.id having count(c.id) <> 1) q
union all
select 'the size of it: managed clubs', count(*)::text, ''
  from clubs where claimed_by is not null
union all
select 'the size of it: paid players', count(*)::text, ''
  from players p join clubs c on c.id = p.club_id
 where p.academy_club_id is null and c.claimed_by is not null
union all
select 'the size of it: matches this season', count(*)::text, ''
  from matches m join seasons s on s.id = m.season_id where s.is_active
union all
select 'the size of it: loans running', count(*)::text, ''
  from loans where status = 'accepted'
union all
select 'read at (UTC)', to_char(now() at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS'), ''
union all
select 'read at (WAT)', to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'), ''
order by 1;
