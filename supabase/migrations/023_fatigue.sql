-- 023_fatigue.sql
--
-- Club Empire: players tire, and tired players get hurt (chat 40).
-- Run in the Supabase SQL Editor on 17 September 2026.
-- This file is a RECORD of what is in the database.
--
-- Until now an eighteen-man squad was as good as a twenty-eight-man one, and
-- there was nothing for a manager to do between matches. Freshness is what
-- makes depth worth paying for.
--
-- Note `freshness` is a new column and NOT the existing `stamina`, which is an
-- attribute and stays what it was. The attribute now earns its keep, though: a
-- player with the legs for it tires more slowly.
--
-- THE RULES, measured on a local Postgres over thirty simulated weeks:
--   - a match costs about 12 points, 6 for the fittest and 12 for the least
--   - everyone gets back a share of what they are missing between matches: a
--     fifth if they played, half if they sat out
--   - a manager who NEVER rotates settles around 65 and takes 3.2 injuries in
--     a week; one who rotates two a match sits around 84 and takes far fewer
--
-- The proportional recovery matters. A flat cost sent an ever-present XI to
-- zero by the twelfth match and left it there, which would have crippled a
-- manager who cannot check in during the day rather than leaving him worse
-- off. Ola's rule from the start: absence should cost, not break.
--
-- THE INJURY RATE IS HALVED from the first draft (Ola's call) -- that draft
-- gave nine knocks a week to a club that never rotated, so something was hurt
-- nearly every day.
--
-- apply_match_fatigue runs once per match and refuses to run twice, so a
-- second pass of the scheduler cannot tire a squad twice.

alter table public.players
  add column if not exists freshness   integer not null default 100,
  add column if not exists injured_for integer not null default 0;

alter table public.matches
  add column if not exists fatigue_applied boolean not null default false;

create index if not exists players_injured_idx on public.players (club_id) where injured_for > 0;

create or replace function public.apply_match_fatigue(p_match uuid) returns jsonb
language plpgsql set search_path to 'public' as $fat$
declare
  v_m       matches%rowtype;
  v_tired   integer := 0;
  v_rested  integer := 0;
  v_hurt    integer := 0;
  v_healed  integer := 0;
begin
  update matches set fatigue_applied = true
   where id = p_match and fatigue_applied = false
  returning * into v_m;

  if not found then
    return jsonb_build_object('ok', true, 'alreadyDone', true);
  end if;

  with played as (
    update players p
       set freshness = greatest(0, least(100,
             p.freshness
             + round((100 - p.freshness) * 0.20)::int
             - greatest(4, round(
                 -- what the match took out of him. Widened after the first
                 -- real matchday (chat 40): the first version cost 6 for the
                 -- fittest and 12 for the least, and since generated stamina
                 -- clusters, eleven players came off a match within 4 points
                 -- of each other -- nothing to look at and no reason to rest
                 -- one man over another. It now runs 5 to 15 by stamina, and
                 -- every match costs a little more or less than the last,
                 -- because a hard afternoon takes more out of a man than an
                 -- easy one. Measured over a full week: a spread of 35 points
                 -- across an XI, led by stamina rather than by luck.
                 (10 * (1.9 - (coalesce(p.stamina, 60)::numeric / 60))) + (random() * 4 - 2)
               )::int)))
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and p.squad_role = 'Starting XI'
       and coalesce(p.injured_for, 0) = 0
    returning 1
  )
  select count(*) into v_tired from played;

  with rested as (
    update players p
       set freshness = least(100, p.freshness + round((100 - p.freshness) * 0.50)::int)
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and (p.squad_role is distinct from 'Starting XI' or coalesce(p.injured_for, 0) > 0)
    returning 1
  )
  select count(*) into v_rested from rested;

  with hurt as (
    update players p
       set injured_for = 1 + floor(random() * 6)::int
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and p.squad_role = 'Starting XI'
       and coalesce(p.injured_for, 0) = 0
       and random() < (0.0025 + (100 - p.freshness)::numeric / 100 * 0.0175)
    returning 1
  )
  select count(*) into v_hurt from hurt;

  with healed as (
    update players p
       set injured_for = p.injured_for - 1
     where p.club_id in (v_m.home_club_id, v_m.away_club_id)
       and coalesce(p.injured_for, 0) > 0
    returning 1
  )
  select count(*) into v_healed from healed;

  return jsonb_build_object('ok', true, 'tired', v_tired, 'rested', v_rested,
                            'hurt', v_hurt, 'recovering', v_healed);
end;
$fat$;

revoke all on function public.apply_match_fatigue(uuid) from public, anon, authenticated;
grant execute on function public.apply_match_fatigue(uuid) to service_role;
