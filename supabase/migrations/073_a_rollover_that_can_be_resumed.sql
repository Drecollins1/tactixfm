-- 073_a_rollover_that_can_be_resumed.sql
--
-- THE ROLLOVER STOPS DEPENDING ON FINISHING INSIDE EIGHT SECONDS.
--
-- Season 9's rollover failed. Season 10's failed six times and recovered by
-- accident, because an EXPLAIN ANALYZE happened to warm the cache. The
-- reason is not a bug in apply_rollover: it is correct, atomic, and refuses
-- to run twice. It is that one of its steps -- deleting the old season's
-- matches -- takes 12,436 ms on production against a statement timeout of
-- 8 seconds, and that step grows with every league added.
--
-- 072 made that step cheap by moving the replay off the row. This makes it
-- INTERRUPTIBLE, which is the half that still holds at a hundred leagues.
--
-- WHY NOT "EVERY STEP ITS OWN TRANSACTION", which is what ROLLOVER-DESIGN.md
-- proposed. Because apply_rollover's steps are not independent. Between
-- `delete from league_clubs` and `insert into league_clubs` there is no
-- league table; between `delete from matches` and `insert ... fixtures`
-- there are no fixtures. The cron tick is five minutes, so a rollover split
-- that way shows every manager a league with no table and no fixtures for
-- up to five minutes, and leaves it that way for good if the next step
-- never succeeds. Nine of the eleven steps are milliseconds; splitting them
-- buys nothing and costs the one guarantee worth having.
--
-- So the split is in a different place:
--
--   1. FREEZE the plan, once, atomically.
--   2. DRAIN the old matches in batches, across as many ticks as it takes.
--   3. APPLY the rest in one transaction, exactly as today.
--
-- WHY FREEZING COMES FIRST, and this is the part that is easy to get wrong.
-- buildRolloverPlan decides promotion eligibility by comparing each club's
-- squad_selected_at against the season's FIRST KICKOFF, which it reads from
-- the matches it is about to delete (lib/rollover.ts, and the evidence is
-- kept in rollover_log because season 5 ruled a club ineligible and nobody
-- could say why). Delete those rows first and firstKickoff silently falls
-- back to season.start_date -- a different instant, so a different answer,
-- so a different club promoted. Freezing the plan before anything is
-- deleted makes the draining incapable of changing the outcome.
--
-- WHAT A HALF-DRAINED SEASON LOOKS LIKE. A finished season with some of its
-- old fixtures gone. Results are already in match_archive, standings are
-- untouched in league_clubs, replays are in match_replay, and the next tick
-- carries on. Oldest rounds go first, so what disappears early is what
-- nobody is looking at. That is a far smaller cost than a league with no
-- table, and unlike today's failure it makes progress.

create table if not exists public.rollover_plan (
  season_id uuid primary key,
  plan      jsonb not null,
  summary   jsonb,
  built_at  timestamptz not null default now()
);

alter table public.rollover_plan enable row level security;

revoke all on table public.rollover_plan from public, anon, authenticated;
grant select, insert, update, delete on table public.rollover_plan to service_role;

comment on table public.rollover_plan is
  'The frozen plan for a rollover in progress. A row here means "a rollover '
  'has started for this season and this is what it decided" -- promotions, '
  'eligibility and fixtures included. Deleted once the rollover completes, '
  'so its presence is itself the in-progress flag. Frozen BEFORE any match '
  'is deleted, because eligibility is derived from the first kickoff of the '
  'matches being deleted.';

-- ---------------------------------------------------------------------------

/**
 * Freeze the plan for this season, or hand back the one already frozen.
 *
 * Exactly-once by primary key: two cron ticks racing here both come away
 * with the SAME plan, and the loser's is discarded rather than stored. That
 * is the same shape as apply_rollover's own ALREADY_ROLLED claim, which has
 * held through nine failed attempts across two seasons.
 *
 * Refuses on a season that is not active or not finished, so a plan can
 * never be frozen for a season that is still being played.
 */
create or replace function public.freeze_rollover_plan(
  p_season  uuid,
  p_plan    jsonb,
  p_summary jsonb default null
)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_existing jsonb;
  v_fresh    boolean := false;
begin
  if not exists (select 1 from seasons where id = p_season and is_active) then
    return jsonb_build_object('ok', false, 'reason', 'NOT_ACTIVE');
  end if;

  if exists (
    select 1 from matches
     where season_id = p_season
       and (status is distinct from 'completed')
  ) then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FINISHED');
  end if;

  /**
   * A plan for any OTHER season is stale by definition: only one season is
   * ever active, and a plan's season stops being active only when
   * apply_rollover's claim commits -- which is to say when that rollover
   * finished. The usual cause is a rollover that completed and whose
   * clear_rollover_plan call failed afterwards. Swept up here so "a plan
   * exists" keeps meaning "a rollover is in progress" without anybody
   * having to notice.
   */
  delete from rollover_plan where season_id <> p_season;

  insert into rollover_plan (season_id, plan, summary)
  values (p_season, p_plan, p_summary)
  on conflict (season_id) do nothing;
  v_fresh := found;

  select plan into v_existing from rollover_plan where season_id = p_season;

  return jsonb_build_object('ok', true, 'fresh', v_fresh, 'plan', v_existing);
