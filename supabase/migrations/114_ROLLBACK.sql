-- 114_ROLLBACK.sql
--
-- Puts apply_rollover and the frozen-plan trigger back exactly as 114 found
-- them, and leaves the column in place. Safe to run whether or not 114 ran.
--
-- THERE ARE TWO ROLLBACKS, AND THIS IS THE FIRST ONE TO REACH FOR.
--
--   THIS FILE          a reverse splice. It removes exactly the text 114
--                      added and carries everything else through untouched.
--                      It needs no capture and no export.
--   114_ROLLBACK_PRODUCTION.sql
--                      generated from the capture Ola exports, by
--                      `npx tsx sim/114-from-capture.ts rollback <csv>`. It
--                      restores the captured bodies VERBATIM, with their
--                      owner and grants re-asserted. Use it when the
--                      installed body is no longer the one 114 spliced --
--                      when the reverse splice below cannot find its anchor
--                      exactly once -- or when a verbatim restoration is
--                      wanted for its own sake.
--
-- A REVERSE SPLICE, NOT A PASTE, and that is the point of doing it this way.
-- 114 edited two installed bodies in place; it did not replace them. So the
-- way back is the same edit run backwards: find the text 114 wrote, put back
-- the text it replaced. Whatever else those two hundred lines contain -- the
-- two hand-applied step-8 differences from 004 included -- is carried through
-- untouched, which a paste from this repository could not promise.
--
-- `create or replace` keeps the function's grants. Nothing is dropped, so no
-- ACL is lost in either direction.
--
-- THE COLUMN STAYS, and that is deliberate. Dropping
-- season_results.played_under_manager would discard measurements that cannot
-- be taken again -- the fixtures they were counted from are deleted at every
-- rollover. An un-spliced apply_rollover simply never writes it and the
-- pre-114 application never reads it, so a column left behind is inert. The
-- drop is written out at the foot of this file, commented, for the one case
-- where the column itself is the thing being withdrawn.
--
-- AFTER ROLLING BACK, DEPLOY THE PRE-114 APPLICATION. ageIfDue selects
-- played_under_manager by name, and buildRolloverPlan puts it in the plan. If
-- the column is dropped while that code is live, every rollover fails. Order:
-- deploy the old application first, then run this file, then drop the column
-- if it is being dropped at all.

create or replace function public.one_def(p_name text)
returns text language plpgsql as $function$
declare v text; n integer;
begin
  select count(*) into n from pg_proc p
    join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.proname = p_name;
  if n <> 1 then
    raise exception '114_ROLLBACK: expected exactly one public.%, found %', p_name, n;
  end if;
  select pg_get_functiondef(p.oid) into v from pg_proc p
    join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.proname = p_name;
  return v;
end;
$function$;

/**
 * The same normalising rule as splice_once, for the same hard-won reason: a
 * body installed through the SQL editor carries CRLF, and so does an anchor
 * submitted through it. Strip both or match nothing.
 *
 * It does NOT refuse when the marker is absent -- that is the difference from
 * splice_once. A rollback run twice, or run on a database 114 never reached,
 * should report "nothing to undo" and change nothing.
 */
create or replace function public.unsplice(
  p_name text, p_find text, p_replace text, p_marker text
)
returns text language plpgsql as $function$
declare v text; n integer;
begin
  v := replace(public.one_def(p_name), chr(13), '');
  p_find    := replace(p_find,    chr(13), '');
  p_replace := replace(p_replace, chr(13), '');
  if position('/* ' || p_marker || ' */' in v) = 0 then
    return p_name || ': nothing to undo';
  end if;
  n := (length(v) - length(replace(v, p_find, ''))) / length(p_find);
  if n <> 1 then
    raise exception '114_ROLLBACK: expected "%" exactly once in %, found %',
      p_find, p_name, n;
  end if;
  execute replace(v, p_find, p_replace);
  return p_name || ': undone';
end;
$function$;

do $do$
declare r text;
begin
  r := public.unsplice('apply_rollover',
$was$  /* 114-1 */
  insert into season_results (season_id, season_number, club_id, manager_id,
    club_name, league_name, tier, position, played, won, drawn, lost,
    goals_for, goals_against, points, outcome, eligible, played_under_manager)
  select v_old, v_old_number, r.club_id, r.manager_id, r.club_name, r.league_name,
         r.tier, r.position, r.played, r.won, r.drawn, r.lost,
         r.goals_for, r.goals_against, r.points, r.outcome, r.eligible,
         r.played_under_manager
    from jsonb_to_recordset(coalesce(p_plan->'results', '[]'::jsonb)) as r(
      club_id uuid, manager_id uuid, club_name text, league_name text, tier text,
      position integer, played integer, won integer, drawn integer, lost integer,
      goals_for integer, goals_against integer, points integer,
      outcome text, eligible boolean, played_under_manager integer);$was$,
$back$  insert into season_results (season_id, season_number, club_id, manager_id,
    club_name, league_name, tier, position, played, won, drawn, lost,
    goals_for, goals_against, points, outcome, eligible)
  select v_old, v_old_number, r.club_id, r.manager_id, r.club_name, r.league_name,
         r.tier, r.position, r.played, r.won, r.drawn, r.lost,
         r.goals_for, r.goals_against, r.points, r.outcome, r.eligible
    from jsonb_to_recordset(coalesce(p_plan->'results', '[]'::jsonb)) as r(
      club_id uuid, manager_id uuid, club_name text, league_name text, tier text,
      position integer, played integer, won integer, drawn integer, lost integer,
      goals_for integer, goals_against integer, points integer,
      outcome text, eligible boolean);$back$,
    '114-1');
  raise notice '%', r;

  r := public.unsplice('season_results_match_frozen_plan',
$was$        /* 114-2 */
        as r(club_id uuid, position integer, outcome text, eligible boolean,
             played_under_manager integer)
     where r.club_id  = new.club_id
       and r.position = new.position
       and r.outcome  = new.outcome
       and r.eligible = new.eligible
       and r.played_under_manager is not distinct from new.played_under_manager$was$,
$back$        as r(club_id uuid, position integer, outcome text, eligible boolean)
     where r.club_id  = new.club_id
       and r.position = new.position
       and r.outcome  = new.outcome
       and r.eligible = new.eligible$back$,
    '114-2');
  raise notice '%', r;
end $do$;

drop function if exists public.unsplice(text, text, text, text);
drop function if exists public.one_def(text);

do $do$
begin
  raise notice '114_ROLLBACK: both bodies restored. The column is left in place.';
  raise notice '114_ROLLBACK: deploy the pre-114 application before dropping it.';
end $do$;

-- ONLY IF THE COLUMN ITSELF IS BEING WITHDRAWN, and only with the pre-114
-- application already live. This discards measurements that cannot be retaken.
--
-- alter table public.season_results drop column played_under_manager;
