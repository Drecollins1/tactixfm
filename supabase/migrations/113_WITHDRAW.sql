-- 113_WITHDRAW.sql
--
-- TAKE WAGES BACK OUT, AND KEEP EVERY RECORD OF WHAT THEY DID.
--
-- GENERATED, NOT TYPED. The twelve function bodies below are production
-- text, character for character, and section 3 re-hashes every one of them
-- against the fingerprints the captures recorded. Ten came from
-- 113_CAPTURE_PRODUCTION.sql on 23 November; upgrade_stadium and
-- upgrade_training came from 113_CAPTURE_CAPITAL.sql on 24 November, once
-- the approved capital rule had to be enforced inside them. Regenerate with
-- scratchpad makewithdraw.js if either capture is retaken; do not edit the
-- bodies here by hand.
--
-- AN EARLIER VERSION TOOK THOSE TWO OUT BY INVERSE SPLICE -- removing exactly
-- the line 113 added and leaving the rest alone -- because there was no
-- capture to restore them from. That was the safest edit available without
-- knowing what was there, and it is no longer needed: production's copies
-- are recorded, and the bench's copies proved to be those same bodies plus
-- 113's one line and nothing else. One mechanism for all twelve is better
-- than two.
--
-- WHO RUNS IT: Ola, in the Supabase SQL editor, on the project being
-- withdrawn from. IT WRITES. One transaction -- it either withdraws
-- completely or changes nothing.
--
-- ===========================================================================
-- THIS IS THE ORDINARY ROLLBACK, AND IT DELETES NOTHING
-- ===========================================================================
--
-- Dropping the tables would erase arrears, grant history, statements, every
-- settled figure a manager was shown and the record of who was ever in
-- hardship. That is not a rollback, it is a second, larger change made in a
-- hurry, and it would make recovering from a withdrawal impossible. So this
-- file stops wages and keeps the books.
--
-- WHAT IT DOES
--
--   1. restores the twelve production function bodies, so every code path
--      -- settlement, the credits, the acquisition gates, the forfeit, and
--      the two capital purchases -- is byte-for-byte what it was before 113
--      was applied. Nothing in the application can charge, relieve, record
--      or refuse any more, because the code that did it is gone.
--   2. drops the two triggers 113 added, so no new statement is written and
--      no write-off fires. 021's own trigger is untouched and keeps freeing
--      a club when its manager is deleted, exactly as it has since
--      September.
--   3. empties wage_activation, so anything that asks "are wages on" is told
--      no.
--   4. drops every function that could charge, restrict or create state.
--   5. closes every open hardship episode, so no club is left marked
--      protected with nothing left to administer it.
--   6. stamps wage_system.withdrawn_at, so a reader next season knows the
--      rows stop where they stop because wages were withdrawn.
--
-- WHAT HAPPENS TO WHAT IS ALREADY THERE
--
--   STATEMENTS            kept, all of them, settled figures and all. They
--                         are the record of what each manager was shown.
--   ARREARS               kept as rows, and INERT. Nothing collects them,
--                         nothing displays them, nothing restricts a manager
--                         because of them. A club that owed 4,000 still has
--                         the statements that say so and is under no
--                         obligation of any kind.
--   SPENDING RESTRICTIONS GONE, completely and immediately. They lived in
--                         wage_spend_block, which is dropped, and in the
--                         spliced RPC bodies, which are restored. A club in
--                         arrears can buy, borrow and promote the moment
--                         this file commits.
--   HARDSHIP EPISODES     kept, and all closed. relief_total stands as the
--                         record of what was relieved.
--   GRANTS                kept. The coins are NOT.
--   LEDGER AND CLAIMS     kept, every row.
--
-- WHAT IS NOT REVERSED, AND CANNOT BE
--
--   A GRANT ALREADY PAID is coins inside a manager's purse. He has had it,
--   he may have spent it, and nothing here claws it back.
--
--   WAGES ALREADY COLLECTED are coins that have left managers' purses. They
--   were not moved to anybody -- they left the economy, which is what the
--   charge is -- and this file does not put them back.
--
--   RELIEF ALREADY GIVEN was never a coin movement, so there is nothing to
--   reverse.
--
-- Putting either of those right is a DELIBERATE FINANCIAL CORRECTION: a
-- separate, written, approved change that says which managers, how much, and
-- why. It is not a rollback and must not be smuggled into one. The records
-- this file keeps are exactly what such a correction would be computed from.
--
-- AND IF THE RECORDS THEMSELVES MUST GO, that is 113_PURGE.sql, which is a
-- permanent data deletion, needs its own approval, and is not this file.
--
-- ===========================================================================

begin;

-- ===========================================================================
-- 1. STOP, BEFORE ANYTHING IS RESTORED
--
-- Refuses on a database that never had 113, so a mis-paste cannot leave ten
-- hand-written function bodies behind on something else.
-- ===========================================================================

do $do$
begin
  if to_regclass('public.wage_system') is null then
    raise exception '113_WITHDRAW: this database has no wage_system, so 113 '
      'was never applied here. Nothing to withdraw.';
  end if;
  if (select withdrawn_at from public.wage_system) is not null then
    raise notice '113_WITHDRAW: already withdrawn at %, re-running is harmless',
      (select withdrawn_at from public.wage_system);
  end if;
end $do$;

