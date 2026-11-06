-- 082_restore_lineups_checks_the_squad.sql
--
-- Tactix FM: a stale lineup snapshot must not rewrite a squad it no longer
-- describes.
--
-- WHAT WENT WRONG (6 November 2026, FMT, chat 59).
--
-- A new manager claimed FMT at 11:26:27 -- fifteen seconds after one of its
-- fixtures had kicked off -- and picked his eighteen at 11:30:16. That calls
-- replace_squad(), which DELETES the club's old players and inserts the new
-- ones. The match was still being played.
--
-- At 11:32:44 it reached full time, and restoreFinished() called
-- restore_lineups(). The snapshot in matches.lineup_before held the ids of
-- the eleven and the seven who had started -- every one of them deleted two
-- minutes earlier. The guard it had to pass was this:
--
--     if array_length(v_xi, 1) = 11 then
--
-- which asks only how many ids were WRITTEN DOWN, never whether any of them
-- still exists. Eleven ids were written down, so the update ran, and it runs
-- across every player at the club:
--
--     set squad_role = case when id = any(v_xi)  then 'Starting XI'
--                           when id = any(v_bn)  then 'Bench'
--                           else 'Reserve' end
--      where club_id = v_club;
--
-- No id matched either list, so the else branch took the whole squad. The
-- club went to its next fixture with nobody in the eleven, and the match
-- could not start: "FMT has only 0 players in its Starting XI."
--
-- Twelve of FMT's fixtures were standing in front of it, every one of them
-- certain to fail the same way.
--
-- THE CHECK THAT WAS MISSING IS ONE THIS PROJECT ALREADY WROTE. set_lineup,
-- in migration 006, does the same shaped update and asks first:
--
--     select count(*) into v_count
--       from players where club_id = p_club_id and id = any(p_xi);
--     if v_count <> 11 then
--       raise exception 'BAD_LINEUP: a Starting XI player is not in this club';
--     end if;
--
-- restore_lineups now asks it too, for the bench as well as the eleven, and
-- for each side separately: a snapshot that no longer describes the squad is
-- SKIPPED, leaving that squad exactly as it is. Nothing is half-applied,
-- because the decision is made before the single update statement runs.
--
-- WHAT THIS DELIBERATELY DOES NOT DO. It does not try to work out what the
-- eleven should have been, and it does not repair a club that has already
-- been emptied. A manager's selection is his; restoring a side he never
-- picked would be the same overreach in the other direction. A club with no
-- eleven is fixed by its manager picking one, and the overdue fixture then
-- plays on the next scheduler tick.
--
-- Run in the Supabase SQL Editor. `create or replace` keeps the existing
-- permissions, and the grants below are repeated only so this file stands
-- alone as a record.
--
-- Purely additive against 009: no statement is removed, four checks are
-- added, and a side that passes all four is restored exactly as before.

create or replace function public.restore_lineups(p_match uuid)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_m     matches%rowtype;
  v_n     integer := 0;
  v_side  text;
  v_club  uuid;
  v_xi    uuid[];
  v_bn    uuid[];
  v_count integer;
  v_bad   boolean;
begin
  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.lineup_before is null then return 0; end if;

  foreach v_side in array array['home', 'away'] loop
    v_club := case when v_side = 'home' then v_m.home_club_id else v_m.away_club_id end;
    if v_m.lineup_before -> v_side is null then continue; end if;

    -- A snapshot is written by the server, but it is still data read back out
    -- of a jsonb column, and `x::uuid` throws on anything that is not one.
    -- A malformed snapshot must skip this side quietly, not abort full time
    -- for both clubs.
    v_bad := false;
    begin
      select coalesce(array_agg(x::uuid), '{}') into v_xi
        from jsonb_array_elements_text(coalesce(v_m.lineup_before -> v_side -> 'xi', '[]'::jsonb)) as x;
      select coalesce(array_agg(x::uuid), '{}') into v_bn
        from jsonb_array_elements_text(coalesce(v_m.lineup_before -> v_side -> 'bench', '[]'::jsonb)) as x;
    exception when others then
      v_bad := true;
    end;
    if v_bad then continue; end if;

    -- 1. eleven ids, and eleven DIFFERENT ids. Ten men with one named twice
    --    would have passed the old length check and left the club a man short.
    if coalesce(array_length(v_xi, 1), 0) <> 11
       or (select count(distinct x) from unnest(v_xi) as x) <> 11 then
      continue;
    end if;

    -- 2. all eleven are still at this club. THIS IS THE ONE THAT WAS MISSING.
    --    It covers both ways a snapshot goes stale: a player deleted outright
    --    (replace_squad) and a player who has since been sold to someone else.
    select count(*) into v_count from players where club_id = v_club and id = any(v_xi);
    if v_count <> 11 then continue; end if;

    -- 3. the bench holds no repeats and nobody who is also in the eleven
    if (select count(distinct x) from unnest(v_bn) as x) <> coalesce(array_length(v_bn, 1), 0)
       or exists (select 1 from unnest(v_bn) as b where b = any(v_xi)) then
      continue;
    end if;

    -- 4. and every substitute is still at this club too. A bench that has
    --    gone stale on its own would otherwise be silently demoted to
    --    reserves while the eleven came back.
    select count(*) into v_count from players where club_id = v_club and id = any(v_bn);
    if v_count <> coalesce(array_length(v_bn, 1), 0) then continue; end if;

    -- Everything is true at once before a single row is written, so a side is
    -- either restored whole or left exactly as it stands.
    update players
       set squad_role = case
                          when id = any(v_xi) then 'Starting XI'
                          when id = any(v_bn) then 'Bench'
                          else 'Reserve'
                        end
     where club_id = v_club;
    v_n := v_n + 1;
  end loop;

  -- Match state is cleared whatever happened to the squads: the pause and the
  -- ready flags belong to the match that has just ended, not to a lineup.
  update matches
     set paused_until = null, pause_minute = null, ready = '{}'::jsonb
   where id = p_match;

  return v_n;
end;
$$;

revoke all on function public.restore_lineups(uuid) from public, anon, authenticated;
grant execute on function public.restore_lineups(uuid) to service_role;
