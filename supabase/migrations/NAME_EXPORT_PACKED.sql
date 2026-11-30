/*
  NAME_EXPORT_PACKED.sql  --  READ ONLY. Nothing is written, created, altered
  or deleted.

  WHO RUNS IT: Ola, in the Supabase SQL editor, then Export -> CSV.
  WHICH PROJECT: PRODUCTION, wsqkmdopnqsipteswngx.
  WHAT IT DOES: reads only. The same twelve columns about every player that
  NAME_EXPORT.sql returns -- but PACKED, a hundred players to a row.

  WHY IT EXISTS. The editor's result limit resets itself to 100 rows, and a
  4,605-row export therefore arrives with 99 players in it. That happened
  three times in a row, and the third and fourth files were byte-for-byte
  identical, so the limit was plainly not something to keep retrying.

  Rather than ask for the limit to be held open, this returns about
  FORTY-SEVEN rows. A hundred players are packed into each one, separated by
  semicolons, their fields by pipes. Any row limit above fifty will carry the
  whole game.

  It is the same data in a different shape. sim/plan-renames.ts --packed
  unpacks it and everything downstream is unchanged: the same planner, the
  same rules, the same files out. Nothing about the plan depends on which of
  the two exports it was built from, and sim/bench-packed-export.ts proves
  that by building a plan both ways on the bench and comparing them.

  NO NEWLINES INSIDE A CELL, deliberately: a semicolon separates players, so
  every CSV line stays one line and a reader cannot be confused by a quoted
  line break. A pipe or semicolon inside a name would break the format, so
  both are replaced -- no generated name has ever contained either.
*/

with x as (
  select
    row_number() over (order by p.id) - 1 as rn,
    p.id::text
      || '|' || translate(p.name, '|;', '//')
      || '|' || coalesce(p.club_id::text, '')
      || '|' || translate(coalesce(c.name, ''), '|;', '//')
      || '|' || case when c.claimed_by is not null then 'T' else 'F' end
      || '|' || coalesce(p.academy_club_id::text, '')
      || '|' || coalesce(p.owner_club_id::text, '')
      || '|' || coalesce(p.market_tier, '')
      || '|' || p.age::text
      || '|' || p.overall_rating::text
      || '|' || coalesce(p.apps, 0)::text
      || '|' || coalesce(p.goals, 0)::text as line
  from public.players p
  left join public.clubs c on c.id = p.club_id
  where p.name is not null
)
select
  (rn / 100)::int                          as chunk,
  count(*)::int                            as players,
  string_agg(line, ';' order by rn)        as packed
from x
group by 1
order by 1;
