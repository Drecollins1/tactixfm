/*
  NAME_AUDIT.sql  --  READ ONLY. Nothing is written, created, altered or
  deleted. One SELECT, one exportable result.

  WHO RUNS IT: Ola, in the Supabase SQL editor.
  WHICH PROJECT: PRODUCTION, wsqkmdopnqsipteswngx.
  WHAT IT DOES: reads only. It decides nothing and changes nothing. It sizes
  the name repetition problem on the live database, which is the one thing
  that cannot be sized from here -- this worktree has no production key.

  WHAT IT IS FOR. The naming overhaul fixes every player generated from now
  on. Whether any EXISTING player should be renamed is a separate question
  with a cost, and this is the measurement that answers it. Nothing is
  proposed until these numbers are read.

  THE UNIT IS ONE SQUAD, not the league. Five hundred players will share
  surnames whatever the pool is, and should -- that is what a league looks
  like. What a manager sees is his own twenty-five, and the complaint was
  about those: "several different initials followed by Babatunde is still
  repetition."

  A SQUAD MEANS THE PLAYERS A CLUB OWNS. A man on loan sits on the borrowing
  club's `club_id` with his owner on `owner_club_id` (110), so he is counted
  separately and is never a reason to rename anybody: his stay is temporary
  and his name is already written into `loans.player_name` at two clubs.
  Section 6 lists him for information.
*/

with
/* ---- a player's surname, allowing for "van Dijk" and for the old
        initial-only shape "C. Okafor" ---------------------------------- */
