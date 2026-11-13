-- ============================================================================
--  103  THE YOUTH ACADEMY
-- ============================================================================
--
--  Approved by Ola, 13 November 2026. A free, automatic academy for every
--  human-managed club: three prospects a season, aged 16 to 18, eight places,
--  the manager choosing whom to promote and whom to release.
--
--  THE ONE IDEA THIS RESTS ON. A prospect is a `players` row with
--
--      club_id         null        -- so he is in NO senior squad
--      market_tier     null        -- so he is on NO market
--      academy_club_id <the club>  -- so he belongs to someone
--
--  and that pair of nulls is not a guess: a RETIRED player has lived at
--  `club_id = null, market_tier = null` since 031 and has never appeared in
--  the market pool. What the academy adds is the third column, which is what
--  makes him somebody's.
--
--  CURRENT MEMBERSHIP IS NOT HISTORICAL ORIGIN, and they are separate columns
--  on purpose:
--
--      academy_club_id   where he is NOW. Cleared the moment he is promoted.
--                        Foreign key ON DELETE CASCADE, so a club's prospects
--                        go when the club does -- and a graduate, whose
--                        academy_club_id is already null, does not.
--      from_academy      where he CAME FROM. Set true on promotion and never
--                        cleared. This is what the resale rule reads.
--
--  Without that split, the cascade that cleans up a deleted club's academy
--  would take its graduates with it, who are ordinary first-team players at a
--  club that still exists. With it, cleanup needs no change to apply_rollover
--  at all: 004 deletes a dropped AI club's players by `club_id`, which never
--  matched a prospect, and the foreign key does the rest.
--
--  WHAT WAS CHECKED BEFORE THIS SHAPE WAS CHOSEN, rather than assumed:
--
--    ai_offers_round   joins `clubs seller on seller.id = p.club_id and
--                      seller.claimed_by is not null`. An inner join on a null
--                      club_id yields nothing, so the AI cannot bid for a
--                      prospect. It also filters `no_fee = false`, so it
--                      cannot bid for a graduate while his value is held at
--                      zero. Read from the 11 November 2026 production
--                      capture (FUNCTION-AUDIT-2026-11-11), which is dated
--                      and is the only copy: the function is in no migration.
--
--    make_offer        raises NOT_AT_A_CLUB when club_id is null and
--                      FREE_AGENT when no_fee is true. Both doors are already
--                      shut, for prospects and graduates alike, swaps too.
--
--    market_pool,      each requires `market_tier = <a tier>` or `is_star`,
--    buy_player,       and a prospect has neither.
--    offer_for_star
--
--    deletion          every `delete from players` in the schema keys on
--                      `club_id` (003, 004, 084). None can reach a prospect,
--                      which is exactly why the cascade above is needed.
--
--    sell_player,      both key on `club_id`, so a prospect is not sellable
--    squad_values      and is not valued. He is not in the squad.
--
--    replace_squad     THE ONBOARDING PATH, and the one that had to be read
--                      rather than assumed. A new manager does not inherit a
--                      squad: 084's replace_squad runs `delete from players
--                      where club_id = p_club_id` and inserts the eighteen he
--                      picked. A prospect's club_id is null, so that delete
--                      cannot see him and the academy survives the whole of
--                      onboarding. Approved behaviour, asserted on the bench
--                      (sim/academy.ts case 15), and stated here because it
--                      rests on the same null everything else rests on: if
--                      anybody ever gives prospects a club_id, this is one of
--                      the things that breaks.
--
--  WHAT WAS CHECKED AND IS NOT TRUE. `players` IS READABLE BY ANYONE: with
--  the publishable key -- the one in every browser -- a select returned all
--  3,880 rows of production on 13 November 2026 (`managers` returned none).
--  A prospect is therefore not SECRET, and this migration does not pretend to
--  make him so. What it does guarantee is that nobody can ACT on another
--  club's academy: promote_prospect and release_prospect take the manager,
--  find his club by `claimed_by`, and refuse anything whose academy_club_id
--  is not it. The visibility of the players table is a separate, older
--  question and is not touched here.
--
--  NO NEW TRAINING MECHANIC. A prospect ages and grows on the existing rule
--  in lib/ageing.ts and may hold one of the club's existing training-focus
--  slots -- set_training_focus below simply stops insisting the man is in the
--  senior squad. The facility's level is not read anywhere in this file.
-- ============================================================================

-- ------------------------------------------------------------------ columns

alter table players
  add column if not exists academy_club_id uuid references clubs(id) on delete cascade;

alter table players
  add column if not exists from_academy boolean not null default false;

alter table players
  add column if not exists academy_promoted_season_id uuid;

-- Appearances that survive the seasonal reset. apply_ageing sets `apps = 0`
-- every rollover, so `apps` alone can never answer "has he ever played?",
-- which is half of the resale rule.
alter table players
  add column if not exists senior_apps_total integer not null default 0;

create index if not exists players_academy_club_id_idx
  on players (academy_club_id) where academy_club_id is not null;

comment on column players.academy_club_id is
  'Current academy membership. Non-null means he is a prospect, in no senior squad. Cleared on promotion.';
comment on column players.from_academy is
  'Historical origin: he came through an academy. Never cleared. Read by the resale rule.';
comment on column players.senior_apps_total is
  'Senior appearances that survive the rollover reset of players.apps.';

-- -------------------------------------------------- the shared focus slots

/**
 * ONE CHANGE: a prospect may hold a slot too.
 *
 * The slots are the CLUB'S, not the senior squad's, and there are still
 * exactly `training_facilities_level` of them. A manager who focuses a
 * sixteen-year-old is choosing not to focus a senior, which is the whole
 * trade and is left as it is. Everything else here -- the club lock,
 * FOCUS_FULL, the count that follows -- is 033's.
 */
create or replace function public.set_training_focus(p_manager uuid, p_player uuid, p_on boolean)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club  clubs%rowtype;
  v_used  integer;
  v_level integer;
begin
  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  perform 1 from players
   where id = p_player
     and (club_id = v_club.id or academy_club_id = v_club.id);
  if not found then raise exception 'NOT_YOURS'; end if;

  v_level := coalesce(v_club.training_facilities_level, 1);
  if p_on then
    select count(*) into v_used from players
     where (club_id = v_club.id or academy_club_id = v_club.id)
       and training_focus and id <> p_player;
    if v_used >= v_level then raise exception 'FOCUS_FULL'; end if;
  end if;

  update players set training_focus = p_on where id = p_player;

  select count(*) into v_used from players
   where (club_id = v_club.id or academy_club_id = v_club.id) and training_focus;
  return jsonb_build_object('ok', true, 'focus', p_on, 'used', v_used, 'slots', v_level);
end;
$function$;

revoke all on function public.set_training_focus(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_training_focus(uuid, uuid, boolean) to service_role;

-- --------------------------------------------------------------- promotion

/**
 * INTO THE SENIOR SQUAD, AS A RESERVE.
 *
 * LOCKS, IN THIS ORDER, THROUGHOUT THIS FILE: the club first, then the
 * player. The club row is what makes the 28-man cap safe -- two taps arriving
 * together are serialised by it, so the second counts a squad that already
 * contains the first man and is refused. Counting without that lock would let
 * both through.
 *
 * HE ARRIVES WORTH NOTHING. `no_fee = true` means he sells for zero, cannot
 * be swapped and cannot be bid for (make_offer and complete_offer both raise
 * FREE_AGENT), so no club can mint coins by promoting boys and selling them.
 * apply_ageing lifts that -- see the resale rule below -- after one FULL
 * season following promotion and at least one senior appearance.
 *
 * NOTHING HERE REPLACES A RETIREMENT. Promotion is a manager's act and only
 * ever a manager's act; the retirement-replacement rule in lib/ageing.ts is
 * untouched by this file.
 */
create or replace function public.promote_prospect(p_manager uuid, p_player uuid)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club   clubs%rowtype;
  v_p      players%rowtype;
  v_n      integer;
  v_season uuid;
begin
  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  select * into v_p from players where id = p_player for update;
  if not found then raise exception 'NOT_YOURS'; end if;
  if v_p.academy_club_id is distinct from v_club.id then raise exception 'NOT_YOURS'; end if;

  select count(*) into v_n from players where club_id = v_club.id;
  if v_n >= 28 then raise exception 'SQUAD_FULL'; end if;

  select id into v_season from seasons where is_active order by start_date desc limit 1;

  update players
     set club_id                    = v_club.id,
         academy_club_id            = null,
         from_academy               = true,
         academy_promoted_season_id = v_season,
         squad_role                 = 'Reserve',
         no_fee                     = true,
         freshness                  = 100,
         injured_for                = 0,
         apps                       = 0
   where id = p_player;

  return jsonb_build_object('ok', true, 'squad', v_n + 1, 'season', v_season);
end;
$function$;

revoke all on function public.promote_prospect(uuid, uuid) from public, anon, authenticated;
grant execute on function public.promote_prospect(uuid, uuid) to service_role;

-- ----------------------------------------------------------------- release

/**
 * THE ONLY WAY A PROSPECT LEAVES EARLY, and it is the manager's hand.
 *
 * Nothing in this file ever removes a prospect to make room for an intake: an
 * intake that does not fit simply does not arrive. The row is deleted rather
 * than parked, because a boy who is at no club and in no academy is a row
 * nothing in the game can see and nothing will ever clean up.
 */
create or replace function public.release_prospect(p_manager uuid, p_player uuid)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club clubs%rowtype;
  v_n    integer;
begin
  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  delete from players where id = p_player and academy_club_id = v_club.id;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'NOT_YOURS'; end if;

  return jsonb_build_object('ok', true, 'released', p_player);
end;
$function$;

revoke all on function public.release_prospect(uuid, uuid) from public, anon, authenticated;
grant execute on function public.release_prospect(uuid, uuid) to service_role;

-- ------------------------------------------------------- the rollover work

/**
 * apply_ageing IS PATCHED, NOT REWRITTEN, and that is deliberate.
 *
 * The installed function is not this repository's 031: 034 rewrote it in
 * place by text substitution so it zeroes goals, assists and clean sheets as
 * well, exactly as 033 did to sell_player. A fresh `create or replace` here
 * would silently discard whatever else production holds -- the trap 086 fell
 * into with the coin rates. So this reads the INSTALLED definition, asserts
 * its anchors appear exactly once, inserts into it, and puts it back. A
 * missing or doubled anchor fails the migration loudly and changes nothing.
 *
 * THREE INSERTIONS.
 *
 *  1. ON THE `apps = 0` LINE: carry this season's appearances into
 *     senior_apps_total before they are lost, and lift the resale hold on a
 *     graduate who has earned it.
 *
 *     THE RESALE RULE, as approved. A graduate stops being worth zero when
 *     BOTH hold:
 *       - a FULL season has passed since promotion. He was promoted during
 *         the PROMOTION SEASON, so the rollover that closes that season is
 *         not it: `academy_promoted_season_id is distinct from v_season` is
 *         false there. The rollover that closes the FOLLOWING season is the
 *         first that qualifies -- the second rollover after promotion. So
 *         promoting a boy ten minutes before a rollover buys nothing, which
 *         is the point of it.
 *       - he has played at least one senior match SINCE PROMOTION, and it
 *         may have been in the promotion season itself -- the two conditions
 *         are independent, which is the approved reading. Read as
 *         senior_apps_total + this season's apps, because the right-hand side
 *         of an UPDATE sees the OLD values and apps is being zeroed on the
 *         same line.
 *     Ordinary free signings and free veterans carry `from_academy = false`
 *     and are never touched by this.
 *
 *  2. AFTER THE YOUTH INSERT: the age-outs, this season's intake, and the
 *     notices. All three ride INSIDE apply_ageing because of its first
 *     statement -- `update seasons set aged_at = now() where aged_at is null;
 *     if not found then raise ALREADY_AGED` -- which is the thing that makes
 *     a retried rollover unable to hand out a second intake.
 *
 *     The delete insists on `academy_club_id is not null`, so a malformed
 *     plan cannot reach into a senior squad through this door.
 */
do $outer$
declare
  v            text;
  n            integer;
  anchor_apps  text := 'apps = 0,';
  anchor_youth text := 'get diagnostics v_youth = row_count;';
  add_apps     text;
  add_tail     text;
begin
  select pg_get_functiondef('public.apply_ageing(jsonb)'::regprocedure) into v;

  if position('senior_apps_total' in v) > 0 then
    raise notice '103: apply_ageing already carries the academy work';
    return;
  end if;

  n := (length(v) - length(replace(v, anchor_apps, ''))) / length(anchor_apps);
  if n <> 1 then
    raise exception '103: expected "%" once in apply_ageing, found %', anchor_apps, n;
  end if;

  n := (length(v) - length(replace(v, anchor_youth, ''))) / length(anchor_youth);
  if n <> 1 then
    raise exception '103: expected "%" once in apply_ageing, found %', anchor_youth, n;
  end if;

  add_apps := anchor_apps || $patch$
         senior_apps_total = coalesce(p.senior_apps_total, 0)
           + case when p.club_id is not null then coalesce(p.apps, 0) else 0 end,
         no_fee = case
           when coalesce(p.from_academy, false)
            and coalesce(p.no_fee, false)
            and p.club_id is not null
            and p.academy_promoted_season_id is distinct from v_season
            and (coalesce(p.senior_apps_total, 0) + coalesce(p.apps, 0)) > 0
           then false
           else p.no_fee
         end,$patch$;

  add_tail := anchor_youth || $patch$

  -- 103 THE ACADEMY ------------------------------------------------------
  -- Out first: a boy who has aged past the academy leaves, which frees his
  -- place for the intake arriving in the same breath.
  delete from players p
   using jsonb_array_elements_text(coalesce(p_plan->'academy_out', '[]'::jsonb)) as x
   where p.id = x::uuid
     and p.academy_club_id is not null;

  insert into players (id, academy_club_id, name, age, position, overall_rating,
                       potential_rating, profile, is_youth_player, squad_role,
                       freshness, injured_for, apps, push, retiring,
                       pace, shooting, passing, defending, dribbling, physical,
                       finishing, crossing, tackling, composure, decisions,
                       leadership, work_rate, positioning, agility, stamina,
                       strength, jumping, handling, reflexes, kicking)
  select a.id, a.academy_club_id, a.name, a.age, a.position, a.overall_rating,
         a.potential_rating, a.profile, a.is_youth_player, a.squad_role,
         a.freshness, a.injured_for, a.apps, a.push, a.retiring,
         a.pace, a.shooting, a.passing, a.defending, a.dribbling, a.physical,
         a.finishing, a.crossing, a.tackling, a.composure, a.decisions,
         a.leadership, a.work_rate, a.positioning, a.agility, a.stamina,
         a.strength, a.jumping, a.handling, a.reflexes, a.kicking
    from jsonb_to_recordset(coalesce(p_plan->'academy', '[]'::jsonb)) as a(
         id uuid, academy_club_id uuid, name text, age integer, position text,
         overall_rating integer, potential_rating integer, profile text,
         is_youth_player boolean, squad_role text, freshness integer,
         injured_for integer, apps integer, push integer, retiring boolean,
         pace integer, shooting integer, passing integer, defending integer,
         dribbling integer, physical integer, finishing integer, crossing integer,
         tackling integer, composure integer, decisions integer, leadership integer,
         work_rate integer, positioning integer, agility integer, stamina integer,
         strength integer, jumping integer, handling integer, reflexes integer,
         kicking integer);

  insert into notifications (club_id, kind, title, body, href, subject_id)
  select t.club_id, t.kind, t.title, t.body, t.href, t.subject_id
    from jsonb_to_recordset(coalesce(p_plan->'notices', '[]'::jsonb)) as t(
         club_id uuid, kind text, title text, body text, href text, subject_id uuid);
  -- end 103 --------------------------------------------------------------$patch$;

  v := replace(v, anchor_apps, add_apps);
  v := replace(v, anchor_youth, add_tail);
  execute v;
end
$outer$;
