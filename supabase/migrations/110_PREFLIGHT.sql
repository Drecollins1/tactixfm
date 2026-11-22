-- PREFLIGHT FOR 110 -- READ-ONLY, AND ONE RESULT SET.
--
-- Run this on PRODUCTION before 110. It writes nothing: it is a single
-- SELECT, and there is no second statement in the file.
--
-- ONE RESULT SET, ON PURPOSE. The first version of this file was eight
-- separate statements, and the Supabase SQL editor shows only the last
-- one's grid -- so "download the result" would have fetched the count of
-- outstanding offers and left the ten function definitions, which are the
-- whole rollback, on the floor. Everything is now one query: one grid, one
-- CSV, nothing to miss.
--
-- HOW TO RETURN IT
--
--   1. paste the whole file into the Club Empire SQL editor and run it;
--   2. download the result as CSV (the grid's download button);
--   3. send that file back.
--
-- The CSV will have around 60 rows and a `definition` column holding
-- multi-line SQL. That is expected: CSV quotes embedded newlines, and the
-- ten rows in section 9 ARE the rollback.
--
-- WHY IT CANNOT BE SKIPPED. 110 replaces ten functions that are already
-- running, and production's copies of several are HAND-EDITED:
-- apply_rollover differs from the repository in two places (migration 105),
-- sell_player is 032 plus 033's substitution, and set_lineup and
-- restore_lineups match no text in the repository at all. So the repository
-- is not a record of what is running, and a rollback written from it would
-- install a body nobody has ever run. That is the lesson of 035 and the
-- reason 076_ROLLBACK.sql has the shape it does.
--
-- NO DRY RUN YET, AND NO MIGRATION. This file touches nothing.

with
/* the ten functions 110 splices, and nothing else */
spliced(name) as (values
  ('complete_offer'), ('make_offer'), ('respond_offer'), ('sell_player'),
  ('buy_player'), ('offer_for_star'), ('promote_prospect'),
  ('set_not_for_sale'), ('player_state'), ('replace_squad')
),
/* everything 110 CREATES: if one already exists, the rollback must put the
   older definition back instead of dropping it */
creates(name) as (values
  ('squad_load'), ('playable'), ('loan_fee_cap'), ('rollover_gate_at'),
  ('loan_returns_at'), ('loan_lock'), ('loan_match_in_play'),
  ('loan_close'), ('propose_loan'), ('answer_loan'),
  ('return_loan_early'), ('return_loans_at_rollover'), ('expire_loans'),
  ('name_the_loan'), ('players_on_loan_guard'), ('one_def'), ('splice_once')
),
rows_out as (

  /* ---------------------------------------------------------------- 1 */
  select 1 as seq, '1. run' as section,
         'captured at' as item,
         now()::text as verdict,
         null::text as signature, null::text as owner, null::text as security,
         null::text as acl, null::int as chars, null::int as chars_lf,
         null::text as md5_full, null::text as md5_lf, null::text as definition
  union all
  select 1, '1. run', 'database', current_database()
       || ' / ' || coalesce(current_setting('server_version', true), '?'),
         null, null, null, null, null, null, null, null, null
  union all
  select 1, '1. run', 'this must be production',
         case when current_database() = 'postgres'
              then 'postgres -- check the project ref in the editor URL'
              else current_database() end,
         null, null, null, null, null, null, null, null, null

  /* ---------------------------------------------------------------- 2
     does anything 110 creates already exist? */
  union all
  select 2, '2. does it already exist', 'function ' || c.name,
         case when p.oid is null then 'absent -- rollback DROPS it'
              else 'ALREADY EXISTS -- rollback must RESTORE it; its'
                || ' definition is in section 9b' end,
         case when p.oid is null then null
              else p.oid::regprocedure::text end,
         case when p.oid is null then null
              else pg_get_userbyid(p.proowner) end,
         null,
         case when p.oid is null then null
              else coalesce(array_to_string(p.proacl, ' '), 'DEFAULT') end,
         null, null, null, null,
         case when p.oid is null then null
              else pg_get_functiondef(p.oid) || ';' end
    from creates c
    left join pg_proc p
      on p.proname = c.name and p.pronamespace = 'public'::regnamespace
  union all
  select 2, '2. does it already exist', 'column players.' || c.want,
         case when a.attname is null then 'absent -- rollback DROPS it'
              else 'ALREADY EXISTS -- do not apply 110 until understood' end,
         null, null, null, null, null, null, null, null, null
    from (values ('owner_club_id'), ('loan_until')) as c(want)
    left join pg_attribute a
      on a.attrelid = 'public.players'::regclass and a.attname = c.want
     and a.attnum > 0 and not a.attisdropped
  union all
  select 2, '2. does it already exist', 'table loans',
         case when to_regclass('public.loans') is null
              then 'absent -- rollback DROPS it'
              else 'ALREADY EXISTS -- do not apply 110 until understood' end,
         null, null, null, null, null, null, null, null, null
  union all
  select 2, '2. does it already exist', 'trigger players_on_loan_guard',
         case when not exists (select 1 from pg_trigger
                                where tgname='players_on_loan_guard')
              then 'absent -- rollback DROPS it'
              else 'ALREADY EXISTS -- do not apply 110 until understood' end,
         null, null, null, null, null, null, null, null, null

  /* ---------------------------------------------------------------- 3
     the ten: exactly one definition each? one_def raises otherwise */
  union all
  select 3, '3. the ten resolve', s.name,
         case when count(p.oid) = 1 then 'ok -- exactly one'
              when count(p.oid) = 0 then 'MISSING -- 110 will raise'
              else 'OVERLOADED (' || count(p.oid) || ') -- 110 will raise' end,
         null, null, null, null, null, null, null, null, null
    from spliced s
    left join pg_proc p
      on p.proname = s.name and p.pronamespace = 'public'::regnamespace
   group by s.name

  /* ---------------------------------------------------------------- 4
     squads already at the ceiling complete_offer is about to gain */
  union all
  select 4, '4. squads at 28 or over',
         c.name || ' (' || c.id || ')',
         (select count(*) from players p where p.club_id = c.id)::text
           || ' players; ' ||
         (select count(*) from offers o
            where o.from_club_id = c.id and o.status in ('pending','countered')
              and o.swap_player_id is null)::text || ' cash offers out',
         null, null, null, null, null, null, null, null, null
    from clubs c
   where (select count(*) from players p where p.club_id = c.id) >= 28
  union all
  select 4, '4. squads at 28 or over', '(none)', 'no squad is at 28',
         null, null, null, null, null, null, null, null, null
   where not exists (
     select 1 from clubs c
      where (select count(*) from players p where p.club_id = c.id) >= 28)

  /* ---------------------------------------------------------------- 5
     pending CASH offers that SQUAD_FULL would now refuse. A swap is net
     zero and still completes, so swaps are excluded. */
  union all
  select 5, '5. offers 110 would now refuse',
         o.id::text,
         bc.name || ' buying from ' || sc.name || ' for ' || o.fee
           || ' -- buyer already has ' ||
           (select count(*) from players p where p.club_id = o.from_club_id)::text,
         null, null, null, null, null, null, null, null, null
    from offers o
    join clubs bc on bc.id = o.from_club_id
    join clubs sc on sc.id = o.to_club_id
   where o.status in ('pending','countered') and o.swap_player_id is null
     and (select count(*) from players p where p.club_id = o.from_club_id) >= 28
  union all
  select 5, '5. offers 110 would now refuse', '(none)',
         'no pending cash offer would be refused',
         null, null, null, null, null, null, null, null, null
   where not exists (
     select 1 from offers o
      where o.status in ('pending','countered') and o.swap_player_id is null
        and (select count(*) from players p
              where p.club_id = o.from_club_id) >= 28)

  /* ---------------------------------------------------------------- 6
     is anything being played? 110 locks match rows, scheduled ones too */
  union all
  select 6, '6. what is live', m.status,
         count(*)::text || ' matches',
         null, null, null, null, null, null, null, null, null
    from matches m where m.status in ('live','in_progress')
   group by m.status
  union all
  select 6, '6. what is live', '(none)', 'nothing is live or in progress',
         null, null, null, null, null, null, null, null, null
   where not exists (select 1 from matches
                      where status in ('live','in_progress'))
  union all
  select 6, '6. what is live', 'offers awaiting an answer',
         (select count(*)::text from offers
           where status in ('pending','countered')),
         null, null, null, null, null, null, null, null, null

  /* ---------------------------------------------------------------- 7
     the window, for the record only: 110 writes no game row, so its state
     does not gate the apply */
  union all
  select 7, '7. for the record', 'transfer_window_open()',
         public.transfer_window_open()::text,
         null, null, null, null, null, null, null, null, null
  union all
  select 7, '7. for the record', 'active season end_date',
         (select end_date::text from seasons where is_active),
         null, null, null, null, null, null, null, null, null

  /* ---------------------------------------------------------------- 8
     THE ROLLBACK MATERIAL -- the ten, complete.
     `definition` is a whole CREATE OR REPLACE FUNCTION statement, which is
     what restores the body AND leaves the owner and the ACL alone. */
  union all
  select 8, '8. ROLLBACK: the ten spliced', p.proname,
         'capture this verbatim',
         p.oid::regprocedure::text,
         pg_get_userbyid(p.proowner),
         case when p.prosecdef then 'SECURITY DEFINER' else 'security invoker' end,
         coalesce(array_to_string(p.proacl, ' '), 'DEFAULT -- execute to public'),
         length(p.prosrc),
         length(replace(p.prosrc, chr(13), '')),
         md5(p.prosrc),
         md5(replace(p.prosrc, chr(13), '')),
         pg_get_functiondef(p.oid) || ';'
    from pg_proc p
    join spliced s on s.name = p.proname
   where p.pronamespace = 'public'::regnamespace

  /* ---------------------------------------------------------------- 9
     and anything 110 creates that ALREADY EXISTS, complete, for the same
     reason. Normally empty. */
  union all
  select 9, '9b. ROLLBACK: names 110 creates that already exist', p.proname,
         'RESTORE this instead of dropping it',
         p.oid::regprocedure::text,
         pg_get_userbyid(p.proowner),
         case when p.prosecdef then 'SECURITY DEFINER' else 'security invoker' end,
         coalesce(array_to_string(p.proacl, ' '), 'DEFAULT -- execute to public'),
         length(p.prosrc),
         length(replace(p.prosrc, chr(13), '')),
         md5(p.prosrc),
         md5(replace(p.prosrc, chr(13), '')),
         pg_get_functiondef(p.oid) || ';'
    from pg_proc p
    join creates c on c.name = p.proname
   where p.pronamespace = 'public'::regnamespace
  union all
  select 9, '9b. ROLLBACK: names 110 creates that already exist', '(none)',
         'nothing 110 creates exists yet -- the rollback drops them all',
         null, null, null, null, null, null, null, null, null
   where not exists (
     select 1 from pg_proc p join creates c on c.name = p.proname
      where p.pronamespace = 'public'::regnamespace)

  /* --------------------------------------------------------------- 10
     the loans table, if it somehow exists, so the rollback knows */
  union all
  select 10, '10. for the record', 'loans table acl',
         coalesce(array_to_string(cl.relacl, ' '), 'DEFAULT'),
         null, pg_get_userbyid(cl.relowner),
         case when cl.relrowsecurity then 'RLS on' else 'RLS OFF' end,
         null, null, null, null, null, null
    from pg_class cl where cl.oid = to_regclass('public.loans')
)
select seq, section, item, verdict, signature, owner, security, acl,
       chars, chars_lf, md5_full, md5_lf, definition
  from rows_out
 order by seq, section, item nulls first;

-- The two md5 columns are deliberate. A body pasted into the SQL editor from
-- a Windows checkout is stored with CRLF, so md5_full will not match the same
-- text from a file while md5_lf will. Comparing with chr(13) removed is the
-- only comparison that means anything -- and it is also why every splice
-- anchor in 110 is a single line: a two-line anchor with \n between them
-- matches nothing at all in a CRLF body.