named as (
  select
    p.id, p.name, p.club_id, p.academy_club_id, p.owner_club_id,
    p.market_tier, p.age, p.overall_rating, coalesce(p.apps, 0) as apps,
    coalesce(p.goals, 0) as goals,
    w.parts,
    case
      when array_length(w.parts, 1) >= 3
       and lower(w.parts[array_length(w.parts, 1) - 1]) in
           ('de','del','della','di','da','das','dos','du','van','von','der',
            'den','ter','te','le','la','los','bin','ibn','el','al')
      then w.parts[array_length(w.parts, 1) - 1] || ' ' || w.parts[array_length(w.parts, 1)]
      else w.parts[array_length(w.parts, 1)]
    end as surname,
    (array_length(w.parts, 1) >= 2
      and w.parts[1] !~ '^[A-Za-z]\.?$') as has_forename
  from public.players p
  cross join lateral (select regexp_split_to_array(trim(p.name), '\s+') as parts) w
  where p.name is not null
),
/* ---- the squad a man belongs to: owned seniors, or an academy ---------- */
belonging as (
  select n.*,
         case
           when n.club_id is not null
            and (n.owner_club_id is null or n.owner_club_id = n.club_id)
             then n.club_id
           when n.club_id is null and n.academy_club_id is not null
             then n.academy_club_id
           else null
         end as squad_id,
         case
           when n.club_id is not null
            and (n.owner_club_id is null or n.owner_club_id = n.club_id)
             then 'senior'
           when n.club_id is null and n.academy_club_id is not null
             then 'academy'
           when n.club_id is not null and n.owner_club_id <> n.club_id
             then 'on loan'
           else 'market'
         end as where_he_is
    from named n
),
groups as (
  select b.squad_id, b.where_he_is, b.surname, count(*) as n,
         string_agg(b.name, ', ' order by b.name) as who
    from belonging b
   where b.squad_id is not null
   group by 1, 2, 3
  having count(*) > 1
),
same_name as (
  select b.squad_id, b.name, count(*) as n
    from belonging b
   where b.squad_id is not null
   group by 1, 2
  having count(*) > 1
),
namesakes as (
  select name, count(*) as n from named group by 1 having count(*) > 1
),
checks as (
  select 10 as ord, '1 SHAPE' as sect, 'players with a name' as item,
         (select count(*)::text from named) as value,
         'every row that could be renamed' as note
  union all
  select 11, '1 SHAPE', 'in a senior squad he is owned by',
         (select count(*)::text from belonging where where_he_is = 'senior'), ''
  union all
  select 12, '1 SHAPE', 'in a youth academy',
         (select count(*)::text from belonging where where_he_is = 'academy'), ''
  union all
  select 13, '1 SHAPE', 'on loan at another club',
         (select count(*)::text from belonging where where_he_is = 'on loan'),
         'never renamed; see section 6'
  union all
  select 14, '1 SHAPE', 'free agents and market',
         (select count(*)::text from belonging where where_he_is = 'market'), ''
  union all
  select 15, '1 SHAPE', 'names that are an initial and a surname',
         (select count(*)::text from named where not has_forename),
         'the old shape. "C. Okafor" -- no forename exists to show'
  union all
  select 16, '1 SHAPE', 'names with a real forename',
         (select count(*)::text from named where has_forename),
         'if this is above zero, some players are already new-style'

  union all
  select 20, '2 POOL', 'distinct surnames in use',
         (select count(distinct surname)::text from named),
         'the new pool offers 639'
  union all
  select 21, '2 POOL', 'distinct first words in use',
         (select count(distinct parts[1])::text from named),
         'initials, mostly -- which is why so few names go so far'
  union all
  select 22, '2 POOL', 'distinct full names in use',
         (select count(distinct name)::text from named), ''
  union all
  select 23, '2 POOL', 'the commonest surname, and how many carry it',
         (select surname || ' x ' || count(*)::text from named
           group by surname order by count(*) desc, surname limit 1), ''

  union all
  select 30, '3 SQUADS', 'squads counted',
         (select count(distinct squad_id)::text from belonging where squad_id is not null), ''
  union all
  select 31, '3 SQUADS', 'squads with a repeated surname',
         (select count(distinct squad_id)::text from groups),
         'THIS is the complaint, measured'
  union all
  select 32, '3 SQUADS', 'repeated-surname groups in total',
         (select count(*)::text from groups), ''
  union all
  select 33, '3 SQUADS', 'the worst one squad',
         coalesce((select n::text || 'x ' || surname from groups
                    order by n desc, surname limit 1), 'none'), ''
  union all
  select 34, '3 SQUADS', 'players who would have to be renamed',
         (select coalesce(sum(n - 1), 0)::text from groups),
         'one of each group KEEPS his name -- see the rule in sim/plan-renames.ts'

  union all
  select 40, '4 IDENTICAL', 'the same full name twice in ONE squad',
         (select coalesce(sum(n - 1), 0)::text from same_name),
         'worse than a shared surname, and it should be zero'

  union all
  select 50, '5 NAMESAKES', 'names carried by more than one player anywhere',
         (select count(*)::text from namesakes),
         'NOT a fault and NOT in the cleanup: two clubs may each have an '
         'Okafor, as two real clubs may. Here because migration 100 credits '
         'a name-only event to nobody when two men share a name.'

  union all
  select 60, '6 UNTOUCHED', 'loans rows carrying a player_name',
         (select count(*)::text from public.loans where player_name is not null),
         'history. Keeps the name it was written with.'
  union all
  select 61, '6 UNTOUCHED', 'market_log rows carrying a player_name',
         (select count(*)::text from public.market_log),
         'history. Keeps the name it was written with.'
  union all
  select 62, '6 UNTOUCHED', 'transfers with a swap partner named',
         (select count(*)::text from public.transfers where swap_with_name is not null),
         'history (071). Keeps the name it was written with.'
  union all
  select 63, '6 UNTOUCHED', 'notifications that may name a player',
         (select count(*)::text from public.notifications), 'wording is left alone'
  union all
  select 64, '6 UNTOUCHED', 'players on loan right now',
         (select count(*)::text from belonging where where_he_is = 'on loan'),
         'A LOAN NEVER RENAMES ANYBODY. He is not counted in his host squad.'
  union all
  select 65, '6 UNTOUCHED', 'matches with commentary stored',
         (select count(*)::text from public.matches where commentary is not null),
         'each event carries playerId AND the name as it was. 083/100 credit '
         'by id; the wording is never rewritten.'
)
select ord, sect, item, value, note from checks
union all
/* ---- the actual list, so the size is not just a number ---------------- */
select 100 + row_number() over (order by g.n desc, c.name, g.surname),
       '7 THE LIST',
       coalesce(c.name, 'academy of ' || coalesce(a.name, '?'))
         || case when c.claimed_by is not null then '  [MANAGED]' else '' end,
       g.n::text || 'x ' || g.surname,
       g.who
  from groups g
  left join public.clubs c on c.id = g.squad_id and g.where_he_is = 'senior'
  left join public.clubs a on a.id = g.squad_id and g.where_he_is = 'academy'
 order by 1;
