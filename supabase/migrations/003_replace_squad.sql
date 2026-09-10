-- 003_replace_squad.sql
--
-- Club Empire: atomic squad replacement.
-- Run in the Supabase SQL Editor on 10 September 2026 (chat 39).
-- This file is a RECORD of what is in the database. Running it again is safe
-- (create or replace), but it is not run automatically by anything.
--
-- Used by: app/api/squad-select/route.ts
--
-- What it does, as ONE all-or-nothing unit:
--   1. Refuses anything but exactly 25 players, before touching any row.
--   2. Claims the one-time squad_selected_at slot; raises ALREADY_SELECTED
--      if it is already taken.
--   3. Deletes the club's old squad.
--   4. Inserts the new squad.
-- If any step fails, Postgres undoes all of them.
--
-- Missing attributes are set to the same defaults as the players table
-- (50 for every attribute, false for is_youth_player, 'Reserve' for
-- squad_role). Inside a function a missing value becomes NULL, not the
-- column default, so the defaults are repeated here on purpose.
--
-- Locked so only the server (service_role, the secret key) can run it.
--
-- Verified after creation:
--   - anon: cannot run; authenticated: cannot run; service_role: can run
--   - a deliberately broken squad (null names) failed AND left the target
--     club untouched (not claimed, still 25 players)
--   - a real save produced 25 players, 11/7/7 roles, real attributes

create or replace function public.replace_squad(p_club_id uuid, p_players jsonb)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_claimed  integer;
  v_inserted integer;
begin
  -- Refuse anything but a full 25-man squad, before touching a single row.
  if jsonb_typeof(p_players) is distinct from 'array'
     or jsonb_array_length(p_players) <> 25 then
    raise exception 'BAD_SQUAD: expected 25 players';
  end if;

  -- Claim the one-time slot. If it is already taken, stop.
  update clubs
     set squad_selected_at = now()
   where id = p_club_id
     and squad_selected_at is null;
  get diagnostics v_claimed = row_count;

  if v_claimed = 0 then
    raise exception 'ALREADY_SELECTED';
  end if;

  -- All inside one unit: if anything below fails, the claim above
  -- and the delete are undone too.
  delete from players where club_id = p_club_id;

  insert into players (
    club_id, name, age, position, overall_rating, potential_rating,
    pace, shooting, passing, dribbling, defending, physical,
    finishing, crossing, tackling, composure, decisions, leadership,
    work_rate, positioning, agility, stamina, strength, jumping,
    is_youth_player, squad_role
  )
  select
    p_club_id, x.name, x.age, x.position, x.overall_rating, x.potential_rating,
    coalesce(x.pace, 50), coalesce(x.shooting, 50), coalesce(x.passing, 50),
    coalesce(x.dribbling, 50), coalesce(x.defending, 50), coalesce(x.physical, 50),
    coalesce(x.finishing, 50), coalesce(x.crossing, 50), coalesce(x.tackling, 50),
    coalesce(x.composure, 50), coalesce(x.decisions, 50), coalesce(x.leadership, 50),
    coalesce(x.work_rate, 50), coalesce(x.positioning, 50), coalesce(x.agility, 50),
    coalesce(x.stamina, 50), coalesce(x.strength, 50), coalesce(x.jumping, 50),
    coalesce(x.is_youth_player, false), coalesce(x.squad_role, 'Reserve')
  from jsonb_to_recordset(p_players) as x(
    name text, age integer, position text,
    overall_rating integer, potential_rating integer,
    pace integer, shooting integer, passing integer, dribbling integer,
    defending integer, physical integer, finishing integer, crossing integer,
    tackling integer, composure integer, decisions integer, leadership integer,
    work_rate integer, positioning integer, agility integer, stamina integer,
    strength integer, jumping integer,
    is_youth_player boolean, squad_role text
  );
  get diagnostics v_inserted = row_count;

  return v_inserted;
end;
$$;

revoke all on function public.replace_squad(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.replace_squad(uuid, jsonb) to service_role;