-- ===========================================================================
-- 2. THE TEN PRODUCTION BODIES, AS CAPTURED
--
-- The repository is not the rollback. 105 records apply_rollover having been
-- hand-edited in production with two differences from the repository and no
-- migration to explain them, so these come from the live database and
-- nowhere else.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- apply_ageing(p_plan jsonb)  ->  jsonb
-- captured from production, md5 (LF) 28888dfdb9efebdccd7e17e5b0eebb5a
-- volatile, search_path public, acl postgres=X/postgres service_role=X/postgres
create or replace function public.apply_ageing(p_plan jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $prod113$
declare
  v_season  uuid := (p_plan->>'season_id')::uuid;
  v_new     uuid := nullif(p_plan->>'new_season_id', '')::uuid;
  v_aged    integer := 0;
  v_retired integer := 0;
  v_youth   integer := 0;
  v_roles   integer := 0;
  v_paid    integer := 0;
begin
  update seasons set aged_at = now() where id = v_season and aged_at is null;
  if not found then raise exception 'ALREADY_AGED'; end if;

  update players p set
         age = u.age,
         overall_rating = u.overall_rating,
         retiring = u.retiring,
         apps = 0,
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
         end, goals = 0, assists = 0, clean_sheets = 0,
         pace = coalesce(u.pace, p.pace),
         shooting = coalesce(u.shooting, p.shooting),
         passing = coalesce(u.passing, p.passing),
         defending = coalesce(u.defending, p.defending),
         dribbling = coalesce(u.dribbling, p.dribbling),
         physical = coalesce(u.physical, p.physical),
         finishing = coalesce(u.finishing, p.finishing),
         crossing = coalesce(u.crossing, p.crossing),
         tackling = coalesce(u.tackling, p.tackling),
         composure = coalesce(u.composure, p.composure),
         decisions = coalesce(u.decisions, p.decisions),
         leadership = coalesce(u.leadership, p.leadership),
         work_rate = coalesce(u.work_rate, p.work_rate),
         positioning = coalesce(u.positioning, p.positioning),
         agility = coalesce(u.agility, p.agility),
         stamina = coalesce(u.stamina, p.stamina),
         strength = coalesce(u.strength, p.strength),
         jumping = coalesce(u.jumping, p.jumping),
         handling = coalesce(u.handling, p.handling),
         reflexes = coalesce(u.reflexes, p.reflexes),
         kicking = coalesce(u.kicking, p.kicking)
    from jsonb_to_recordset(coalesce(p_plan->'updates', '[]'::jsonb)) as u(
         id uuid, age integer, overall_rating integer, retiring boolean, pace integer, shooting integer, passing integer, defending integer, dribbling integer, physical integer, finishing integer, crossing integer, tackling integer, composure integer, decisions integer, leadership integer, work_rate integer, positioning integer, agility integer, stamina integer, strength integer, jumping integer, handling integer, reflexes integer, kicking integer)
   where p.id = u.id;
  get diagnostics v_aged = row_count;

  insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at)
  select r.id, r.club_id, null, 0, 'retired', 'completed', v_new, now()
    from jsonb_to_recordset(coalesce(p_plan->'retire', '[]'::jsonb)) as r(id uuid, club_id uuid)
   where r.club_id is not null;

  update players p set
         club_id = null, market_tier = null, squad_role = 'Retired', retired_at = now(),
         retiring = false, plays = null, push = 0
    from jsonb_to_recordset(coalesce(p_plan->'retire', '[]'::jsonb)) as r(id uuid, club_id uuid)
   where p.id = r.id;
  get diagnostics v_retired = row_count;

  insert into players (id, club_id, name, age, position, overall_rating, potential_rating, profile,
                       is_youth_player, squad_role, freshness, injured_for, apps, push, retiring,
                       pace, shooting, passing, defending, dribbling, physical, finishing, crossing, tackling, composure, decisions, leadership, work_rate, positioning, agility, stamina, strength, jumping, handling, reflexes, kicking)
  select y.id, y.club_id, y.name, y.age, y.position, y.overall_rating, y.potential_rating, y.profile,
         y.is_youth_player, y.squad_role, y.freshness, y.injured_for, y.apps, y.push, y.retiring,
         y.pace, y.shooting, y.passing, y.defending, y.dribbling, y.physical, y.finishing, y.crossing, y.tackling, y.composure, y.decisions, y.leadership, y.work_rate, y.positioning, y.agility, y.stamina, y.strength, y.jumping, y.handling, y.reflexes, y.kicking
    from jsonb_to_recordset(coalesce(p_plan->'youth', '[]'::jsonb)) as y(
         id uuid, club_id uuid, name text, age integer, position text, overall_rating integer,
         potential_rating integer, profile text, is_youth_player boolean, squad_role text,
         freshness integer, injured_for integer, apps integer, push integer, retiring boolean,
         pace integer, shooting integer, passing integer, defending integer, dribbling integer, physical integer, finishing integer, crossing integer, tackling integer, composure integer, decisions integer, leadership integer, work_rate integer, positioning integer, agility integer, stamina integer, strength integer, jumping integer, handling integer, reflexes integer, kicking integer);
  get diagnostics v_youth = row_count;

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
  -- end 103 --------------------------------------------------------------

  update players p set squad_role = r.squad_role
    from jsonb_to_recordset(coalesce(p_plan->'roles', '[]'::jsonb)) as r(id uuid, squad_role text)
   where p.id = r.id;
  get diagnostics v_roles = row_count;

  update managers m set coins = m.coins + x.amount
    from (select manager_id, sum(amount)::integer as amount
            from jsonb_to_recordset(coalesce(p_plan->'prizes', '[]'::jsonb)) as z(manager_id uuid, amount integer)
           group by manager_id) x
   where m.id = x.manager_id;
  get diagnostics v_paid = row_count;

  update players set freshness = 100, injured_for = 0
   where (club_id is not null or market_tier is not null)
     and (freshness is distinct from 100 or coalesce(injured_for, 0) <> 0);

  return jsonb_build_object('aged', v_aged, 'retired', v_retired, 'youth', v_youth,
                            'roles', v_roles, 'paid', v_paid);