end
$function$;

/** The frozen plan, if a rollover is in progress for this season. */
create or replace function public.frozen_rollover_plan(p_season uuid)
returns jsonb
language sql
stable
set search_path to 'public'
as $function$
  select plan from rollover_plan where season_id = p_season;
$function$;

/**
 * Delete up to p_batch of the old season's matches, oldest round first.
 *
 * ONE BATCH, ONE STATEMENT, ONE TRANSACTION. The caller loops until
 * `remaining` is zero or its own time budget runs out, and whatever is left
 * is picked up by the next tick. A batch that is cancelled rolls back only
 * that batch; every batch already committed stays committed, which is the
 * whole point.
 *
 * REFUSES WITHOUT A FROZEN PLAN. Draining before the plan is frozen would
 * change which clubs are promoted -- see the header. The guard is here
 * rather than in the route so that no caller, present or future, can get
 * the order wrong.
 *
 * The archive trigger fires per row exactly as it does today, so every
 * result is recorded on the way out. (It does NOT fire on a partition drop,
 * which is why matches is not partitioned.)
 */
create or replace function public.drain_season_matches(
  p_season uuid,
  p_batch  integer default 250
)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_batch     integer := greatest(50, least(coalesce(p_batch, 250), 2000));
  v_deleted   integer := 0;
  v_remaining integer;
  v_unplayed  integer;
begin
  if not exists (select 1 from rollover_plan where season_id = p_season) then
    return jsonb_build_object('ok', false, 'reason', 'NO_FROZEN_PLAN');
  end if;

  select count(*) into v_unplayed
    from matches
   where season_id = p_season
     and (status is distinct from 'completed');

  if v_unplayed > 0 then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FINISHED',
                              'unplayed', v_unplayed);
  end if;

  delete from matches
   where id in (
     select m.id from matches m
      where m.season_id = p_season
      order by m.round nulls first, m.match_date
      limit v_batch
   );
  get diagnostics v_deleted = row_count;

  select count(*) into v_remaining from matches where season_id = p_season;

  return jsonb_build_object('ok', true, 'deleted', v_deleted,
                            'remaining', v_remaining, 'batch', v_batch);
end
$function$;

/**
 * Forget the plan, once the rollover has finished.
 *
 * Called after apply_rollover succeeds, so that "a row in rollover_plan"
 * always means "a rollover is in progress". Also the tidy-up when a plan is
 * found for a season that is no longer active -- which means the rollover
 * completed and only this delete failed.
 */
create or replace function public.clear_rollover_plan(p_season uuid)
returns boolean
language plpgsql
set search_path to 'public'
as $function$
declare
  v_done integer;
begin
  delete from rollover_plan where season_id = p_season;
  get diagnostics v_done = row_count;
  return v_done > 0;
end
$function$;

/**
 * Where a rollover has got to, in one row, for monitoring.
 *
 * On 25 October the only way to learn that six attempts had failed was a
 * column in the alerts table that I had to be told to look at. This answers
 * "is a rollover running, and is it getting anywhere" without reading logs.
 */
create or replace function public.rollover_progress()
returns jsonb
language sql
stable
set search_path to 'public'
as $function$
  select jsonb_build_object(
    'active_season', (select season_number from seasons where is_active),
    -- in progress means a plan for the season that is STILL active; a plan
    -- for any other season is the leftover of one that finished
    'in_progress',   (select count(*) > 0 from rollover_plan p
                       join seasons s on s.id = p.season_id and s.is_active),
    'stale_plans',   (select count(*) from rollover_plan p
                       where not exists (select 1 from seasons s
                                          where s.id = p.season_id and s.is_active)),
    'frozen_at',     (select min(built_at) from rollover_plan),
    'draining',      (select coalesce(jsonb_agg(jsonb_build_object(
                        'season_id', p.season_id,
                        'matches_left', (select count(*) from matches m
                                          where m.season_id = p.season_id))), '[]'::jsonb)
                       from rollover_plan p),
    'last_logged',   (select logged_at from rollover_log order by logged_at desc limit 1),
    'alert',         (select jsonb_build_object('seen', seen, 'times', times,
                                                'last_seen', last_seen, 'last_body', last_body)
                        from alerts where kind = 'rollover')
  );
$function$;

revoke all on function public.freeze_rollover_plan(uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.frozen_rollover_plan(uuid) from public, anon, authenticated;
revoke all on function public.drain_season_matches(uuid, integer) from public, anon, authenticated;
revoke all on function public.clear_rollover_plan(uuid) from public, anon, authenticated;
revoke all on function public.rollover_progress() from public, anon, authenticated;
grant execute on function public.freeze_rollover_plan(uuid, jsonb, jsonb) to service_role;
grant execute on function public.frozen_rollover_plan(uuid) to service_role;
grant execute on function public.drain_season_matches(uuid, integer) to service_role;
grant execute on function public.clear_rollover_plan(uuid) to service_role;
grant execute on function public.rollover_progress() to service_role;
