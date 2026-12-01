/*
  116_VERIFY_APPLIED.sql

  Tactix FM: did 116 land, and did it land intact?

  WHO RUNS IT: Ola, in the Supabase SQL editor.
  WHICH PROJECT: whichever one 116 was run on. Both, by now.
  WHAT IT DOES: READS ONLY. It writes nothing, locks nothing and counts no
    impressions. Safe on production at any hour, including mid-round.

  THE EDITOR SHOWS ONLY THE LAST RESULT, so this is deliberately ONE query
  with one row per thing checked and a verdict column. Read the verdict
  column; every row should say ok.

  -------------------------------------------------------------------------
  WHAT THESE CHECKS DO AND DO NOT ESTABLISH

  An earlier version of this file had a row labelled "no advert was changed
  or lost" whose test was `count(*) > 0`. That claim was not supported by
  that test, and a verification that overstates itself is worse than one
  that is missing: it gets quoted later as if it had proved something.

  WHAT CAN BE ESTABLISHED HERE, with no baseline taken beforehand:

    - that the four columns, the four constraints and the nine-column
      function exist                                          (rows 1, 2, 3)
    - that execute on the function is service_role ONLY       (row 4)
    - that the migration BACKFILLED NOTHING: every one of the four new
      columns is null on every row                            (row 5)
    - that the migration INSERTED NOTHING: the newest advert predates it,
      so no row arrived with it                               (row 6)
    - that the bucket exists and is configured as intended -- public, half
      a megabyte, three image types and nothing else          (row 7)

  WHAT CANNOT BE ESTABLISHED HERE:

    - THAT NO ROW WAS DELETED. A count proves that only against a count
      taken beforehand, and none was. Row 8 reports the number so it can be
      compared with what you expect, and it has no verdict for that reason.
    - THAT NO EXISTING VALUE WAS EDITED. Same problem: there is no
      before-image of sponsor, body, bg, fg, weight or dates to compare to.

  What those two rest on instead is the text of the migration: it contains
  no DELETE and no UPDATE against public.adverts. Every write in it is
  additive DDL. That is an argument from the script, not a measurement, and
  it is stated here as such.
*/

with columns_there as (
  select count(*) filter (where column_name = 'image_url') as image_url,
         count(*) filter (where column_name = 'href')      as href,
         count(*) filter (where column_name = 'cta')       as cta,
         count(*) filter (where column_name = 'slot')      as slot
    from information_schema.columns
   where table_schema = 'public' and table_name = 'adverts'
),
constraints_there as (
  select count(*) as n
    from pg_constraint
   where conrelid = 'public.adverts'::regclass
     and conname in ('adverts_href_is_web', 'adverts_image_is_web',
                     'adverts_cta_is_a_word', 'adverts_slot_is_a_board')
),
fn as (
  select pg_get_function_result(p.oid) as result
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'take_adverts'
),
acl as (
  select
    has_function_privilege('anon',          'public.take_adverts(integer)', 'execute') as anon_can,
    has_function_privilege('authenticated', 'public.take_adverts(integer)', 'execute') as auth_can,
    has_function_privilege('service_role',  'public.take_adverts(integer)', 'execute') as service_can
),
filled as (
  select count(*)                                        as total,
         count(*) filter (where image_url is not null)    as with_art,
         count(*) filter (where href is not null)         as with_link,
         count(*) filter (where cta is not null)          as with_cta,
         count(*) filter (where slot is not null)         as with_board,
         max(created_at)                                  as newest
    from public.adverts
),
bucket as (
  select count(*)                                                   as there,
         bool_or(public)                                            as is_public,
         max(file_size_limit)                                       as limit_bytes,
         max(array_to_string(allowed_mime_types, ', '))             as types
    from storage.buckets
   where id = 'adverts'
)
select * from (
  select 1 as n, 'the four columns exist' as check,
         format('image_url %s, href %s, cta %s, slot %s', image_url, href, cta, slot) as found,
         case when image_url + href + cta + slot = 4 then 'ok' else 'MISSING' end as verdict
    from columns_there
  union all
  select 2, 'the four check constraints exist', n::text,
         case when n = 4 then 'ok' else 'MISSING' end from constraints_there
  union all
  select 3, 'take_adverts returns the nine columns',
         coalesce((select result from fn), 'NO SUCH FUNCTION'),
         case when (select result from fn) like '%image_url%'
               and (select result from fn) like '%slot%' then 'ok'
              else 'WRONG SHAPE' end
  union all
  /*
    THE ONE THAT MATTERS MOST. The drop in 116 took 047's permissions with
    it, and if the grants at the bottom were lost or edited out, this
    function is callable by every signed-in browser -- which would let
    anybody run up a sponsor's impression count from a console.
  */
  select 4, 'execute is service_role ONLY',
         format('anon %s, authenticated %s, service_role %s', anon_can, auth_can, service_can),
         case when not anon_can and not auth_can and service_can then 'ok'
              else 'EXPOSED -- re-run the revoke/grant from 116' end
    from acl
  union all
  /*
    NOTHING WAS BACKFILLED. On a database where no advert has been
    configured yet, all four of these must be zero: the migration added the
    columns and wrote nothing into them. Once you start selling boards they
    will not be zero, and that is not a failure -- the row says how many
    have been configured, which is the number to sanity-check against what
    you have actually sold.
  */
  select 5, 'the migration wrote nothing into the new columns',
         format('%s with artwork, %s with a link, %s with a button word, %s on a board',
                with_art, with_link, with_cta, with_board),
         case when with_art + with_link + with_cta + with_board = 0
              then 'ok -- nothing configured yet'
              else 'adverts have been configured since; check the count is yours' end
    from filled
  union all
  /*
    NOTHING WAS INSERTED. 116 was run on 1 December 2026. If the newest
    advert is older than that, no row arrived with the migration.
  */
  select 6, 'no advert was created by the migration',
         format('newest advert created %s', coalesce(newest::text, 'no adverts at all')),
         case when newest is null then 'TABLE IS EMPTY'
              when newest < timestamptz '2026-12-01 00:00:00+00' then 'ok'
              else 'something newer than the migration exists -- is it yours?' end
    from filled
  union all
  /*
    THE BUCKET, AND THAT IT IS SET UP THE WAY THE UPLOAD ROUTE EXPECTS. The
    insert that creates it is outside 116's transaction, so it is the one
    part that can be absent while everything else succeeded. Public read is
    needed because a board on a public match page has to be fetchable by
    whoever is looking at it; the size and type limits are the same ones
    /api/admin/adverts/artwork enforces, set here so they cannot be
    bypassed.
  */
  select 7, 'the artwork bucket exists and is configured as intended',
         case when there = 0 then 'NOT THERE'
              else format('public %s, limit %s bytes, types [%s]',
                          is_public, limit_bytes, types) end,
         case when there = 0
                then 'create it: Storage -> New bucket -> adverts, public'
              when is_public and limit_bytes = 524288
                   and types = 'image/png, image/jpeg, image/webp'
                then 'ok'
              else 'THERE BUT NOT AS INTENDED -- see 116 step 4' end
    from bucket
  union all
  /*
    NO VERDICT ON PURPOSE. A count can only show a deletion against a count
    taken beforehand, and none was taken. This is here to be compared with
    what you expect by eye. 116 contains no DELETE and no UPDATE against
    public.adverts -- that, and not this number, is the reason to believe
    nothing was removed.
  */
  select 8, 'how many adverts there are (no verdict -- see the header)',
         total::text, '-' from filled
) rows
order by n;
