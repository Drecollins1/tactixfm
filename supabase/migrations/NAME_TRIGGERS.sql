/*
  NAME_TRIGGERS.sql  --  READ ONLY. Nothing is written, created, altered or
  deleted.

  WHO RUNS IT: Ola, in the Supabase SQL editor.
  WHICH PROJECT: PRODUCTION, wsqkmdopnqsipteswngx.
  WHAT IT DOES: reads only. It prints every trigger on players in full, and
  the body of the function behind it.

  WHY. A rename is the first UPDATE to players.name this game has ever done.
  What fires on it has therefore never been exercised, and one of the four is
  called shortlist_news -- an AFTER UPDATE trigger that sends managers a
  notification. If that fires on a name change, a cleanup would quietly
  message every manager watching a renamed player. That is not a thing to
  find out afterwards.

  Read the `fires_on` column: a trigger declared UPDATE OF <columns> cannot
  fire on a name change at all. One declared plain UPDATE can, and then the
  body decides.
*/

select
  t.tgname                                    as trigger_name,
  case when t.tgenabled = 'D' then 'DISABLED' else 'enabled' end as state,
  case
    when (t.tgattr::int2[]) is null or array_length(t.tgattr::int2[], 1) is null
      then 'EVERY update -- the body decides'
    else (
      select string_agg(a.attname, ', ' order by a.attnum)
        from unnest(t.tgattr::int2[]) col(num)
        join pg_attribute a
          on a.attrelid = t.tgrelid and a.attnum = col.num
    )
  end                                         as fires_on,
  p.proname                                   as function_name,
  pg_get_triggerdef(t.oid)                    as definition,
  /* does the body mention the name column at all? */
  case when pg_get_functiondef(p.oid) ~* '\mname\M' then 'mentions name'
       else 'never mentions name' end         as body_and_name,
  pg_get_functiondef(p.oid)                   as body
from pg_trigger t
join pg_proc p on p.oid = t.tgfoid
where t.tgrelid = 'public.players'::regclass
  and not t.tgisinternal
order by t.tgname;
