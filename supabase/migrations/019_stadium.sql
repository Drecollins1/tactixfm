-- 019_stadium.sql
--
-- Club Empire: coins buy something other than players (chat 40).
-- Run in the Supabase SQL Editor on 15 September 2026.
-- This file is a RECORD of what is in the database.
--
-- stadium_level has sat on every club since the Bubble days, at 1, read by
-- nothing. A manager who liked his squad had nowhere for his coins to go.
--
-- A bigger ground is deliberately the safest upgrade there is: it touches no
-- player's rating, so the market stays honest and the balance measured in
-- chats 39 and 40 is untouched. It only makes a home crowd worth more, and
-- only at home. Measured over 15,000 matches a level: home wins go from 39.5%
-- at level 1 to 45.1% at level 6, and away wins from 30.0% to 26.1%.
--
-- EACH DIVISION UNLOCKS ONE MORE LEVEL (Ola's decision), so a big ground is
-- something promotion earns rather than something coins alone buy. A relegated
-- club keeps what it built and simply cannot build further until it climbs
-- back -- losing a ground you paid for would be a punishment on top of a
-- punishment.
--
-- upgrade_stadium takes the coins and raises the level in guarded statements,
-- so two taps in the same second buy one level and not two. Tested on a local
-- Postgres, concurrently: exactly one upgrade, and the coins agreed with it.

create or replace function public.stadium_cap(p_tier text) returns integer
language sql immutable set search_path to 'public' as $cap$
  select case p_tier
           when 'Bronze' then 2 when 'Silver' then 3 when 'Gold' then 4
           when 'Platinum' then 5 when 'Elite' then 6 else 2 end
$cap$;

create or replace function public.stadium_cost(p_level integer) returns integer
language sql immutable set search_path to 'public' as $cost$
  select case p_level
           when 2 then 40000 when 3 then 100000 when 4 then 220000
           when 5 then 450000 when 6 then 900000 else null end
$cost$;

create or replace function public.upgrade_stadium(p_manager uuid) returns jsonb
language plpgsql set search_path to 'public' as $up$
declare
  v_club   clubs%rowtype;
  v_cap    integer;
  v_next   integer;
  v_cost   integer;
  v_coins  integer;
begin
  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  v_cap  := stadium_cap(v_club.league_tier);
  v_next := coalesce(v_club.stadium_level, 1) + 1;

  if v_next > v_cap then raise exception 'CAPPED'; end if;

  v_cost := stadium_cost(v_next);
  if v_cost is null then raise exception 'CAPPED'; end if;

  update managers
     set coins = coins - v_cost
   where id = p_manager and coins >= v_cost
  returning coins into v_coins;

  if v_coins is null then raise exception 'NOT_ENOUGH'; end if;

  update clubs
     set stadium_level = v_next
   where id = v_club.id and coalesce(stadium_level, 1) = v_next - 1;

  if not found then raise exception 'RACED'; end if;

  return jsonb_build_object('ok', true, 'level', v_next, 'paid', v_cost, 'coins', v_coins);
end;
$up$;

revoke all on function public.upgrade_stadium(uuid) from public, anon, authenticated;
grant execute on function public.upgrade_stadium(uuid) to service_role;
