-- 084_a_squad_is_not_replaced_mid_match.sql
--
-- Tactix FM: a club being played cannot have its players deleted underneath
-- the match.
--
-- WHY (6 November 2026, chat 59). FMT's manager claimed the club fifteen
-- seconds after one of its fixtures kicked off, and replace_squad() deleted
-- the twenty-five men who were on the pitch. Two separate faults followed --
-- restore_lineups wiped the squad (082) and the scorer's goal landed on a
-- namesake (083) -- but both were downstream of the same thing: the squad
-- was swapped while the match was being played.
--
-- The live engine re-reads the Starting XI from `players` on every tick, so
-- deleting the side mid-match does not merely lose a row. It changes who is
-- playing, in the middle of the game, for both clubs.
--
-- The check belongs HERE rather than in the route that calls it. A match
-- starts on a scheduler tick, so a test in TypeScript could pass and the
-- match begin a millisecond before the delete lands.
--
-- BUT ONE TRANSACTION IS NOT ENOUGH ON ITS OWN (Ola, 7 November 2026, and he
-- was right to press on this). At READ COMMITTED a plain
-- `select count(*) from matches` takes no lock. A kickoff claim already in
-- flight -- playMatch runs
--     update matches set status = 'in_progress' where id = ? and status = 'scheduled'
-- -- is invisible to that count until it commits, so the count could read
-- 'scheduled', pass, and the delete land on a club whose match had started in
-- between. Being in one transaction does not help: the two statements touch
-- different tables and never conflict, so neither waits for the other.
--
-- SO THE TWO PATHS ARE MADE TO CONTEND ON THE SAME ROW. Before the test,
-- every fixture of this club that has not been played yet is locked FOR
-- UPDATE -- the very rows playMatch's claim updates. From then on only two
-- orders are possible:
--
--   we lock first    the kickoff claim blocks until we commit, then starts
--                    the match with the squad we have just given: a legal
--                    twenty-five with a legal eleven, so the match is sound.
--   it claims first  our lock waits for its commit, the count then reads
--                    'in_progress', and we raise MATCH_IN_PLAY.
--
-- There is no third order, and no window between the test and the delete.
--
-- Locked one row at a time in ascending id order, which is what makes this
-- deadlock-free rather than merely usually fine: two managers claiming the
-- two clubs of one fixture at the same instant take the same rows in the same
-- order, and playMatch only ever holds a single match row, so it cannot close
-- a cycle.
--
-- WHAT THE CALLER IS EXPECTED TO DO. Nothing clever: catch MATCH_IN_PLAY,
-- leave the manager with the squad the club already has -- which is a legal
-- side, because it is the one playing -- and let the scheduler allocate the
-- new one when the match ends, a few minutes later. squad_selected_at stays
-- null until that happens, so no squad is ever half-given.
--
-- Purely additive against 003: the lock and one check before anything is
-- written, and everything else byte for byte as it was.

create or replace function public.replace_squad(p_club_id uuid, p_players jsonb)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_claimed  integer;
  v_inserted integer;
  v_live     integer;
  v_match    uuid;
begin
  -- Refuse anything but a full 25-man squad, before touching a single row.
  if jsonb_typeof(p_players) is distinct from 'array'
     or jsonb_array_length(p_players) <> 25 then
    raise exception 'BAD_SQUAD: expected 25 players';
  end if;

  -- Take the lock described above, in ascending id order.
  for v_match in
    select id
      from matches
     where (home_club_id = p_club_id or away_club_id = p_club_id)
       and status in ('scheduled', 'live', 'in_progress')
     order by id
  loop
    perform 1 from matches where id = v_match for update;
  end loop;

  -- NOT WHILE THEY ARE PLAYING (chat 59). 'live' is the status the engine
  -- uses; 'in_progress' is the older one the first-pass simulator sets, and
  -- both mean men on a pitch. Read AFTER the lock, so a claim that was in
  -- flight has committed by now and this statement's snapshot sees it.
  select count(*) into v_live
    from matches
   where status in ('live', 'in_progress')
     and (home_club_id = p_club_id or away_club_id = p_club_id);
  if v_live > 0 then
    raise exception 'MATCH_IN_PLAY';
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