end;
$prod113$;
revoke all on function public.apply_ageing(p_plan jsonb) from public, anon, authenticated;
grant execute on function public.apply_ageing(p_plan jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- buy_player(p_manager uuid, p_player uuid, p_expected integer)  ->  jsonb
-- captured from production, md5 (LF) d7dd86e0e52786cb483759adc9be6a23
-- volatile, search_path public, acl postgres=X/postgres service_role=X/postgres
create or replace function public.buy_player(p_manager uuid, p_player uuid, p_expected integer)
returns jsonb
language plpgsql
set search_path to 'public'
as $prod113$
declare
  v_club    clubs%rowtype;
  v_player  players%rowtype;
  v_price   integer;
  v_size    integer;
  v_coins   integer;
begin
  if not transfer_window_open() then raise exception 'WINDOW_CLOSED'; end if;

  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;
  if v_club.squad_selected_at is null then raise exception 'SQUAD_NOT_PICKED'; end if;

  select * into v_player from players
   where id = p_player and club_id is null and market_tier = v_club.league_tier
   for update;
  if not found then raise exception 'NOT_AVAILABLE'; end if;

  v_size := squad_load(v_club.id); /* 110-11 */
  if v_size >= 28 then raise exception 'SQUAD_FULL'; end if;

  v_price := case when v_player.no_fee then 0
                  else player_price(v_player.overall_rating, v_player.age) end;
  if v_price <> p_expected then raise exception 'PRICE_CHANGED'; end if;

  if v_player.no_fee then
    begin
      insert into free_signings (manager_id, season_id, player_id)
      values (p_manager, (select id from seasons where is_active limit 1), v_player.id);
    exception when unique_violation then
      raise exception 'ONE_FREE_A_SEASON';
    end;
  end if;

  update managers set coins = coins - v_price
   where id = p_manager and coins >= v_price
  returning coins into v_coins;
  if not found then raise exception 'NOT_ENOUGH_COINS'; end if;

  update players
     set club_id = v_club.id, market_tier = null, squad_role = 'Reserve'
   where id = v_player.id;

  insert into market_log (manager_id, club_id, player_id, player_name, rating, action, coins)
  values (p_manager, v_club.id, v_player.id, v_player.name, v_player.overall_rating, 'buy', v_price);

  return jsonb_build_object('price', v_price, 'coins', v_coins, 'player', v_player.name);
end;
$prod113$;
revoke all on function public.buy_player(p_manager uuid, p_player uuid, p_expected integer) from public, anon, authenticated;
grant execute on function public.buy_player(p_manager uuid, p_player uuid, p_expected integer) to service_role;

-- ---------------------------------------------------------------------------
-- complete_offer(p_offer uuid)  ->  jsonb
-- captured from production, md5 (LF) f8c7e90d9683d6808cb952a8517a3033
-- volatile, search_path public, acl postgres=X/postgres service_role=X/postgres
create or replace function public.complete_offer(p_offer uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $prod113$
declare
  v_o       offers%rowtype;
  v_buyer   clubs%rowtype;
  v_seller  clubs%rowtype;
  v_p       players%rowtype;
  v_swap    players%rowtype;
  v_fee     integer;
  v_coins   integer;
  v_left    integer;
  v_keeps   integer;
  v_p_role  text;
  v_s_role  text;
  v_season  uuid;
  v_lock_a  uuid; /* 110-17a */
  v_lock_b  uuid;
begin
  /* 110-17 */
  select from_club_id, to_club_id into v_lock_a, v_lock_b
    from offers where id = p_offer;
  if not found then raise exception 'NO_OFFER'; end if;
  perform loan_lock(array[v_lock_a, v_lock_b]);

  select * into v_o from offers where id = p_offer for update;
  if v_o.from_club_id is distinct from v_lock_a
     or v_o.to_club_id is distinct from v_lock_b then
    raise exception 'OFFER_CHANGED';
  end if;
  if not found then raise exception 'NO_OFFER'; end if;

  v_fee := coalesce(v_o.counter_fee, v_o.fee);

  select * into v_buyer from clubs where id = v_o.from_club_id;
  select * into v_seller from clubs where id = v_o.to_club_id;
  select * into v_p from players where id = v_o.player_id for update;

  if v_p.club_id is distinct from v_seller.id then raise exception 'ALREADY_GONE'; end if;
  /* 110-1 */ if v_p.owner_club_id is not null then raise exception 'ON_LOAN'; end if;

  /**
   * NOBODY LEAVES THE PITCH MID-MATCH (050).
   *
   * Every route into a completed deal -- a human accepting, a computer club
   * answering at once, a counter being paid -- comes through this function,
   * so the guard lives here and cannot be walked round. The engine reads the
   * eleven out of the players table every time it advances a match, so a
   * player who changes clubs at minute 60 simply vanishes from the side he
   * was playing for.
   *
   * Deliberately NOT a check on the Starting XI. Bidding for a club's best
   * player is what a transfer market IS, and he is in their eleven by
   * definition.
   */
  if exists (
    select 1 from matches
     where status = 'live'
       and (home_club_id in (v_buyer.id, v_seller.id)
            or away_club_id in (v_buyer.id, v_seller.id))
  ) then
    raise exception 'MATCH_IN_PLAY';
  end if;

  if v_o.swap_player_id is not null then
    select * into v_swap from players where id = v_o.swap_player_id for update;
    if not found then raise exception 'NO_SWAP_PLAYER'; end if;
    if v_swap.club_id is distinct from v_buyer.id then raise exception 'SWAP_ALREADY_GONE'; end if;
    /* 110-2 */ if v_swap.owner_club_id is not null then raise exception 'ON_LOAN'; end if;
  else
    -- only a straight sale can shrink a squad
    /* 110-3 */ v_left := playable(v_seller.id);
    if squad_load(v_buyer.id) >= 28 then raise exception 'SQUAD_FULL'; end if;
    if v_left <= 18 then raise exception 'SQUAD_TOO_SMALL'; end if;

    select count(1) into v_keeps from players
     where club_id = v_seller.id and owner_club_id is null /* 110-4 */
       and position = 'GK' and id <> v_p.id;
    if v_p.position = 'GK' and v_keeps < 2 then raise exception 'KEEPERS_NEEDED'; end if;
  end if;

  -- the balance, either way. It changes hands ONCE.
  if v_fee > 0 then
    if v_buyer.claimed_by is not null then
      select coalesce(coins, 0) into v_coins from managers where id = v_buyer.claimed_by;
      if v_coins < v_fee then raise exception 'NOT_ENOUGH_COINS'; end if;
      /* 110-18 */ update managers set coins = coalesce(coins, 0) - v_fee
       where id = v_buyer.claimed_by and coalesce(coins, 0) >= v_fee;
      if not found then raise exception 'NOT_ENOUGH_COINS'; end if;
    end if;
    if v_seller.claimed_by is not null then
      update managers set coins = coalesce(coins, 0) + v_fee where id = v_seller.claimed_by;
    end if;
  elsif v_fee < 0 then
    if v_seller.claimed_by is not null then
      select coalesce(coins, 0) into v_coins from managers where id = v_seller.claimed_by;
      if v_coins < -v_fee then raise exception 'THEY_CANNOT_AFFORD_IT'; end if;
      /* 110-19 */ update managers set coins = coalesce(coins, 0) + v_fee
       where id = v_seller.claimed_by and coalesce(coins, 0) >= -v_fee;
      if not found then raise exception 'THEY_CANNOT_AFFORD_IT'; end if;
    end if;
    if v_buyer.claimed_by is not null then
      update managers set coins = coalesce(coins, 0) - v_fee where id = v_buyer.claimed_by;
    end if;
  end if;

  select id into v_season from seasons where is_active limit 1;

  if v_o.swap_player_id is not null then
    /**
     * THE INCOMING MAN TAKES THE OUTGOING MAN'S PLACE (066).
     *
     * In a swap each club loses someone, and if he was in the eleven the side
     * would go out with ten -- which is exactly how Lusaka Warriors ended up
     * unable to kick off. So the roles are exchanged with the players.
     */
    v_p_role := coalesce(v_p.squad_role, 'Reserve');
    v_s_role := coalesce(v_swap.squad_role, 'Reserve');

    update players
       set club_id = v_buyer.id, squad_role = v_s_role, plays = null, push = 0,
           training_focus = false
     where id = v_o.player_id;

    update players
       set club_id = v_seller.id, squad_role = v_p_role, plays = null, push = 0,
           training_focus = false
     where id = v_o.swap_player_id;

    /**
     * AND THE DEAL IS WRITTEN DOWN ONCE (043).
     *
     * swap_with names the man going the other way, so one row carries the
     * whole deal and the news can say what happened instead of guessing
     * which two rows belong together.
     *
     * The balance falls on ONE side. Whoever did not pay it has 0 against his
     * row; if the balance runs the other way, so does the figure. It changes
     * hands once, so it is recorded once.
     */
    insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at, swap_with)
    values (v_o.player_id, v_seller.id, v_buyer.id, greatest(v_fee, 0), 'swap', 'completed',
            v_season, now(), v_o.swap_player_id);

    insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at, swap_with)
    values (v_o.swap_player_id, v_buyer.id, v_seller.id, greatest(-v_fee, 0), 'swap', 'completed',
            v_season, now(), v_o.player_id);
  else
    update players
       set club_id = v_buyer.id, squad_role = 'Reserve', plays = null, push = 0,
           training_focus = false
     where id = v_o.player_id;

    /**
     * AND THE SELLER DOES NOT GO DOWN TO TEN (066, chat 45).
     *
     * The place is filled from the bench, preferring a man of the same line
     * -- a midfielder for a midfielder -- and falling back to the best fit
     * substitute if that line has nobody left. The bench may drop to six and
     * that is allowed. If the bench is empty or everyone on it is hurt,
     * nothing is promoted and the side stays short, which is why the squad
     * page also lets a manager add a man to a short eleven.
     */
    if coalesce(v_p.squad_role, 'Reserve') = 'Starting XI' then
      update players set squad_role = 'Starting XI'
       where id = (
         select id from players
          where club_id = v_seller.id
            and squad_role = 'Bench'
            and coalesce(injured_for, 0) = 0
          order by case when position_line(position) = position_line(v_p.position)
                        then 0 else 1 end,
                   overall_rating desc
          limit 1
       );
    end if;

    insert into transfers (player_id, from_club_id, to_club_id, price, transfer_type, status, season_id, created_at)
    values (v_o.player_id, v_seller.id, v_buyer.id, v_fee, 'buy', 'completed',
            v_season, now());
  end if;

  update offers set status = 'accepted', decided_at = now() where id = p_offer;

  update offers set status = 'expired', decided_at = now()
   where player_id = v_o.player_id and id <> p_offer and status in ('pending', 'countered');

  -- any other deal involving the man who has just moved the other way is off
  if v_o.swap_player_id is not null then
    update offers set status = 'expired', decided_at = now()
     where (player_id = v_o.swap_player_id or swap_player_id = v_o.swap_player_id)
       and id <> p_offer and status in ('pending', 'countered');
  end if;

  return jsonb_build_object('ok', true, 'fee', v_fee, 'swapped', v_o.swap_player_id is not null);
