/*
  116_ROLLBACK.sql

  Tactix FM: put the adverts table back the way 047 left it.

  WHO RUNS IT: Ola, in the Supabase SQL editor.
  WHICH PROJECT: whichever one 116 was run on -- the bench
    (zmbyehqbmvbooxrhxhkw) or PRODUCTION (wsqkmdopnqsipteswngx).
  WHAT IT DOES: WRITES. It puts take_adverts back to its 047 body and drops
    the four columns and their constraints.

  -------------------------------------------------------------------------
  READ THIS BEFORE RUNNING IT

  DROPPING THE COLUMNS THROWS AWAY EVERY ARTWORK ADDRESS, DESTINATION AND
  BOARD ASSIGNMENT. The sponsor, words, colours, weight, dates and
  impressions are untouched -- so no advert disappears and no campaign loses
  its history -- but every advert becomes text-only and unassigned again,
  and re-applying 116 afterwards gives you empty columns, not the old values.

  If the application has been rolled back and the only problem is that the
  boards are misbehaving, YOU PROBABLY DO NOT NEED THIS. The old application
  ignores the new columns completely; leaving them in place costs nothing
  and keeps the data. Step 1 alone -- the function -- is the whole rollback
  for anything the database is doing wrong.

  So this file is in two halves and THEY ARE RUN SEPARATELY.

  THE BUCKET IS NOT TOUCHED. Dropping it would delete the artwork itself,
  which is the one thing here that cannot be typed back in. An unused bucket
  costs nothing. Remove it by hand, later, if the feature is abandoned.
*/

-- =======================================================================
-- STEP 1 -- THE FUNCTION ONLY.  Run this on its own first.
--
-- Puts take_adverts back to exactly the 047 body and signature. Safe to run
-- whether or not the columns are still there, and it is the only step most
-- rollbacks need: the five columns it returns are the five the old
-- application reads.
-- =======================================================================

begin;

drop function if exists public.take_adverts(integer);

create function public.take_adverts(p_count integer default 6)
returns table (id uuid, sponsor text, body text, bg text, fg text)
language plpgsql
set search_path to 'public'
as $function$
declare
  v_ids uuid[];
begin
  select array_agg(a.id) into v_ids
  from (
    select x.id
      from adverts x
     where x.active
       and (x.starts_at is null or x.starts_at <= now())
       and (x.ends_at is null or x.ends_at > now())
     order by random() ^ (1.0 / x.weight) desc
     limit greatest(1, least(p_count, 12))
  ) a;

  if v_ids is null then
    return;
  end if;

  update adverts set impressions = impressions + 1 where adverts.id = any(v_ids);

  return query
    select a.id, a.sponsor, a.body, a.bg, a.fg
      from adverts a
     where a.id = any(v_ids);
end;
$function$;

-- 047's permissions again. The drop above took them.
revoke all on function public.take_adverts(integer) from public, anon, authenticated;
grant execute on function public.take_adverts(integer) to service_role;

commit;

-- =======================================================================
-- STEP 2 -- THE COLUMNS.  ONLY if the columns themselves must go.
--
-- Take a copy first. This SELECT is the whole of what is about to be lost;
-- run it, export the result, and keep it with the release notes.
--
--   select id, sponsor, image_url, href, cta, slot
--     from public.adverts
--    where image_url is not null or href is not null
--       or cta is not null or slot is not null
--    order by sponsor;
--
-- Then, and only then:
-- =======================================================================

-- begin;
--
-- alter table public.adverts drop constraint if exists adverts_href_is_web;
-- alter table public.adverts drop constraint if exists adverts_image_is_web;
-- alter table public.adverts drop constraint if exists adverts_cta_is_a_word;
-- alter table public.adverts drop constraint if exists adverts_slot_is_a_board;
-- drop index if exists public.adverts_slot_idx;
--
-- alter table public.adverts
--   drop column if exists image_url,
--   drop column if exists href,
--   drop column if exists cta,
--   drop column if exists slot;
--
-- commit;
