/*
  NAME_EXPORT.sql  --  READ ONLY. Nothing is written, created, altered or
  deleted. One SELECT, one exportable result.

  WHO RUNS IT: Ola, in the Supabase SQL editor, then Export → CSV.
  WHICH PROJECT: PRODUCTION, wsqkmdopnqsipteswngx.
  WHAT IT DOES: reads only. It changes nothing and proposes nothing.

  WHY IT EXISTS. The rename plan has to be built from production's own rows,
  and there is no production key in this worktree -- by design (see the memory
  note: production credentials live only in the main checkout). So production
  is planned the way everything else here is: Ola runs a read-only query, the
  CSV comes back, and the plan is computed from it.

      npx --yes tsx sim/plan-renames.ts --csv "<the downloaded file>.csv"

  That produces the proposed list, a before-and-after of every squad, and the
  SQL that would do it -- all of which is reviewed BEFORE anything runs.
  Running it twice gives byte-identical files.

  WHAT IT DOES NOT EXPORT. No manager, no email, no coin balance, no password
  and nothing about a real person. Thirteen columns about footballers who do
  not exist, which is the least that can answer "who shares a name with whom,
  and which of them has actually played".
*/

select
  p.id,
  p.name,
  p.club_id,
  coalesce(c.name, '')                      as club_name,
  (c.claimed_by is not null)                as claimed,
  coalesce(p.academy_club_id::text, '')     as academy_club_id,
  coalesce(p.owner_club_id::text, '')       as owner_club_id,
  coalesce(p.market_tier, '')               as market_tier,
  p.age,
  p.overall_rating,
  coalesce(p.apps, 0)                       as apps,
  coalesce(p.goals, 0)                      as goals
from public.players p
left join public.clubs c on c.id = p.club_id
where p.name is not null
order by p.club_id nulls last, p.id;
