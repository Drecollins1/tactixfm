-- 113_CAPTURE_CAPITAL.sql -- READ-ONLY. Run on PRODUCTION
-- (wsqkmdopnqsipteswngx) and send the result back as CSV.
--
-- WHO RUNS IT: Ola, in the Supabase SQL editor. IT READS ONLY: every row is
-- a select, it creates nothing, changes nothing and charges nobody.
--
-- ===========================================================================
-- WHY THERE IS A SECOND CAPTURE
-- ===========================================================================
--
-- 113_CAPTURE_PRODUCTION.sql, run on 23 November, took the ten function
-- bodies 113 was going to edit. Since then 113 grew two more: the approved
-- capital-spending rule had to be enforced somewhere, and the only two paths
-- in the game that spend coins on something that is not a player are
-- upgrade_stadium (019) and upgrade_training (033).
--
-- NEITHER WAS IN THAT CAPTURE, so there is no record of what production's
-- copies actually contain. 113 splices one line into each rather than
-- replacing them, and 113_WITHDRAW removes exactly that line again by exact
-- string -- which is the safest possible edit, because it touches only what
-- 113 added. But that is not the same thing as knowing what is there. Ola,
-- 24 November: "Exact inverse splicing is useful, but does not establish
-- what production currently contains." 105 is the standing reason to care:
-- apply_rollover was hand-edited in production with two differences from the
-- repository and no migration to explain them.
--
-- ===========================================================================
-- THE FIRST VERSION OF THIS FILE FAILED IN THE EDITOR, AND WHY
-- ===========================================================================
--
-- It embedded the two-line splice anchor as a string literal so the query
-- could count it. That literal contained SEMICOLONS and DOUBLED QUOTES, and
-- the SQL editor's statement splitter cut the query in the middle of it --
--
--   ERROR: 42P01: relation "v_club" does not exist
--
-- -- because a fragment of plpgsql source ended up outside the quotes and
-- was read as SQL. Nothing ran and nothing was changed; it is read-only
-- either way.
--
-- AND THE SECOND ATTEMPT WAS STILL WRONG. It dropped the semicolon but kept
-- the rest of the anchor line -- the line that reads a club row into the
-- variable v_club. In plpgsql that is an assignment. In plain SQL the same
-- words make a new table, and the editor read them that way and offered to
-- run it:
--
--   "This query creates a table without enabling Row Level Security.
--    Clients using anon or authenticated keys may be able to access v_club."
--
-- That dialog was the editor about to write to production. Cancelled, and
-- nothing was created.
--
-- SO THE FRAGMENT MATCHED BELOW CONTAINS NO SELECT, NO INTO, NO SEMICOLON
-- AND NO QUOTE CHARACTER. It is still distinctive -- "for update" appears
-- once in each of these two bodies, on the very line 113 splices after --
-- and the FULL anchor is verified afterwards against the body this returns,
-- which is more reliable than counting it in the editor anyway, because the
-- body is the thing 113 will actually splice.
--
-- NOTHING IN THIS FILE NOW LOOKS LIKE DDL TO ANYTHING, however it is cut.
--
-- WHAT TO SEND BACK: the whole grid, as CSV. Group 1 is two long bodies, so
-- it is last in the output; everything else is one line each.

/* ------------------------------------------------------------------ group 0
   when it was read */
select 0 as grp, 'read at (UTC)' as item,
       to_char(now() at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US+00') as detail,
       null::text as md5_lf, null::text as body
union all
select 0, 'read at (WAT)',
       to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'),
       null, null

/* ------------------------------------------------------------------ group 2
   the shape of each one: arguments, owner, volatility, search_path, the
   grants, and how big it is. The same fields the 23 November capture took,
   so the two can be read side by side. */
union all
select 2,
       'SHAPE ' || p.proname,
       p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
         || ' | owner ' || pg_get_userbyid(p.proowner)
         || ' | ' || case p.provolatile when 'i' then 'immutable'
                                        when 's' then 'stable'
                                        else 'volatile' end
         || ' | ' || case when p.prosecdef then 'security definer'
                          else 'security invoker' end
         || ' | config ' || coalesce(array_to_string(p.proconfig, ','), 'none')
         || ' | acl ' || coalesce(p.proacl::text, 'default, which is PUBLIC')
         || ' | returns ' || pg_get_function_result(p.oid)
         || ' | ' || ((length(p.prosrc)
              - length(replace(p.prosrc, chr(10), ''))) + 1) || ' lines, '
         || length(p.prosrc) || ' chars',
       md5(replace(p.prosrc, chr(13), '')),
       null
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('upgrade_stadium', 'upgrade_training')

/* ------------------------------------------------------------------ group 3
   HOW MANY OF EACH THERE ARE. 113 refuses to splice unless there is exactly
   one, so an overload would stop the migration. */
union all
select 3, 'COUNT ' || x.name,
       (select count(*)::text from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = x.name),
       null, null
  from (values ('upgrade_stadium'), ('upgrade_training')) as x(name)

/* ------------------------------------------------------------------ group 4
   THE DISTINCTIVE PART OF THE ANCHOR, counted in production's own text. It
   must appear EXACTLY ONCE in each body.

   This is the first line of the two-line anchor 113 splices on, minus its
   trailing semicolon -- that is the only reason it stops where it does. The
   second line is checked against the returned body rather than here. */
union all
select 4, 'ANCHOR LINE 1 ' || x.name,
       coalesce((
         select ((length(v) - length(replace(v, f.frag, '')))
                 / length(f.frag))::text || ' occurrence(s)'
           from (select replace(p.prosrc, chr(13), '') as v
                   from pg_proc p
                   join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = x.name) q
       ), 'function not found'),
       null, null
  from (values ('upgrade_stadium'), ('upgrade_training')) as x(name)
  cross join (values
    ('claimed_by = p_manager for update')
  ) as f(frag)

/* ------------------------------------------------------------------ group 5
   AND THE SECOND LINE, by the two words that make it distinctive. NO_CLUB is
   quoted in the source, but searching for the bare word needs no quotes
   here. */
union all
select 5, 'ANCHOR LINE 2 ' || x.name,
       coalesce((
         select ((length(v) - length(replace(v, 'NO_CLUB', '')))
                 / length('NO_CLUB'))::text || ' mention(s) of NO_CLUB'
           from (select replace(p.prosrc, chr(13), '') as v
                   from pg_proc p
                   join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = x.name) q
       ), 'function not found'),
       null, null
  from (values ('upgrade_stadium'), ('upgrade_training')) as x(name)

/* ------------------------------------------------------------------ group 6
   AND THAT NEITHER IS ALREADY SPLICED. A 113 marker here would mean 113 has
   been applied to this database already. */
union all
select 6, 'ALREADY SPLICED ' || x.name,
       coalesce((select case when p.prosrc like '%113-%' then 'YES, STOP'
                             else 'no' end
                   from pg_proc p
                   join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = x.name),
                'function not found'),
       null, null
  from (values ('upgrade_stadium'), ('upgrade_training')) as x(name)

/* ------------------------------------------------------------------ group 1
   THE BODIES. Last, because they are long. This is the text 113_WITHDRAW
   will be able to restore verbatim once it is recorded, and the text the
   full anchor is verified against. */
union all
select 1, 'BODY ' || p.proname,
       p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
       md5(replace(p.prosrc, chr(13), '')),
       p.prosrc
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('upgrade_stadium', 'upgrade_training')

order by grp, item
