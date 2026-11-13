-- wsqkmdopnqsipteswngx as it was at 2026-11-13T14:40:22.579952+00:00
--
-- CAPTURED, NOT RECONSTRUCTED. Every definition below was read out of
-- pg_proc on that project, with the grants that were on it. Running
-- this file puts those functions back exactly as they were found.
--
-- It does NOT undo columns, tables or data: see the rollback section
-- of each migration for those.

-- ----------------------------------------------------------------
-- finish_matches()
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.finish_matches()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_n integer;
begin
  with done as (
    update matches
       set status = 'completed', stats_applied = true
     where status = 'live'
       and stats_applied = false
       and (full_time_at is null or full_time_at <= now())
    returning league_id, home_club_id, away_club_id,
              home_score, away_score, forfeit, awarded_home, awarded_away
  ),
  sides as (
    select league_id, home_club_id as club_id,
           coalesce(awarded_home, home_score) as gf,
           coalesce(awarded_away, away_score) as ga,
           forfeit
      from done
    union all
    select league_id, away_club_id,
           coalesce(awarded_away, away_score),
           coalesce(awarded_home, home_score),
           forfeit
      from done
  ),
  totals as (
    select league_id, club_id,
           (count(*))::int as p,
           (count(*) filter (where forfeit is distinct from 'both' and gf > ga))::int as w,
           (count(*) filter (where forfeit is distinct from 'both' and gf = ga))::int as d,
           (count(*) filter (where forfeit is distinct from 'both' and gf < ga))::int as l,
           (count(*) filter (where forfeit = 'both'))::int as ff,
           (coalesce(sum(gf) filter (where forfeit is distinct from 'both'), 0))::int as gf_total,
           (coalesce(sum(ga) filter (where forfeit is distinct from 'both'), 0))::int as ga_total,
           (count(*) filter (where forfeit is null and gf > ga))::int as cw,
           (count(*) filter (where forfeit is null and gf = ga))::int as cd
      from sides
     group by league_id, club_id
  ),
  applied as (
    update league_clubs lc
       set played        = coalesce(lc.played, 0) + t.p,
           won           = coalesce(lc.won, 0) + t.w,
           drawn         = coalesce(lc.drawn, 0) + t.d,
           lost          = coalesce(lc.lost, 0) + t.l,
           forfeited     = coalesce(lc.forfeited, 0) + t.ff,
           goals_for     = coalesce(lc.goals_for, 0) + t.gf_total,
           goals_against = coalesce(lc.goals_against, 0) + t.ga_total,
           points        = coalesce(lc.points, 0) + 3 * t.w + t.d
      from totals t
     where lc.league_id = t.league_id
       and lc.club_id = t.club_id
    returning 1
  ),
  coins as (
    update managers mg
       set coins = coalesce(mg.coins, 0) + round((3000 * t.cw + 1000 * t.cd) * case lg.tier when 'Silver' then 2.5 when 'Gold' then 5.5 when 'Platinum' then 11.25 when 'Elite' then 22.5 else 1 end)::int
      from totals t
      join clubs c on c.id = t.club_id join leagues lg on lg.id = t.league_id
     where c.claimed_by = mg.id
    returning 1
  )
  select count(*) into v_n from done;

  return v_n;
end;
$function$
;

revoke all on function finish_matches() from public, anon, authenticated;
grant execute on function finish_matches() to service_role;

-- ----------------------------------------------------------------
-- set_lineup(uuid,uuid[],uuid[])
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.set_lineup(p_club_id uuid, p_xi uuid[], p_bench uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_count integer;
  v_n     integer;
  v_sus   text;
begin
  -- exactly 11, no repeats
  if coalesce(array_length(p_xi, 1), 0) <> 11
     or (select count(distinct x) from unnest(p_xi) as x) <> 11 then
    raise exception 'BAD_LINEUP: the Starting XI must be 11 different players';
  end if;

  -- all 11 must belong to this club
  select count(*) into v_count from players where club_id = p_club_id and id = any(p_xi);
  if v_count <> 11 then
    raise exception 'BAD_LINEUP: a Starting XI player is not in this club';
  end if;

  -- exactly one goalkeeper
  select count(*) into v_count from players
   where club_id = p_club_id and id = any(p_xi) and position = 'GK';
  if v_count <> 1 then
    raise exception 'BAD_LINEUP: the Starting XI needs exactly one goalkeeper';
  end if;

  -- bench: at most 7, all in this club, none also in the XI
  if coalesce(array_length(p_bench, 1), 0) > 7
     or exists (select 1 from unnest(p_bench) as b where b = any(p_xi)) then
    raise exception 'BAD_LINEUP: bad bench';
  end if;

  select count(*) into v_count from players where club_id = p_club_id and id = any(p_bench);
  if v_count <> coalesce(array_length(p_bench, 1), 0) then
    raise exception 'BAD_LINEUP: a bench player is not in this club';
  end if;

  /**
   * A SUSPENDED MAN MAY NOW BE PICKED, because he may play a FRIENDLY.
   *
   * 091 refused any eleven or bench containing him. That was my reading of
   * a policy that only ever said friendlies neither generate nor serve a
   * ban, and Ola has now decided the other way: a league suspension keeps
   * him out of LEAGUE matches, not out of football.
   *
   * This function cannot tell the difference, because it is squad-wide:
   * one squad_role per player, no fixture to ask about. So the refusal
   * cannot live here at all. What enforces the ban is the fixture itself:
   *
   *   cover_suspensions   takes him out before a LEAGUE kickoff, and
   *                       playMatch's backstop skips a friendly
   *   make_sub etc.       refuse to bring him on in a LEAGUE match only
   *   apply_match_discipline  serves and imposes nothing for a friendly
   *
   * So his saved side stands, and the game corrects it for him on league
   * day -- announced by the usual notice. The squad screen says
   * "Suspended -- league matches only" so the correction is not a
   * surprise.
   *
   * v_sus is kept in the declarations: it costs nothing and the next
   * person to read this will want to know the variable was not the thing
   * that was removed.
   */

  -- one statement: every player's role changes together or not at all
  update players
     set squad_role = case
                        when id = any(p_xi)    then 'Starting XI'
                        when id = any(p_bench) then 'Bench'
                        else 'Reserve'
                      end
   where club_id = p_club_id;
  get diagnostics v_n = row_count;

  return v_n;
end;
$function$
;

revoke all on function set_lineup(uuid,uuid[],uuid[]) from public, anon, authenticated;
grant execute on function set_lineup(uuid,uuid[],uuid[]) to service_role;
