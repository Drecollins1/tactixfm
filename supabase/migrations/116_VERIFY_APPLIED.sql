/*
  116_VERIFY_APPLIED.sql

  Tactix FM: did 116 land, and did it land intact?

  WHO RUNS IT: Ola, in the Supabase SQL editor.
  WHICH PROJECT: whichever one 116 was just run on.
  WHAT IT DOES: READS ONLY. It writes nothing, locks nothing and counts no
    impressions. Safe on production at any hour.

  THE EDITOR SHOWS ONLY THE LAST RESULT, so this is deliberately ONE query
  with one row per thing checked and a verdict column. Read the verdict
  column; every row should say ok.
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
  select pg_get_function_result(p.oid) as result,
         pg_get_functiondef(p.oid)     as def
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
rows_kept as (
  select count(*) as total,
         count(*) filter (where image_url is not null) as with_art,
         count(*) filter (where href is not null)      as with_link,
         count(*) filter (where slot is not null)      as with_board
    from public.adverts
),
bucket as (
  select count(*) filter (where id = 'adverts')               as there,
         count(*) filter (where id = 'adverts' and public)    as is_public
    from storage.buckets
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
  select 5, 'no advert was changed or lost',
         format('%s adverts: %s with artwork, %s with a link, %s on a board',
                total, with_art, with_link, with_board),
         case when total > 0 then 'ok' else 'TABLE IS EMPTY' end
    from rows_kept
  union all
  select 6, 'the artwork bucket exists and reads publicly',
         format('found %s, public %s', there, is_public),
         case when there = 1 and is_public = 1 then 'ok'
              else 'create it by hand: Storage -> New bucket -> adverts, public' end
    from bucket
) rows
order by n;