end;
$prod113$;
revoke all on function public.complete_offer(p_offer uuid) from public, anon, authenticated;
grant execute on function public.complete_offer(p_offer uuid) to service_role;

-- ---------------------------------------------------------------------------
-- finish_matches()  ->  integer
-- captured from production, md5 (LF) 8494827a974c85108907afe04f19e3db
-- volatile, search_path public, acl postgres=X/postgres service_role=X/postgres
create or replace function public.finish_matches()
returns integer
language plpgsql
set search_path to 'public'
as $prod113$
declare
  v_n integer;
begin
  with done as (
    update matches
       set status = 'completed', stats_applied = true
     where status = 'live'
       and stats_applied = false
       and fatigue_applied = true
       and (full_time_at is null or full_time_at <= now())
    returning league_id, home_club_id, away_club_id,
              home_score, away_score, forfeit, awarded_home, awarded_away
  ),
  sides as (
    -- THE TABLE READS THE AWARDED SCORE where there is one. coalesce, not a
    -- branch: awarded_home is null on every ordinary match, so this is the
    -- played score for all of them and the arithmetic below is untouched.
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
           -- coins follow football, not an awarded result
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
$prod113$;
revoke all on function public.finish_matches() from public, anon, authenticated;
grant execute on function public.finish_matches() to service_role;

-- ---------------------------------------------------------------------------
-- loan_accept(p_loan uuid, p_expect_owner uuid)  ->  jsonb
-- captured from production, md5 (LF) 9a8ca8d33d8ed129dccc179e07e249e9
-- volatile, search_path public, acl postgres=X/postgres service_role=X/postgres
create or replace function public.loan_accept(p_loan uuid, p_expect_owner uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $prod113$
declare
  v_l      loans%rowtype;
  v_owner  clubs%rowtype;
  v_borrow clubs%rowtype;
  v_p      players%rowtype;
  v_season uuid;
  v_coins  integer;
  v_cap    integer;
  v_until  timestamptz;
  v_first  uuid;
  v_second uuid;
begin
  -- read first, WITHOUT a lock, only to find out which clubs are involved
  select * into v_l from loans where id = p_loan;
  if not found then raise exception 'NO_LOAN'; end if;
  if v_l.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;

  v_first  := least(v_l.owner_club_id, v_l.borrow_club_id);
  v_second := greatest(v_l.owner_club_id, v_l.borrow_club_id);
  perform loan_lock(array[v_first, v_second]);

  -- now the row itself, and everything decided again from what it really says
  select * into v_l from loans where id = p_loan for update;
  if not found then raise exception 'NO_LOAN'; end if;
  if v_l.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  if v_l.expires_at <= now() then raise exception 'LOAN_EXPIRED'; end if;

  if v_first is distinct from least(v_l.owner_club_id, v_l.borrow_club_id)
     or v_second is distinct from greatest(v_l.owner_club_id, v_l.borrow_club_id) then
    raise exception 'LOAN_CHANGED';
  end if;

  if p_expect_owner is distinct from v_l.owner_club_id then
    raise exception 'NOT_YOURS';
  end if;

  select * into v_owner  from clubs where id = v_l.owner_club_id;
  select * into v_borrow from clubs where id = v_l.borrow_club_id;
  -- the BORROWER is always a manager; the owner may be a computer club (111)
  if v_borrow.claimed_by is null then raise exception 'NOT_MANAGED'; end if;

  select * into v_p from players where id = v_l.player_id for update;
  if not found then raise exception 'NO_PLAYER'; end if;
  if v_p.club_id is distinct from v_owner.id then raise exception 'ALREADY_GONE'; end if;
  if v_p.owner_club_id is not null then raise exception 'ON_LOAN'; end if;
  if coalesce(v_p.not_for_sale, false) then raise exception 'NOT_FOR_SALE'; end if;
  if coalesce(v_p.squad_role, '') = 'Starting XI' then raise exception 'IN_XI'; end if;

  -- read AFTER loan_lock, so a kickoff that was in flight has committed and
  -- this statement's snapshot can see it
  if loan_match_in_play(array[v_owner.id, v_borrow.id]) then
    raise exception 'MATCH_IN_PLAY';
  end if;

  if (select count(*) from players where club_id = v_borrow.id
       and owner_club_id is not null) >= 2 then raise exception 'BORROW_FULL'; end if;
  if (select count(*) from players
       where owner_club_id = v_owner.id) >= 2 then raise exception 'LEND_FULL'; end if;

  if squad_load(v_borrow.id) >= 28 then raise exception 'SQUAD_FULL'; end if;
  if playable(v_owner.id) - 1 < 18 then raise exception 'SQUAD_TOO_SMALL'; end if;
  if v_p.position = 'GK' and (
       select count(*) from players
        where club_id = v_owner.id and owner_club_id is null
          and position = 'GK' and id <> v_p.id) < 2
  then raise exception 'KEEPERS_NEEDED'; end if;

  select id into v_season from seasons where is_active limit 1;
  if v_l.season_id is distinct from v_season then raise exception 'SEASON_OVER'; end if;
  if exists (
    select 1 from loans
     where season_id = v_season and id <> p_loan
       and status in ('accepted','returned')
       and least(owner_club_id, borrow_club_id) = v_first
       and greatest(owner_club_id, borrow_club_id) = v_second
  ) then raise exception 'PAIR_USED'; end if;

  /**
   * THE FEE, REVALIDATED, and the debit IS the condition -- buy_player's
   * long-standing shape. Postgres takes the row lock, re-evaluates
   * `coins >= fee` against the committed value, and matches nothing if the
   * money has gone, so whatever order two spenders interleave in, the second
   * finds the balance it is actually spending.
   *
   * THE CREDIT IS GUARDED BY claimed_by (111). A computer club has no
   * manager to pay, so the coins leave the game -- which is exactly what
   * complete_offer has always done when a manager buys from one.
   */
  if coalesce(v_p.no_fee, false) and v_l.fee <> 0 then raise exception 'NO_FEE_PLAYER'; end if;
  v_cap := loan_fee_cap(v_p.overall_rating, v_p.age);
  if v_l.fee > v_cap then raise exception 'FEE_TOO_HIGH'; end if;
  if v_l.fee > 0 then
    update managers set coins = coalesce(coins, 0) - v_l.fee
     where id = v_borrow.claimed_by and coalesce(coins, 0) >= v_l.fee
    returning coins into v_coins;
    if not found then raise exception 'NOT_ENOUGH_COINS'; end if;
    if v_owner.claimed_by is not null then
      update managers set coins = coalesce(coins, 0) + v_l.fee where id = v_owner.claimed_by;
    end if;
  end if;

  v_until := loan_returns_at();

  perform set_config('tactix.loan_move', 'on', true);
  update players
     set club_id = v_borrow.id,
         owner_club_id = v_owner.id,
         loan_until = v_until,
         squad_role = 'Reserve',
         plays = null,
         push = 0,
         training_focus = false
   where id = v_p.id;
  perform set_config('tactix.loan_move', 'off', true);

  insert into transfers (player_id, from_club_id, to_club_id, price,
                         transfer_type, status, season_id, created_at)
  values (v_p.id, v_owner.id, v_borrow.id, v_l.fee, 'loan', 'completed',
          v_season, now());

  update loans set status = 'accepted', decided_at = now() where id = p_loan;

  update offers set status = 'expired', decided_at = now()
   where (player_id = v_p.id or swap_player_id = v_p.id)
     and status in ('pending','countered');

  update loans set status = 'expired', decided_at = now()
   where player_id = v_p.id and id <> p_loan and status = 'pending';

  insert into notifications (club_id, kind, title, body, href, subject_id)
  values (v_borrow.id, 'loan_accepted', 'Loan agreed',
          coalesce(v_p.name, 'He') || ' is yours until the season ends' ||
            case when v_l.fee > 0
                 then ', for ' || to_char(v_l.fee, 'FM999G999G999') || ' coins'
                 else '' end ||
            '. No refund if he goes back early.',
          '/squad', p_loan)
  on conflict do nothing;

  return jsonb_build_object('ok', true, 'status', 'accepted', 'fee', v_l.fee,
                            'player', v_p.name, 'returnsAt', v_until);
end;
$prod113$;
revoke all on function public.loan_accept(p_loan uuid, p_expect_owner uuid) from public, anon, authenticated;
grant execute on function public.loan_accept(p_loan uuid, p_expect_owner uuid) to service_role;

-- ---------------------------------------------------------------------------
-- offer_for_star(p_manager uuid, p_player uuid, p_offer integer)  ->  jsonb
-- captured from production, md5 (LF) e3a96fd493ec7fcad8c99b12f4acce89
-- volatile, search_path public, acl postgres=X/postgres service_role=X/postgres
create or replace function public.offer_for_star(p_manager uuid, p_player uuid, p_offer integer)
returns jsonb
language plpgsql
set search_path to 'public'
as $prod113$
declare
  v_club   clubs%rowtype;
  v_player players%rowtype;
  v_size   integer;
  v_coins  integer;
  v_guide  integer;
  v_gap    numeric;
  v_today  date := (now() at time zone 'Africa/Lagos')::date;
  v_made   integer;
begin
  if not transfer_window_open() then raise exception 'WINDOW_CLOSED'; end if;
  if p_offer is null or p_offer <= 0 then raise exception 'BAD_OFFER'; end if;

  select * into v_club from clubs where claimed_by = p_manager for update;
  if v_club is null then raise exception 'NO_CLUB'; end if;
  if v_club.squad_selected_at is null then raise exception 'SQUAD_NOT_PICKED'; end if;

  select * into v_player from players
   where id = p_player and club_id is null and is_star
     and market_tier = v_club.league_tier
   for update;
  if not found then raise exception 'NOT_AVAILABLE'; end if;

  select count(*) into v_made from star_offers
   where manager_id = p_manager and player_id = p_player and made_on = v_today;
  if v_made >= 3 then raise exception 'NO_OFFERS_LEFT'; end if;

  v_size := squad_load(v_club.id); /* 110-12 */
  if v_size >= 28 then raise exception 'SQUAD_FULL'; end if;

  select coins into v_coins from managers where id = p_manager for update;
  if coalesce(v_coins, 0) < p_offer then raise exception 'NOT_ENOUGH_COINS'; end if;

  v_guide := player_price(v_player.overall_rating, v_player.age);

  if p_offer < coalesce(v_player.asking_price, v_guide) then
    insert into star_offers (manager_id, player_id, offered, accepted)
    values (p_manager, p_player, p_offer, false);

    v_gap := p_offer::numeric / coalesce(v_player.asking_price, v_guide);
    return jsonb_build_object(
      'signed', false,
      'hint', case when v_gap >= 0.93 then 'so close'
                   when v_gap >= 0.80 then 'not far off'
                   else 'well short' end,
      'left', 3 - (v_made + 1),
      'guide', v_guide);
  end if;

  update managers set coins = coins - p_offer
   where id = p_manager and coins >= p_offer
  returning coins into v_coins;
  if not found then raise exception 'NOT_ENOUGH_COINS'; end if;

  update players
     set club_id = v_club.id, market_tier = null, squad_role = 'Reserve',
         is_star = false, asking_price = null
   where id = v_player.id;

  insert into star_offers (manager_id, player_id, offered, accepted)
  values (p_manager, p_player, p_offer, true);

  insert into market_log (manager_id, club_id, player_id, player_name, rating, action, coins)
  values (p_manager, v_club.id, v_player.id, v_player.name,
          v_player.overall_rating, 'buy', p_offer);

  return jsonb_build_object('signed', true, 'paid', p_offer, 'coins', v_coins,
                            'player', v_player.name, 'guide', v_guide);
end;
$prod113$;
revoke all on function public.offer_for_star(p_manager uuid, p_player uuid, p_offer integer) from public, anon, authenticated;
grant execute on function public.offer_for_star(p_manager uuid, p_player uuid, p_offer integer) to service_role;

-- ---------------------------------------------------------------------------
-- promote_prospect(p_manager uuid, p_player uuid)  ->  jsonb
-- captured from production, md5 (LF) f1ab26c49f18985f01b46c5608669260
-- volatile, search_path public, acl postgres=X/postgres service_role=X/postgres
create or replace function public.promote_prospect(p_manager uuid, p_player uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $prod113$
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

  v_n := squad_load(v_club.id); /* 110-13 */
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
$prod113$;
revoke all on function public.promote_prospect(p_manager uuid, p_player uuid) from public, anon, authenticated;
grant execute on function public.promote_prospect(p_manager uuid, p_player uuid) to service_role;

-- ---------------------------------------------------------------------------
-- resolve_forfeit(p_match uuid, p_side text)  ->  jsonb
-- captured from production, md5 (LF) e989fd1b473e9c2bdabfae410bfc3908
-- volatile, search_path public, acl postgres=X/postgres service_role=X/postgres
create or replace function public.resolve_forfeit(p_match uuid, p_side text)
returns jsonb
language plpgsql
set search_path to 'public'
as $prod113$
declare
  v_match   matches%rowtype;
  v_home    integer;
  v_away    integer;
begin
  if p_side is null or p_side not in ('home', 'away', 'both') then
    raise exception 'BAD_SIDE: expected home, away or both';
  end if;

  v_home := case p_side when 'away' then 3 else 0 end;
  v_away := case p_side when 'home' then 3 else 0 end;

  update matches
     set status     = 'completed',
         forfeit    = p_side,
         home_score = v_home,
         away_score = v_away,
         stats_applied   = true,
         fatigue_applied = true
   where id = p_match
     and status in ('scheduled', 'pending')
  returning * into v_match;

  if not found then
    return jsonb_build_object('claimed', false);
  end if;

  if p_side = 'both' then
    update league_clubs
       set played = played + 1, forfeited = forfeited + 1
     where league_id = v_match.league_id
       and club_id in (v_match.home_club_id, v_match.away_club_id);
  else
    update league_clubs
       set played = played + 1, lost = lost + 1, goals_against = goals_against + 3
     where league_id = v_match.league_id
       and club_id = case p_side when 'home'
                       then v_match.home_club_id else v_match.away_club_id end;
    update league_clubs
       set played = played + 1, won = won + 1,
           goals_for = goals_for + 3, points = points + 3
     where league_id = v_match.league_id
       and club_id = case p_side when 'home'
                       then v_match.away_club_id else v_match.home_club_id end;
  end if;

  return jsonb_build_object(
    'claimed', true,
    'match', v_match.id,
    'side', p_side,
    'home_score', v_home,
    'away_score', v_away
  );
end;
$prod113$;
revoke all on function public.resolve_forfeit(p_match uuid, p_side text) from public, anon, authenticated;
grant execute on function public.resolve_forfeit(p_match uuid, p_side text) to service_role;

-- ---------------------------------------------------------------------------
-- respond_offer(p_manager uuid, p_offer uuid, p_action text, p_counter integer)  ->  jsonb
-- captured from production, md5 (LF) d7b1b4e31bf8b557012a646e8c598b01
-- volatile, search_path public, acl postgres=X/postgres service_role=X/postgres
create or replace function public.respond_offer(p_manager uuid, p_offer uuid, p_action text, p_counter integer)
returns jsonb
language plpgsql
set search_path to 'public'
as $prod113$
declare
  v_o      offers%rowtype;
  v_club   clubs%rowtype;
  v_p      players%rowtype;
  v_value  integer;
  v_swapped boolean;
  v_lock_a  uuid; /* 110-21a */
  v_lock_b  uuid;
begin

  /* 110-21 */
  select from_club_id, to_club_id into v_lock_a, v_lock_b
    from offers where id = p_offer;
  if not found then raise exception 'NO_OFFER'; end if;
  perform loan_lock(array[v_lock_a, v_lock_b]);

  select * into v_o from offers where id = p_offer for update;
  if found and (v_o.from_club_id is distinct from v_lock_a
     or v_o.to_club_id is distinct from v_lock_b) then
    raise exception 'OFFER_CHANGED';
  end if;
  if not found then raise exception 'NO_OFFER'; end if;

  v_swapped := v_o.swap_player_id is not null;

  select * into v_club from clubs where claimed_by = p_manager;
  if not found then raise exception 'NO_CLUB'; end if;

  if p_action in ('accept', 'reject', 'counter') then
    if v_o.to_club_id <> v_club.id then raise exception 'NOT_YOUR_OFFER'; end if;
    if v_o.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  elsif p_action in ('pay', 'withdraw', 'raise') then
    if v_o.from_club_id <> v_club.id then raise exception 'NOT_YOUR_OFFER'; end if;
  else
    raise exception 'BAD_ACTION';
  end if;

  if p_action = 'reject' then
    update offers set status = 'rejected', decided_at = now() where id = p_offer;
    return jsonb_build_object('ok', true, 'status', 'rejected');
  end if;

  if p_action = 'withdraw' then
    update offers set status = 'withdrawn', decided_at = now() where id = p_offer;
    return jsonb_build_object('ok', true, 'status', 'withdrawn');
  end if;

  /**
   * EVERYTHING PAST HERE MOVES A PLAYER OR MONEY, so everything past here
   * needs an open window and an offer that is still alive. Turning one down
   * and taking one back are above these two lines on purpose.
   */
  if not transfer_window_open() then raise exception 'WINDOW_SHUT'; end if;
  if v_o.expires_at <= now() then raise exception 'OFFER_EXPIRED'; end if;

  if p_action = 'counter' then
    if p_counter is null then raise exception 'BAD_FEE'; end if;
    if not v_swapped and p_counter < 1 then raise exception 'BAD_FEE'; end if;
    if v_o.rounds >= 3 then raise exception 'HAGGLED_OUT'; end if;

    update offers
       set status = 'countered', counter_fee = p_counter,
           rounds = v_o.rounds + 1, decided_at = now()
     where id = p_offer;

    if (select claimed_by from clubs where id = v_o.from_club_id) is null then
      select * into v_p from players where id = v_o.player_id;
      v_value := player_price(v_p.overall_rating, v_p.age);

      if p_counter <= round(v_value * 1.25) then
        update offers set message = 'Agreed. He is ours.' where id = p_offer;
        perform complete_offer(p_offer);
        return jsonb_build_object('ok', true, 'status', 'accepted', 'fee', p_counter);
      end if;

      update offers set status = 'rejected', decided_at = now(),
             message = 'Too rich for us. We will look elsewhere.'
       where id = p_offer;
      return jsonb_build_object('ok', true, 'status', 'rejected');
    end if;

    return jsonb_build_object('ok', true, 'status', 'countered', 'counter', p_counter,
                              'rounds', v_o.rounds + 1);
  end if;

  if p_action = 'raise' then
    if v_o.status <> 'countered' then raise exception 'NOT_COUNTERED'; end if;
    if p_counter is null then raise exception 'BAD_FEE'; end if;
    if not v_swapped and p_counter < 1 then raise exception 'BAD_FEE'; end if;
    if v_o.rounds >= 3 then raise exception 'HAGGLED_OUT'; end if;

    update offers
       set fee = p_counter, counter_fee = null, status = 'pending',
           rounds = v_o.rounds + 1, decided_at = null, message = null
     where id = p_offer;

    if (select claimed_by from clubs where id = v_o.to_club_id) is null then
      if v_swapped then return judge_swap_offer(p_offer); end if;
      return decide_offer_ai(p_offer);
    end if;

    return jsonb_build_object('ok', true, 'status', 'pending', 'fee', p_counter,
                              'rounds', v_o.rounds + 1);
  end if;

  if p_action = 'pay' then
    if v_o.status <> 'countered' then raise exception 'NOT_COUNTERED'; end if;
    return complete_offer(p_offer);
  end if;

  return complete_offer(p_offer);
end;
$prod113$;
revoke all on function public.respond_offer(p_manager uuid, p_offer uuid, p_action text, p_counter integer) from public, anon, authenticated;
grant execute on function public.respond_offer(p_manager uuid, p_offer uuid, p_action text, p_counter integer) to service_role;

-- ---------------------------------------------------------------------------
-- sell_player(p_manager uuid, p_player uuid, p_expected integer)  ->  jsonb
-- captured from production, md5 (LF) 7f8db34ae853df72d708b7fe144f5c1f
-- volatile, search_path public, acl postgres=X/postgres service_role=X/postgres
create or replace function public.sell_player(p_manager uuid, p_player uuid, p_expected integer)
returns jsonb
language plpgsql
set search_path to 'public'
as $prod113$
declare
  v_club    clubs%rowtype;
  v_player  players%rowtype;
  v_value   integer;
  v_size    integer;
  v_keepers integer;
  v_coins   integer;
begin
  if not transfer_window_open() then raise exception 'WINDOW_CLOSED'; end if;

  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  select * into v_player from players
   where id = p_player and club_id = v_club.id
   for update;
  if not found then raise exception 'NOT_YOURS'; end if;
  /* 110-9 */ if v_player.owner_club_id is not null then raise exception 'ON_LOAN'; end if;

  if v_player.squad_role = 'Starting XI' then raise exception 'IN_XI'; end if;

  select count(*), count(*) filter (where position = 'GK')
    into v_size, v_keepers
    from players where club_id = v_club.id and owner_club_id is null; /* 110-10 */
  if v_size <= 18 then raise exception 'SQUAD_TOO_SMALL'; end if;
  if v_player.position = 'GK' and v_keepers <= 2 then raise exception 'NEED_TWO_KEEPERS'; end if;

  v_value := case when v_player.no_fee then 0
                  else sell_value(v_player.overall_rating, v_player.age) end;
  if v_value <> p_expected then raise exception 'PRICE_CHANGED'; end if;

  update managers set coins = coalesce(coins, 0) + v_value
   where id = p_manager
  returning coins into v_coins;

  update players
     set club_id = null, market_tier = v_club.league_tier, squad_role = 'Reserve',
         plays = null, push = 0, training_focus = false
   where id = v_player.id;

  insert into market_log (manager_id, club_id, player_id, player_name, rating, action, coins)
  values (p_manager, v_club.id, v_player.id, v_player.name, v_player.overall_rating, 'sell', v_value);

  return jsonb_build_object('value', v_value, 'coins', v_coins, 'player', v_player.name);
end;
$prod113$;
revoke all on function public.sell_player(p_manager uuid, p_player uuid, p_expected integer) from public, anon, authenticated;
grant execute on function public.sell_player(p_manager uuid, p_player uuid, p_expected integer) to service_role;

-- ---------------------------------------------------------------------------
-- upgrade_stadium(p_manager uuid)  ->  jsonb
-- captured from production, md5 (LF) b679e90879a16827300e5f0e2bec07ea
-- volatile, search_path public, acl {postgres=X/postgres,service_role=X/postgres}
create or replace function public.upgrade_stadium(p_manager uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $prod113$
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
$prod113$;
revoke all on function public.upgrade_stadium(p_manager uuid) from public, anon, authenticated;
grant execute on function public.upgrade_stadium(p_manager uuid) to service_role;

-- ---------------------------------------------------------------------------
-- upgrade_training(p_manager uuid)  ->  jsonb
-- captured from production, md5 (LF) 29d383b0ff591b89e71b26ae7738d418
-- volatile, search_path public, acl {postgres=X/postgres,service_role=X/postgres}
create or replace function public.upgrade_training(p_manager uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $prod113$
declare
  v_club  clubs%rowtype;
  v_next  integer;
  v_cost  integer;
  v_coins integer;
begin
  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  v_next := coalesce(v_club.training_facilities_level, 1) + 1;
  v_cost := training_cost(v_next);
  if v_cost is null then raise exception 'CAPPED'; end if;

  update managers set coins = coins - v_cost
   where id = p_manager and coins >= v_cost
  returning coins into v_coins;
  if v_coins is null then raise exception 'NOT_ENOUGH'; end if;

  update clubs set training_facilities_level = v_next
   where id = v_club.id and coalesce(training_facilities_level, 1) = v_next - 1;
  if not found then raise exception 'RACED'; end if;

  return jsonb_build_object('ok', true, 'level', v_next, 'paid', v_cost, 'coins', v_coins);
end;
$prod113$;
revoke all on function public.upgrade_training(p_manager uuid) from public, anon, authenticated;
grant execute on function public.upgrade_training(p_manager uuid) to service_role;

-- ===========================================================================
-- 3. THE FILE CHECKS ITS OWN WORK
--
-- Twelve fingerprints, taken from the captures, compared against what is now
-- installed. It raises rather than reports, because a withdrawal that left
-- one body half-restored is worse than one that refused.
-- ===========================================================================

do $do$
declare
  want text[][] := array[
    array['apply_ageing', 'p_plan jsonb', '28888dfdb9efebdccd7e17e5b0eebb5a'],
    array['buy_player', 'p_manager uuid, p_player uuid, p_expected integer', 'd7dd86e0e52786cb483759adc9be6a23'],
    array['complete_offer', 'p_offer uuid', 'f8c7e90d9683d6808cb952a8517a3033'],
    array['finish_matches', '', '8494827a974c85108907afe04f19e3db'],
    array['loan_accept', 'p_loan uuid, p_expect_owner uuid', '9a8ca8d33d8ed129dccc179e07e249e9'],
    array['offer_for_star', 'p_manager uuid, p_player uuid, p_offer integer', 'e3a96fd493ec7fcad8c99b12f4acce89'],
    array['promote_prospect', 'p_manager uuid, p_player uuid', 'f1ab26c49f18985f01b46c5608669260'],
    array['resolve_forfeit', 'p_match uuid, p_side text', 'e989fd1b473e9c2bdabfae410bfc3908'],
    array['respond_offer', 'p_manager uuid, p_offer uuid, p_action text, p_counter integer', 'd7b1b4e31bf8b557012a646e8c598b01'],
    array['sell_player', 'p_manager uuid, p_player uuid, p_expected integer', '7f8db34ae853df72d708b7fe144f5c1f'],
    array['upgrade_stadium', 'p_manager uuid', 'b679e90879a16827300e5f0e2bec07ea'],
    array['upgrade_training', 'p_manager uuid', '29d383b0ff591b89e71b26ae7738d418']
  ];
  r    text[];
  got  text;
  bad  integer := 0;
begin
  foreach r slice 1 in array want loop
    select md5(replace(p.prosrc, chr(13), '')) into got
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = r[1]
       and pg_get_function_arguments(p.oid) = r[2];
    if got is null then
      raise warning '113_WITHDRAW: %(%) is MISSING', r[1], r[2];
      bad := bad + 1;
    elsif got <> r[3] then
      raise warning '113_WITHDRAW: %(%) is % and the capture says %',
        r[1], r[2], got, r[3];
      bad := bad + 1;
    else
      raise notice '113_WITHDRAW: % restored', r[1];
    end if;
  end loop;
  if bad > 0 then
    raise exception
      '113_WITHDRAW: % of 12 bodies do not match the captures. NOTHING HAS '
      'BEEN WITHDRAWN -- this file rolls back as a whole.', bad;
  end if;
  raise notice '113_WITHDRAW: all twelve bodies match the production captures';
end $do$;

-- ===========================================================================
-- 4. THE TRIGGERS 113 ADDED
--
-- 021's free_club_on_manager_delete IS NOT TOUCHED. It was never 113's and
-- 113 never changed it.
-- ===========================================================================

drop trigger if exists matches_wage_fix on public.matches;
drop trigger if exists wage_writeoff_on_manager_delete on public.managers;

-- the immutability trigger on match_finances STAYS. The statements are being
-- kept, and what protects them from being quietly rewritten should outlive
-- the thing that wrote them.

-- ===========================================================================
-- 4b. THE ACADEMY REPLACEMENT STAYS, WITHOUT THE WAGE RULE
--
-- academy_replace is 113's, but it is also a BUTTON ON THE ACADEMY SCREEN,
-- and a withdrawal that restores "compatible application behaviour" cannot
-- leave a button calling a function that no longer exists. It is re-created
-- here with its squad checks intact -- the floor, the ceiling, the keepers,
-- the eleven, the loan rule, the window -- and with the one line that
-- consults the wage gate removed, because there is no wage rule any more.
--
-- This is 113's own text, not captured text: 113 wrote this function, so
-- there is nothing of anybody else's to preserve in it.
-- ===========================================================================

create or replace function public.academy_replace(p_manager uuid,
                                                  p_out uuid,
                                                  p_in uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $withdrawn$
declare
  v_club    clubs%rowtype;
  v_out     players%rowtype;
  v_in      players%rowtype;
  v_keepers integer;
  v_value   integer;
  v_season  uuid;
  v_coins   integer;
begin
  if not transfer_window_open() then raise exception 'WINDOW_CLOSED'; end if;

  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  select * into v_out from players where id = p_out for update;
  if not found or v_out.club_id is distinct from v_club.id then
    raise exception 'NOT_YOURS';
  end if;
  if v_out.academy_club_id is not null then raise exception 'NOT_YOURS'; end if;
  if v_out.owner_club_id is not null then raise exception 'ON_LOAN'; end if;
  if v_out.squad_role = 'Starting XI' then raise exception 'IN_XI'; end if;

  select * into v_in from players where id = p_in for update;
  if not found or v_in.academy_club_id is distinct from v_club.id then
    raise exception 'NOT_IN_YOUR_ACADEMY';
  end if;

  if playable(v_club.id) < 18 then raise exception 'SQUAD_TOO_SMALL'; end if;
  if squad_load(v_club.id) > 28 then raise exception 'SQUAD_FULL'; end if;

  select count(*) into v_keepers from players
   where club_id = v_club.id and owner_club_id is null and position = 'GK';
  v_keepers := v_keepers
    - (case when v_out.position = 'GK' then 1 else 0 end)
    + (case when v_in.position  = 'GK' then 1 else 0 end);
  if v_keepers < 2 then raise exception 'NEED_TWO_KEEPERS'; end if;

  v_value := case when v_out.no_fee then 0
                  else sell_value(v_out.overall_rating, v_out.age) end;

  update players
     set club_id = null, market_tier = v_club.league_tier,
         squad_role = 'Reserve', plays = null, push = 0, training_focus = false
   where id = v_out.id;

  insert into market_log (manager_id, club_id, player_id, player_name, rating,
                          action, coins)
  values (p_manager, v_club.id, v_out.id, v_out.name, v_out.overall_rating,
          'sell', v_value);

  update managers set coins = coalesce(coins, 0) + v_value
   where id = p_manager;

  select id into v_season from seasons where is_active
   order by start_date desc limit 1;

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
   where id = v_in.id;

  select coalesce(coins, 0) into v_coins from managers where id = p_manager;

  return jsonb_build_object('ok', true, 'out', v_out.name, 'in', v_in.name,
                            'value', v_value, 'coins', v_coins);
end;
$withdrawn$;

revoke all on function public.academy_replace(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.academy_replace(uuid, uuid, uuid) to service_role;

-- ===========================================================================
-- 5. NOTHING IS SWITCHED ON
-- ===========================================================================

delete from public.wage_activation;

-- ===========================================================================
-- 6. EVERYTHING THAT COULD CHARGE, RESTRICT OR CREATE STATE
--
-- THE REQUIREMENT THIS SECTION EXISTS FOR: retained schema must not go on
-- enforcing restrictions after the controls that administered them have
-- disappeared. wage_spend_block is the restriction, so it goes. wage_gate,
-- which raises it, goes. wage_protection_step, which could open an episode,
-- goes. activate_wages, which could switch the whole thing back on without
-- the code to run it, goes.
--
-- WHAT IS KEPT IS READ-ONLY ARITHMETIC AND REPORTING, so the rows that
-- remain can still be read and understood: what a player would cost, what a
-- squad would cost, what a club still owes on paper, which episodes there
-- were. None of them is called by anything in the application once the
-- bodies above are restored, and none of them can move a coin or refuse a
-- request.
-- ===========================================================================

drop function if exists public.activate_wages(text);
drop function if exists public.wage_settle_match(uuid);
drop function if exists public.wage_fix_match(uuid, timestamptz);
drop function if exists public.matches_wage_fix();
drop function if exists public.wage_settle_credit(text, uuid, uuid, integer, text, uuid);
drop function if exists public.wage_write_off_regime(uuid, uuid);
drop function if exists public.wage_writeoff_on_manager_delete();
drop function if exists public.wage_protection_step(uuid, integer, uuid, integer);
drop function if exists public.wage_gate(uuid, integer, boolean);
drop function if exists public.wage_spend_block(uuid, integer, boolean);
drop function if exists public.wage_entry_block(uuid, integer);
drop function if exists public.wage_delta_of(uuid, uuid);

-- ===========================================================================
-- 7. NO CLUB IS LEFT MARKED PROTECTED
--
-- An open episode with nothing left to administer it is exactly the
-- half-withdrawn state to avoid: wage_protected() would go on answering yes
-- for ever. Every one is closed, and left_on null says it was closed by the
-- withdrawal rather than by a manager getting himself straight.
-- ===========================================================================

update public.wage_protection
   set left_at = now(), left_on = null
 where left_at is null;

-- ===========================================================================
-- 8. SAY SO, IN THE RECORD
-- ===========================================================================

update public.wage_system
   set withdrawn_at = now(),
       note = coalesce(note, '') || ' | withdrawn by 113_WITHDRAW.sql';

-- ===========================================================================
-- 9. WHAT IS LEFT, FOR THE PERSON WHO RAN IT
-- ===========================================================================

select 'statements kept'            as item, count(*)::text as value from public.match_finances
union all
select 'of them charged',  count(*)::text from public.match_finances where mode = 'charge'
union all
select 'of them previews', count(*)::text from public.match_finances where mode = 'preview'
union all
select 'wages collected, NOT reversed',
       coalesce(sum(wages_paid), 0)::text from public.match_finances
union all
select 'relief given, never a coin movement',
       coalesce(sum(relief_applied), 0)::text from public.match_finances
union all
select 'arrears on paper, now inert',
       (coalesce((select sum(unpaid_added) from public.match_finances), 0)
        - coalesce((select sum(amount) from public.wage_ledger), 0))::text
union all
select 'grants paid, NOT reversed',
       coalesce(sum(amount), 0)::text from public.wage_grants
union all
select 'hardship episodes kept, all closed',
       count(*)::text from public.wage_protection
union all
select 'episodes still open',
       count(*)::text from public.wage_protection where left_at is null
union all
select 'ledger rows kept', count(*)::text from public.wage_ledger
union all
select 'claims kept',      count(*)::text from public.wage_credits
union all
select 'anomalies recorded', count(*)::text from public.wage_anomaly
union all
select 'wages switched on', (count(*) > 0)::text from public.wage_activation
union all
select 'spending restrictions remaining',
       (case when to_regprocedure('public.wage_spend_block(uuid,integer,boolean)')
                  is null then 'none' else 'STILL PRESENT -- STOP' end);

commit;
