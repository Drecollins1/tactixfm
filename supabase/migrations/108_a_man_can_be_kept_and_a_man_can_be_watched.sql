-- 108_a_man_can_be_kept_and_a_man_can_be_watched.sql
--
-- TWO FEATURES, ONE FILE.
--
--   1. A PRIVATE SHORTLIST. A manager saves a player he is interested in and
--      finds him again later. Nobody is told -- not the owning manager, not
--      the league. When a man he is watching becomes available he gets one
--      notice in the inbox he already has.
--
--   2. NOT FOR SALE. An owning manager says a player cannot be bought at any
--      price, and the game enforces it on the server rather than by hiding a
--      button.
--
-- NOT APPLIED ANYWHERE YET. Written against main at 8ac7482 (migrations to
-- 107). Re-runnable, and it refuses an unexpected state rather than
-- overwriting one.
--
-- ===================================================================
-- WHY THE ENFORCEMENT IS WHERE IT IS
-- ===================================================================
--
-- The first design locked the player row in both the marking function and
-- the completing one and called that safe. It is not. Locking ORDERS two
-- transactions; it does not make either of them look at what the other did,
-- and complete_offer has never read a not-for-sale flag. Serialisation
-- without revalidation is a slower race.
--
-- So the rule is enforced where the state actually changes, inside whatever
-- transaction is changing it:
--
--   E1  before update on players   -- the guard that does the work
--   E2  before insert on offers    -- refuse early, and politely
--   E3  set_not_for_sale()         -- revalidate under the lock, then set
--
-- E1 IS THE ONE THAT MATTERS, and it is complete because of a fact that was
-- read rather than assumed: the ONLY writer in this game that moves a player
-- from one club to another is complete_offer. Checked across every migration
-- and every TypeScript caller --
--
--   complete_offer (069)          club -> club, BOTH men in a swap
--   buy_player (032), star (013)  null -> club
--   sell_player (032)             club -> null   (the owner's own act)
--   promote_from_academy (103)    null -> club
--   lib/rollover.ts               inserts NEW rows for new clubs
--
-- -- so a guard on club -> club catches every acquisition and nothing else.
-- It runs inside complete_offer's own transaction on the row complete_offer
-- has already locked, so it reads the flag as committed at that instant: an
-- offer made before the mark and accepted after it fails at COMPLETION, with
-- no club change, no coins and no transfer row, because the whole thing
-- rolls back.
--
-- NOT ONE EXISTING FUNCTION BODY IS REPLACED. complete_offer, respond_offer,
-- make_offer, judge_swap_offer, decide_offer_ai, ai_offers_round,
-- buy_player, sell_player and free_club_of_deleted_manager are all left
-- exactly as they are. Given 069's history -- 066 silently undid 043's and
-- 050's corrections because it was written against a file instead of against
-- what was running -- that is the point, not a convenience.
--
-- ===================================================================
-- THE COMPUTER CLUBS, AND WHY THIS TRIGGER NEVER RAISES AT THEM
-- ===================================================================
--
-- ai_offers_round inserts computer-club offers on the minute cron, called by
-- /api/simulate-due with p_max = 2. It is produced by no migration (058 and
-- 063 both say so), but it IS captured: the 11 November 2026 production
-- inventory recorded the body, and it is in this repository at
-- sim/live-ai-offers-round.sql.
--
-- THAT CAPTURE WAS COMPARED AGAINST THE LIVE DEFINITION ON 17 NOVEMBER AND
-- IS IDENTICAL -- the whole function, 2,048 characters over 56 lines, not
-- three substrings, and read from the SQL editor's own CSV export rather
-- than retyped. So what follows describes what is running.
--
-- So the question is answered by running it rather than by reasoning.
-- sim/ai-offers-round.ts puts this trigger under the captured loop:
--
--   three candidates, one marked   2 inserted, 2 notices, returns made = 3
--   three candidates, all marked   0 inserted, 0 notices, returns made = 3
--   p_max = 2, one marked          1 inserted, 1 notice,  returns made = 2
--
-- No exception, no aborted round, nothing pending, no notification and no
-- transfer for the blocked approach, and every unrelated approach made. The
-- body has no `returning ... into`, so there is no null to dereference.
--
-- A LIMITATION, AND IT IS NOT MERELY COSMETIC. `limit p_max` is on the
-- CANDIDATE select, so a protected player who is drawn TAKES ONE OF THE
-- ROUND'S SLOTS and no approach replaces him: that tick makes fewer
-- computer-club offers than it would have. With p_max = 2 a single marked
-- candidate halves the round and two empty it. v_made is incremented after
-- each insert STATEMENT, so the returned count also overstates by the number
-- dropped -- that part is cosmetic (app/api/simulate-due reads it into
-- `aiOffers` and echoes it; nothing branches on it), but the reduced number
-- of real approaches is a behavioural cost and is recorded as one.
--
-- It does not accumulate and it does not suppress: a dropped row writes no
-- offer, so the 20-hour per-seller rule never fires on it and the same men
-- are simply re-drawn next tick. How much shopping is actually lost depends
-- on how many marked men are among the eligible candidates, which only
-- production can say. Removing the cost means giving the candidate select
-- its own `and coalesce(p.not_for_sale, false) = false`, which is a change
-- to a hand-made function and a decision of its own.
--
-- E2 therefore reads the BUYING club. A managed buyer gets the exception --
-- he is a person, and he should be told. An unmanaged one gets `return
-- null`, which in a before-insert row trigger drops THAT ROW and nothing
-- else: no exception, no aborted statement, no pending offer, no
-- notification (notify_offer_sent is an after-insert trigger and never
-- fires), and therefore no later transfer. Every other offer in the same
-- round is inserted normally.
--
-- DONE, 17 NOVEMBER: the live body was read in the Supabase SQL editor and
-- is identical to the capture. To make that comparison again later -- it is
-- a hand-made function and could be edited in place at any time -- read the
-- whole definition, not a fingerprint:
--
--   select md5(pg_get_functiondef(p.oid))                        as fingerprint,
--          length(pg_get_functiondef(p.oid))                     as chars,
--          pg_get_functiondef(p.oid) like '%limit p_max%'        as limits_candidates,
--          pg_get_functiondef(p.oid) like '%v_made := v_made + 1%' as counts_after_insert,
--          pg_get_functiondef(p.oid) ilike '%returning%'         as uses_returning
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and p.proname = 'ai_offers_round';
--
-- The capture is 2,048 characters over 56 lines with LF endings, md5
-- 83c629f5850f6ee3fb2c6d7581e60693, and sim/ai-offers-round.ts checks that
-- before it measures anything.
--
-- A FINGERPRINT IS ABOUT THE FILE, NOT THE CODE. The 17 November export
-- hashes to 3fddf0cc669e597a02a0ffd00c94a6bd, which matches its own
-- fingerprint column exactly and matches no rendering of the file above --
-- because the export carries mixed line endings and a trailing newline
-- (2,100 bytes, 56 LF, 51 CR). Normalise those on both sides and the two
-- texts are the same 2,048 characters. Compare the TEXT.

-- -------------------------------------------------------------------
-- 0. REFUSE AN UNEXPECTED STATE
-- -------------------------------------------------------------------

do $guard$
declare
  v_type text;
  v_default text;
begin
  select data_type, column_default into v_type, v_default
    from information_schema.columns
   where table_schema = 'public' and table_name = 'players' and column_name = 'not_for_sale';

  if v_type is not null and (v_type <> 'boolean' or coalesce(v_default, '') not like 'false%') then
    raise exception
      'players.not_for_sale already exists as % default % -- not what 108 expects. Nothing changed.',
      v_type, coalesce(v_default, 'null');
  end if;

  if to_regclass('public.shortlists') is not null
     and not exists (
       select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'shortlists' and column_name = 'manager_id')
  then
    raise exception
      'public.shortlists already exists and is not this table (no manager_id). Nothing changed.';
  end if;
end
$guard$;

-- -------------------------------------------------------------------
-- 1. THE MARK, AND THE LIST
-- -------------------------------------------------------------------

alter table public.players
  add column if not exists not_for_sale boolean not null default false;

comment on column public.players.not_for_sale is
  'The owning manager says he cannot be bought at any price. Cleared whenever he changes club (108).';

/**
 * A SHORTLIST BELONGS TO THE MANAGER, NOT TO THE CLUB.
 *
 * A club changes hands in exactly one way: a manager is deleted, 021 frees
 * the club, and the next signup claims it (claimClub only ever takes a club
 * with claimed_by null, and there is no switch and no second club). Keyed by
 * manager with a cascade, a private list therefore dies with its owner and
 * CANNOT be inherited, read or counted by whoever comes next.
 *
 * last_state is what the watcher was last told about this player -- see the
 * state machine at section 4. It is a fact about the PLAYER, never about the
 * watcher's own tier, which is read live at the moment a notice is written.
 * That is what stops a promotion at the rollover from notifying a manager
 * about forty men at once: his promotion changes no player row, so no
 * trigger fires.
 */
create table if not exists public.shortlists (
  id          uuid primary key default gen_random_uuid(),
  manager_id  uuid not null references public.managers(id) on delete cascade,
  player_id   uuid not null references public.players(id)  on delete cascade,
  last_state  text not null,
  created_at  timestamptz not null default now()
);

create unique index if not exists shortlists_one_per_man
  on public.shortlists (manager_id, player_id);

create index if not exists shortlists_for_manager
  on public.shortlists (manager_id, created_at desc);

create index if not exists shortlists_by_player
  on public.shortlists (player_id);

-- the house lockdown (057): on, with no policies, reachable only by the server
alter table public.shortlists enable row level security;
revoke all on public.shortlists from public, anon, authenticated;
grant all on public.shortlists to service_role;

-- -------------------------------------------------------------------
-- 2. WHAT STATE A PLAYER IS IN
-- -------------------------------------------------------------------

/**
 * One of four, and it is a fact about HIM alone:
 *
 *   gone          retired, or no longer a row
 *   owned_closed  at a club, marked not for sale
 *   owned_open    at a club, open to offers -- which is NOT a promise to
 *                 sell, only that bidding is allowed
 *   free:<tier>   a free agent in that tier's pool
 *
 * The first pass stored a single boolean with owned-and-unmarked counting as
 * available. A man sold into a watcher's own pool therefore went true ->
 * true and the headline notice could never fire. This is that bug's fix.
 */
create or replace function public.player_state(p_player uuid)
returns text language sql stable set search_path to 'public' as $state$
  select coalesce((
    select case
      when coalesce(p.squad_role, '') = 'Retired' or p.retired_at is not null then 'gone'
      when p.club_id is not null and coalesce(p.not_for_sale, false) then 'owned_closed'
      when p.club_id is not null then 'owned_open'
      else 'free:' || coalesce(p.market_tier, '?')
    end
    from players p where p.id = p_player
  ), 'gone')
$state$;

-- -------------------------------------------------------------------
-- 3. THE TWO THINGS A MANAGER CAN DO
-- -------------------------------------------------------------------

/**
 * Save a man, or take him off the list. Private throughout: nothing is
 * written anywhere another manager can read, and no notification is sent to
 * anybody.
 *
 * The cap is a PROPOSED limit, not a proven necessity (Ola, 17 November):
 * nothing in the data says a list grows beyond a handful. It is here to
 * bound the screen and the fan-out of section 4's trigger.
 */
create or replace function public.shortlist_set(
  p_manager uuid,
  p_player  uuid,
  p_on      boolean
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_cap constant integer := 40;
  v_n   integer;
  v_had boolean;
begin
  if p_manager is null or p_player is null then raise exception 'BAD_REQUEST'; end if;
  if not exists (select 1 from managers where id = p_manager) then raise exception 'NO_MANAGER'; end if;

  if not p_on then
    delete from shortlists where manager_id = p_manager and player_id = p_player;
    return jsonb_build_object('ok', true, 'shortlisted', false,
      'count', (select count(*) from shortlists where manager_id = p_manager));
  end if;

  if not exists (select 1 from players where id = p_player) then raise exception 'NO_PLAYER'; end if;

  -- his own man is not a signing target
  if exists (
    select 1 from players p join clubs c on c.id = p.club_id
     where p.id = p_player and c.claimed_by = p_manager
  ) then
    raise exception 'ALREADY_YOURS';
  end if;

  select exists (select 1 from shortlists where manager_id = p_manager and player_id = p_player)
    into v_had;
  select count(*) into v_n from shortlists where manager_id = p_manager;
  if not v_had and v_n >= v_cap then raise exception 'SHORTLIST_FULL'; end if;

  insert into shortlists (manager_id, player_id, last_state)
  values (p_manager, p_player, player_state(p_player))
  on conflict (manager_id, player_id) do update set last_state = excluded.last_state;

  return jsonb_build_object('ok', true, 'shortlisted', true,
    'count', (select count(*) from shortlists where manager_id = p_manager), 'cap', v_cap);
end;
$function$;

/**
 * E3. Mark a man, or take the mark off.
 *
 * THE LOCK IS TAKEN AND THEN THE OWNERSHIP IS CHECKED AGAIN, in that order.
 * That is the other half of the race: if an accept committed first, this
 * finds the man already at the buyer's club and says NOT_YOURS rather than
 * leaving a mark on a player who has gone. Neither side depends on who got
 * the lock -- each revalidates under its own, and the one that loses, loses
 * cleanly.
 *
 * Ending the live bids reuses notify_offer_answered (058): every bidder gets
 * the "Offer turned down" notice he already knows, and no new notification
 * kind is needed. It covers a man on EITHER side of a swap. It is a
 * courtesy, not the safety mechanism -- if a bid somehow survived it, E1
 * still refuses the transfer.
 */
create or replace function public.set_not_for_sale(
  p_manager uuid,
  p_player  uuid,
  p_on      boolean
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club   clubs%rowtype;
  v_p      players%rowtype;
  v_ended  integer := 0;
begin
  select * into v_club from clubs where claimed_by = p_manager;
  if not found then raise exception 'NO_CLUB'; end if;

  select * into v_p from players where id = p_player for update;
  if not found then raise exception 'NO_PLAYER'; end if;
  if v_p.club_id is distinct from v_club.id then raise exception 'NOT_YOURS'; end if;

  update players set not_for_sale = coalesce(p_on, false) where id = p_player;

  if coalesce(p_on, false) then
    with ended as (
      update offers
         set status = 'rejected', decided_at = now(), message = 'He is not for sale.'
       where (player_id = p_player or swap_player_id = p_player)
         and status in ('pending', 'countered')
         and expires_at > now()
      returning 1
    )
    select count(*) into v_ended from ended;
  end if;

  return jsonb_build_object('ok', true, 'notForSale', coalesce(p_on, false),
                            'offersEnded', v_ended, 'player', v_p.name);
end;
$function$;

/**
 * How many live bids marking him would end -- so a confirmation can name the
 * cost before the tap rather than after it. Exactly the rows
 * set_not_for_sale would end, asked as a question: a bid FOR him, and a bid
 * that offers HIM in exchange.
 */
create or replace function public.bids_at_risk(p_player uuid)
returns integer language sql stable set search_path to 'public' as $risk$
  select count(*)::integer
    from offers o
   where (o.player_id = p_player or o.swap_player_id = p_player)
     and o.status in ('pending', 'countered')
     and o.expires_at > now()
$risk$;

-- -------------------------------------------------------------------
-- 4. THE NOTICES
-- -------------------------------------------------------------------

/**
 * TWO NOTICES, AND NOTHING ELSE SPEAKS.
 *
 *   anything -> free:<the watcher's own tier>   he is on your market now
 *   owned_closed -> owned_open                  the mark has come off
 *
 * Silent: a move between two other clubs, a sale into a tier the watcher
 * cannot shop in, a man being marked, a price moving, the window opening.
 *
 * NO POLLING ANYWHERE, so there is no scheduler tick to be noisy on. This is
 * written from the update that actually changed the player, which is the
 * same argument 057 made for friendlies and 058 for offers.
 *
 * Duplicates cannot happen rather than being unlikely (057's words): the
 * subject is the SHORTLIST ROW, so the unique index allows one live notice
 * per watched man per kind, and a genuine later transition refreshes that
 * row instead of stacking a second one. The hour floor means even a
 * pathological loop cannot refresh it more often than that.
 */
create or replace function public.shortlist_news()
returns trigger language plpgsql set search_path to 'public' as $function$
declare
  r      record;
  v_new  text;
  v_fee  integer;
begin
  v_new := player_state(new.id);

  for r in
    select s.id, s.manager_id, s.last_state, c.id as watcher_club, c.league_tier as watcher_tier
      from shortlists s
      left join clubs c on c.claimed_by = s.manager_id
     where s.player_id = new.id
  loop
    if r.last_state is distinct from v_new then
      update shortlists set last_state = v_new where id = r.id;

      -- a manager with no club has no inbox to write to
      if r.watcher_club is not null then

        if v_new = 'free:' || coalesce(r.watcher_tier, '') then
          begin
            v_fee := player_price(new.overall_rating, new.age);
          exception when others then
            v_fee := null;
          end;

          insert into notifications (club_id, kind, title, body, href, subject_id)
          values (
            r.watcher_club, 'shortlist_available', 'One you are watching',
            coalesce(new.name, 'A player he is watching')
              || ' is a free agent on ' || coalesce(new.market_tier, 'your market')
              || case when coalesce(new.no_fee, false) then ', no fee'
                      when v_fee is not null then ', ' || to_char(v_fee, 'FM999G999G999')
                      else '' end
              || '. You can sign him while the window is open.',
            '/market?half=list', r.id)
          on conflict (club_id, kind, subject_id) where subject_id is not null
          do update set title = excluded.title, body = excluded.body,
                        created_at = now(), read_at = null
           where notifications.created_at < now() - interval '1 hour';

        elsif v_new = 'owned_open' and r.last_state = 'owned_closed' then
          insert into notifications (club_id, kind, title, body, href, subject_id)
          values (
            r.watcher_club, 'shortlist_for_sale', 'One you are watching',
            coalesce((select name from clubs where id = new.club_id), 'His club')
              || ' have taken the not-for-sale mark off '
              || coalesce(new.name, 'a player you are watching')
              || '. You can make them an offer.',
            '/market?half=list', r.id)
          on conflict (club_id, kind, subject_id) where subject_id is not null
          do update set title = excluded.title, body = excluded.body,
                        created_at = now(), read_at = null
           where notifications.created_at < now() - interval '1 hour';
        end if;
      end if;
    end if;
  end loop;

  return null;
end;
$function$;

-- -------------------------------------------------------------------
-- 5. THE GUARDS
-- -------------------------------------------------------------------

/**
 * E1. The one that does the work.
 *
 * A marked man cannot move from one club to another. Any club change at all
 * clears the mark, so it can never follow him to his next owner or sit
 * invisibly on a free agent -- and a sale into the pool, which is the
 * owner's own act and not an acquisition, stays allowed.
 */
create or replace function public.players_not_for_sale_guard()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  if coalesce(old.not_for_sale, false)
     and old.club_id is not null
     and new.club_id is not null then
    raise exception 'NOT_FOR_SALE';
  end if;
  new.not_for_sale := false;
  return new;
end;
$function$;

drop trigger if exists players_not_for_sale_guard on public.players;
create trigger players_not_for_sale_guard
  before update on public.players
  for each row
  when (new.club_id is distinct from old.club_id)
  execute function public.players_not_for_sale_guard();

/**
 * E2. Refuse at creation, so nobody spends a day on a bid that cannot
 * complete -- and drop, rather than raise, when the buyer is a computer
 * club. Both men in a swap are checked.
 */
create or replace function public.offers_not_for_sale()
returns trigger language plpgsql set search_path to 'public' as $function$
declare
  v_marked  boolean;
  v_managed boolean;
begin
  select bool_or(coalesce(not_for_sale, false)) into v_marked
    from players
   where id = new.player_id
      or (new.swap_player_id is not null and id = new.swap_player_id);

  if not coalesce(v_marked, false) then return new; end if;

  select claimed_by is not null into v_managed from clubs where id = new.from_club_id;
  if coalesce(v_managed, false) then raise exception 'NOT_FOR_SALE'; end if;

  -- a computer club: this row and only this row goes no further
  return null;
end;
$function$;

drop trigger if exists offers_not_for_sale on public.offers;
create trigger offers_not_for_sale
  before insert on public.offers
  for each row execute function public.offers_not_for_sale();

/**
 * THE MARK DOES NOT OUTLIVE THE MANAGER WHO MADE IT (Ola, 17 November).
 *
 * On `clubs` rather than on `managers`, and deliberately: claimed_by moving
 * in EITHER direction is the event -- 021 freeing a club when its manager is
 * deleted, and the next signup claiming it. One trigger covers both, needs
 * no ordering against free_club_on_manager_delete, and leaves
 * free_club_of_deleted_manager's body untouched, so none of its unrelated
 * behaviour (the ground, the naming) can be disturbed by this file.
 *
 * It does not change club_id, so E1 does not fire. It does change
 * not_for_sale, so section 4 does: a watcher is told the man is open to
 * offers again, which he is.
 */
create or replace function public.clubs_manager_changed()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  update players set not_for_sale = false
   where club_id = new.id and coalesce(not_for_sale, false);
  return null;
end;
$function$;

drop trigger if exists clubs_manager_changed on public.clubs;
create trigger clubs_manager_changed
  after update on public.clubs
  for each row
  when (new.claimed_by is distinct from old.claimed_by)
  execute function public.clubs_manager_changed();

drop trigger if exists shortlist_news on public.players;
create trigger shortlist_news
  after update on public.players
  for each row
  when (new.club_id is distinct from old.club_id
     or new.market_tier is distinct from old.market_tier
     or coalesce(new.not_for_sale, false) is distinct from coalesce(old.not_for_sale, false)
     or coalesce(new.squad_role, '') is distinct from coalesce(old.squad_role, '')
     or new.retired_at is distinct from old.retired_at)
  execute function public.shortlist_news();

-- -------------------------------------------------------------------
-- 6. WHO MAY CALL WHAT
-- -------------------------------------------------------------------

revoke all on function public.shortlist_set(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.set_not_for_sale(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.bids_at_risk(uuid) from public, anon, authenticated;
revoke all on function public.player_state(uuid) from public, anon, authenticated;
revoke all on function public.shortlist_news() from public, anon, authenticated;
revoke all on function public.players_not_for_sale_guard() from public, anon, authenticated;
revoke all on function public.offers_not_for_sale() from public, anon, authenticated;
revoke all on function public.clubs_manager_changed() from public, anon, authenticated;

grant execute on function public.shortlist_set(uuid, uuid, boolean) to service_role;
grant execute on function public.set_not_for_sale(uuid, uuid, boolean) to service_role;
grant execute on function public.bids_at_risk(uuid) to service_role;
grant execute on function public.player_state(uuid) to service_role;

-- NOTHING IS DELETED BY THIS FILE, and no existing row is changed: the
-- column arrives false everywhere, the table arrives empty, and every
-- trigger only acts on a change made after it is installed.
