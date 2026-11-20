/**
 * Tactix FM — 110: a player can be borrowed
 *
 * Approved by Ola, 19 November 2026. The whole rule set is written out in
 * PLAYER-LOANS.md at the root of the repository; this file is its database
 * half. NOT APPLIED TO PRODUCTION.
 *
 * TWO IDEAS AND NOTHING ELSE.
 *
 *   players.club_id keeps its single meaning -- WHERE HE PLAYS. Every squad,
 *   lineup, match, discipline, cover, readiness and market reader goes on
 *   reading it and not one of them changes.
 *
 *   players.owner_club_id says WHO HE BELONGS TO, and is null for a man at
 *   his own club.
 *
 * WHY owner_club_id HAS NO ON-DELETE ACTION. It copies players_club_id_fkey,
 * which is also plain NO ACTION, so deleting a club while a player row points
 * at it fails. That is the rule "block deletion if loans are unresolved": a
 * parent club with a loan still open cannot be removed, and the rollover
 * stops loudly rather than losing a player. The two alternatives were
 * rejected on evidence. `cascade` -- the style of
 * players_academy_club_id_fkey -- would delete a borrowed player mid-week at
 * the borrowing club. `set null` would silently make him the borrower's
 * permanent property, which is the one outcome Ola ruled out.
 *
 * WHY EVERY EXISTING FUNCTION IS SPLICED AND NOT REPLACED. `create or
 * replace` on a body that production holds and this repository does not is
 * how 086 cut every manager's coins. apply_rollover is hand-edited;
 * sell_player is 032 plus 033's substitution; set_lineup and restore_lineups
 * match no text in this repository at all. So each change below reads the
 * INSTALLED definition, asserts its anchor appears exactly once, replaces
 * that one occurrence and puts the body back. A missing or doubled anchor
 * fails the migration and changes nothing. Each splice also carries its own
 * marker comment, so the migration is idempotent one splice at a time.
 */

-- ==================================================================== 1
-- WHERE HE PLAYS, AND WHO HE BELONGS TO

alter table public.players
  add column if not exists owner_club_id uuid references public.clubs(id),
  add column if not exists loan_until    timestamptz;

create index if not exists players_owner_club_id_idx
  on public.players (owner_club_id) where owner_club_id is not null;

comment on column public.players.owner_club_id is
  'The club that owns him while he is on loan elsewhere; null when he is at '
  'his own club. No ON DELETE action on purpose: it blocks deleting a club '
  'with a loan still open.';


-- ==================================================================== 2
-- THE AGREEMENT, AND THE HISTORY THAT OUTLIVES BOTH CLUBS
/**
 * NOT A SECOND USE OF `offers`. Seven deployed functions read that table --
 * respond_offer, complete_offer, expire_offers, offers_left, decide_offer_ai,
 * ai_offers_round, judge_swap_offer -- and three triggers fire on it.
 * notify_offer_sent has no WHEN clause and its wording hardcoded, so every
 * loan proposal would tell the other manager "A club have bid 0 coins for
 * him". offers_not_for_sale would raise or silently drop the row, and
 * offer_dies_with_the_window would rewrite expires_at. Loans in `offers`
 * means a `kind <> 'loan'` filter in all seven, across the one path the
 * whole game turns on.
 *
 * THE KEYS ARE `set null` AND THE NAMES ARE TEXT, which is the opposite
 * choice from owner_club_id above, and deliberately so. The live guard
 * belongs on players, where a pointer blocks a deletion. The history belongs
 * here, where a deleted club must not block anything and must not take the
 * record with it -- so name_the_loan copies both club names and the player's
 * name in before insert, exactly as name_the_transfer has always done.
 */
create table if not exists public.loans (
  id uuid primary key default gen_random_uuid(),
  player_id      uuid references public.players(id) on delete set null,
  owner_club_id  uuid references public.clubs(id)   on delete set null,
  borrow_club_id uuid references public.clubs(id)   on delete set null,
  season_id      uuid references public.seasons(id) on delete set null,
  fee integer not null default 0 check (fee >= 0),
  status text not null default 'pending'
    check (status in ('pending','accepted','refused','withdrawn','expired','returned')),
  player_name      text,
  owner_club_name  text,
  borrow_club_name text,
  proposed_at timestamptz not null default now(),
  expires_at  timestamptz not null,
  decided_at  timestamptz,
  returned_at timestamptz
);

/**
 * TWO ACTIVE EACH WAY is enforced in propose_loan and answer_loan by counting
 * players, which is the live truth. This index is the narrower promise that
 * the same man cannot be on two loans at once whatever races.
 */
create unique index if not exists loans_one_live_per_player
  on public.loans (player_id)
  where status = 'accepted' and returned_at is null;

/**
 * ONE AGREEMENT PER PAIR PER SEASON, IN EITHER DIRECTION.
 *
 * least/greatest is what makes it direction-blind: A lending to B and B
 * lending to A are the same pair, which is what Ola asked for. And
 * 'returned' is inside the predicate on purpose -- an early return must not
 * hand the pair a fresh allowance.
 */
create unique index if not exists loans_one_per_pair_per_season
  on public.loans (
    least(owner_club_id, borrow_club_id),
    greatest(owner_club_id, borrow_club_id),
    season_id)
  where status in ('accepted','returned');

create index if not exists loans_live_by_club_idx
  on public.loans (borrow_club_id, owner_club_id)
  where status = 'accepted' and returned_at is null;

create index if not exists loans_pending_idx
  on public.loans (status, expires_at) where status = 'pending';

create or replace function public.name_the_loan()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  if new.player_name is null and new.player_id is not null then
    select name into new.player_name from players where id = new.player_id;
  end if;
  if new.owner_club_name is null and new.owner_club_id is not null then
    select name into new.owner_club_name from clubs where id = new.owner_club_id;
  end if;
  if new.borrow_club_name is null and new.borrow_club_id is not null then
    select name into new.borrow_club_name from clubs where id = new.borrow_club_id;
  end if;
  return new;
end;
$function$;

drop trigger if exists name_the_loan on public.loans;
create trigger name_the_loan
  before insert on public.loans
  for each row execute function public.name_the_loan();

alter table public.loans enable row level security;
revoke all on table public.loans from public, anon, authenticated;
grant all on table public.loans to service_role;


-- ==================================================================== 3
-- THE GUARD THAT DOES NOT CARE WHICH FUNCTION IS ASKING
/**
 * Every explicit refusal added further down is a readable error message. THIS
 * is the safety.
 *
 * The paths it closes, each read off the deployed body rather than guessed:
 *
 *   sell_player        its only ownership test is `club_id = v_club.id`, so a
 *                      BORROWER COULD SELL SOMEONE ELSE'S PLAYER into the
 *                      free-agent pool and keep the coins
 *   complete_offer     sell him, or use him as the swap man
 *   make_offer         offer him for sale
 *   decide_offer_ai,   the same through the AI routes -- AND THE FIRST TWO
 *   ai_offers_round    HAVE NO SOURCE IN THIS REPOSITORY AT ALL, so no
 *                      amount of editing functions could have covered them
 *   replace_squad      `delete from players where club_id = p_club_id` would
 *                      delete him outright, taking his transfers and
 *                      shortlists rows with him through their cascades
 *   apply_rollover     the same delete, for a club being removed
 *
 * `update of club_id, owner_club_id` covers both halves of a gift: moving him
 * without permission, and quietly dropping the ownership that says he is
 * someone else's.
 */
create or replace function public.players_on_loan_guard()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  /**
   * The loan functions announce themselves for ONE STATEMENT and close the
   * announcement again immediately afterwards.
   *
   * It was transaction-local at first, and sim/loans.ts caught what that
   * costs: once answer_loan had run, every later statement in the same
   * transaction could move or delete a borrowed player, because the setting
   * was still 'on'. A hand-written `update players set club_id` in the same
   * transaction went through. So the window is one statement wide, and the
   * `off` after each protected statement is load-bearing rather than tidy.
   */
  if coalesce(current_setting('tactix.loan_move', true), '') = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  raise exception 'ON_LOAN';
end;
$function$;

drop trigger if exists players_on_loan_guard on public.players;
create trigger players_on_loan_guard
  before update of club_id, owner_club_id or delete on public.players
  for each row when (old.owner_club_id is not null)
  execute function public.players_on_loan_guard();


-- ==================================================================== 4
-- THE TWO COUNTS, AND THE CAP
/**
 * squad_load  everyone the club must find a place for: the men AT the club,
 *             borrowed men included, PLUS its own men who are away.
 * playable    the men who can be fielded next week and cannot be taken away.
 *
 * A loan out leaves squad_load UNCHANGED -- he leaves the first count and
 * enters the second -- and a return leaves it unchanged the other way. So
 * lending frees no place, and a return can never breach the ceiling because
 * the ceiling counted him the whole time. The reserved place is arithmetic,
 * not a mechanism, and the return needs no exception.
 */
create or replace function public.squad_load(p_club uuid)
returns integer language sql stable set search_path to 'public' as $function$
  select (select count(*) from players where club_id = p_club)::integer
       + (select count(*) from players where owner_club_id = p_club)::integer
$function$;

create or replace function public.playable(p_club uuid)
returns integer language sql stable set search_path to 'public' as $function$
  select count(*)::integer from players
   where club_id = p_club and owner_club_id is null
$function$;

/**
 * THE FEE CEILING: the lower of a quarter of his value and 25,000 coins,
 * rounded DOWN to the nearest 500 as approved.
 *
 * The quarter keeps a loan from ever costing near what buying him costs. The
 * flat 25,000 is what closes the funnel at the top: a 90-rated player would
 * otherwise carry a legitimate 125,000-coin fee, and cross-tier loans are
 * approved, so that is an Elite manager moving 125,000 coins to a Bronze
 * friend for a week of a player he gets back anyway.
 */
create or replace function public.loan_fee_cap(p_rating integer, p_age integer)
returns integer language sql immutable set search_path to 'public' as $function$
  select least(
    (floor(public.player_price(p_rating, p_age) * 0.25 / 500) * 500)::integer,
    25000)
$function$;

/**
 * WHEN HE COMES HOME: 22:00 WAT on the season's last Sunday, the same instant
 * lib/rolloverGate.ts computes for the dashboard and the academy page.
 *
 * NOT seasons.end_date, which is only almost the Sunday -- season 14 ends
 * 2026-11-22T23:59Z, which is 00:59 WAT on MONDAY. The whole reason
 * rolloverGate.ts exists is that reading end_date as the boundary is a day
 * and three hours wrong, and sim/loan-gate.ts checks this function against
 * that one rather than trusting two copies of the arithmetic to agree.
 *
 * Worked in naive UTC on purpose: `at time zone 'UTC'` turns the timestamptz
 * into a wall clock, so date_trunc and extract cannot be changed by whatever
 * TimeZone the session happens to carry.
 */
create or replace function public.rollover_gate_at(p_end timestamptz)
returns timestamptz language sql immutable set search_path to 'public' as $function$
  select case when p_end is null then null else
    ((date_trunc('day', (p_end at time zone 'UTC') + interval '1 hour')
       - (extract(dow from (p_end at time zone 'UTC') + interval '1 hour')::integer
          * interval '1 day')
       + interval '22 hours'
       - interval '1 hour') at time zone 'UTC')
  end
$function$;

create or replace function public.loan_returns_at()
returns timestamptz language sql stable set search_path to 'public' as $function$
  select public.rollover_gate_at((select end_date from seasons where is_active limit 1))
$function$;


-- ==================================================================== 4b
-- THE LOCK ORDER, WRITTEN DOWN ONCE AND TAKEN BY ONE FUNCTION
/**
 * EVERY PATH THAT MOVES A PLAYER BETWEEN CLUBS CALLS THIS FIRST, with every
 * club it is about to touch. Nothing else takes these locks, so the order
 * cannot drift out of step between functions:
 *
 *     1. the MATCH rows of those clubs, ascending by id
 *     2. the CLUB rows, ascending by id
 *
 * and after that each path takes its own deal row (an offer or a loan) and
 * then the players. Purses are not in the order at all, because no path
 * reads a balance and then writes it: every debit here is conditional, the
 * way buy_player has always done it, so two spenders cannot both pass.
 *
 * WHY MATCHES BEFORE CLUBS, and not the other way round. Because
 * replace_squad has done it in that order since chat 59, and it is the one
 * destructive path that fires mid-week. Had the loan functions taken the
 * clubs first and the matches second, a takeover and an acceptance running
 * together would have held one lock each and waited for the other for ever.
 * The existing order wins; the new code falls in behind it.
 *
 * WHY 'scheduled' IS IN THE LIST, which looks like far too much to lock.
 * Because a kickoff is
 *
 *     update matches set status = 'in_progress' where id = ? and status = 'scheduled'
 *
 * in lib/playMatch.ts -- one atomic claim on a row that is still SCHEDULED.
 * Locking only the live rows would be reading a status nobody is holding:
 * the claim would slip in immediately afterwards and the engine would then
 * read an eleven that a return had already emptied. Holding the scheduled
 * row is what makes the two coordinate -- whoever arrives first wins and the
 * other sees the committed answer. The rows are held for the length of one
 * short transaction, and a kickoff's own claim commits at once, so neither
 * waits on the other for long.
 *
 * It is a LOCK AND NOT A CHECK. Nothing here refuses anything, so adding the
 * call to a path changes no manager's experience of it -- which is why it
 * could be put into complete_offer without altering what completes.
 */
create or replace function public.loan_lock(p_clubs uuid[])
returns void language plpgsql set search_path to 'public' as $function$
declare v_id uuid;
begin
  for v_id in
    select m.id from matches m
     where (m.home_club_id = any(p_clubs) or m.away_club_id = any(p_clubs))
       and m.status in ('scheduled', 'live', 'in_progress')
     order by m.id
  loop
    perform 1 from matches where id = v_id for update;
  end loop;

  for v_id in
    select c.id from clubs c where c.id = any(p_clubs) order by c.id
  loop
    perform 1 from clubs where id = v_id for update;
  end loop;
end;
$function$;

/**
 * IS EITHER OF THEM PLAYING? Asked only ever AFTER loan_lock, so a kickoff
 * that was in flight has committed by the time this statement takes its
 * snapshot. Read before the lock it is the same unlocked guess
 * complete_offer has always made.
 *
 * 'live' is the engine's status; 'in_progress' is the moment between the
 * claim and the save, which is just as much men on a pitch. replace_squad
 * counts both, and so does this.
 */
create or replace function public.loan_match_in_play(p_clubs uuid[])
returns boolean language sql stable set search_path to 'public' as $function$
  select exists (
    select 1 from matches
     where status in ('live', 'in_progress')
       and (home_club_id = any(p_clubs) or away_club_id = any(p_clubs)))
$function$;


-- ==================================================================== 5
-- HE GOES HOME, AND NOTHING MAY BLOCK IT
/**
 * ONE PLACE, called by the borrower handing him back, by the rollover, and by
 * replace_squad when a club is rebuilt around him. A return is involuntary,
 * so it checks nothing about SIZE: no squad minimum, no squad ceiling, no
 * window, no keeper count. It cannot need to -- squad_load counted him at his
 * parent throughout, so coming home cannot breach anything.
 *
 * IT DOES CHECK ONE THING, AND IT CHECKS IT FOR BOTH CLUBS. A return takes a
 * man off one pitch and puts him on another club's books, and the engine
 * reads the eleven out of the players table every time it advances a match.
 * So neither club may be playing -- not the borrower he is leaving, and not
 * the PARENT he is going back to, which is the case the first version missed
 * entirely: a parent in the middle of a match while the borrower rebuilds his
 * squad would have had a man appear in his squad mid-game and, if the return
 * promoted someone out of the borrower's bench, a side changed under a live
 * match at the other end too.
 *
 * AND IT IS CHECKED UNDER THE LOCK, not read and hoped for. loan_lock holds
 * the match rows of both clubs -- including the SCHEDULED ones, because the
 * kickoff claim in lib/playMatch.ts is an update of a scheduled row -- so a
 * kickoff racing a return is decided by whichever gets there first instead of
 * by luck. If the return wins, the kickoff waits and then reads the squad the
 * return left. If the kickoff wins, the return sees 'in_progress' and says so.
 *
 * THIS IS THE ONE CHECK ON THE PATH, so every caller inherits it: the
 * borrower handing him back, replace_squad, and the rollover sweep. At the
 * rollover nothing can legitimately be in play -- rolloverRun only reaches
 * this after the drain -- so a refusal there is a loud failure of the whole
 * rollover and not a stranded player: he stays on loan, and the season has
 * not turned.
 *
 * IDEMPOTENT. A loan already closed answers `already` instead of raising, so
 * a retried rollover tick costs one query and changes nothing.
 *
 * AND THE BORROWING CLUB DOES NOT GO DOWN TO TEN. Exactly what
 * complete_offer does when it sells a man out of the eleven: promote from the
 * bench, preferring his own line, skipping the injured and skipping anyone
 * else's borrowed player.
 */
create or replace function public.loan_close(p_loan uuid, p_reason text)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_l      loans%rowtype;
  v_p      players%rowtype;
  v_season uuid;
  v_role   text;
begin
  /**
   * The pair, read WITHOUT a lock, only to find out which clubs to lock --
   * the same shape answer_loan uses, and for the same reason: the locks have
   * to be taken in the stated order before the row that names them can be
   * trusted, so the row is read twice and the second read is the one that
   * counts.
   */
  select * into v_l from loans where id = p_loan;
  if not found then raise exception 'NO_LOAN'; end if;
  if v_l.status <> 'accepted' or v_l.returned_at is not null then
    return jsonb_build_object('ok', true, 'already', true, 'loan', p_loan);
  end if;

  perform loan_lock(array[v_l.owner_club_id, v_l.borrow_club_id]);
  if loan_match_in_play(array[v_l.owner_club_id, v_l.borrow_club_id]) then
    raise exception 'MATCH_IN_PLAY';
  end if;

  select * into v_l from loans where id = p_loan for update;
  if not found then raise exception 'NO_LOAN'; end if;

  if v_l.status <> 'accepted' or v_l.returned_at is not null then
    return jsonb_build_object('ok', true, 'already', true, 'loan', p_loan);
  end if;

  select * into v_p from players where id = v_l.player_id for update;
  if not found then
    -- he no longer exists; close the record so the history keeps the names
    update loans set status = 'returned', returned_at = now() where id = p_loan;
    return jsonb_build_object('ok', true, 'loan', p_loan, 'player_gone', true);
  end if;

  if v_l.owner_club_id is null then
    -- cannot happen while the loan is live: the foreign key on
    -- players.owner_club_id blocks deleting the owner. Said out loud rather
    -- than stranding him at the borrowing club.
    raise exception 'NO_OWNER_TO_RETURN_TO';
  end if;

  v_role := coalesce(v_p.squad_role, 'Reserve');

  perform set_config('tactix.loan_move', 'on', true);
  update players
     set club_id = v_l.owner_club_id,
         owner_club_id = null,
         loan_until = null,
         squad_role = 'Reserve',
         plays = null,
         push = 0,
         training_focus = false
   where id = v_p.id;
  perform set_config('tactix.loan_move', 'off', true);

  if v_role = 'Starting XI' then
    update players set squad_role = 'Starting XI'
     where id = (
       select id from players
        where club_id = v_l.borrow_club_id
          and squad_role = 'Bench'
          and coalesce(injured_for, 0) = 0
          and owner_club_id is null
        order by case when position_line(position) = position_line(v_p.position)
                      then 0 else 1 end,
                 overall_rating desc
        limit 1);
  end if;

  select id into v_season from seasons where is_active limit 1;
  insert into transfers (player_id, from_club_id, to_club_id, price,
                         transfer_type, status, season_id, created_at)
  values (v_p.id, v_l.borrow_club_id, v_l.owner_club_id, 0,
          'loan_return', 'completed', v_season, now());

  update loans set status = 'returned', returned_at = now() where id = p_loan;

  insert into notifications (club_id, kind, title, body, href, subject_id)
  select c.id, 'loan_returned', 'Loan over',
         coalesce(v_p.name, 'A player') || ' is back at ' ||
           coalesce(v_l.owner_club_name, 'his club') || '.',
         '/loans', p_loan
    from clubs c
   where c.id in (v_l.owner_club_id, v_l.borrow_club_id)
     and c.claimed_by is not null
  on conflict do nothing;

  return jsonb_build_object('ok', true, 'loan', p_loan, 'player', v_p.name,
                            'home', v_l.owner_club_name, 'reason', p_reason);
end;
$function$;


-- ==================================================================== 6
-- PROPOSING ONE
create or replace function public.propose_loan(
  p_manager uuid,
  p_player  uuid,
  p_fee     integer
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_borrow clubs%rowtype;
  v_owner  clubs%rowtype;
  v_p      players%rowtype;
  v_season uuid;
  v_cap    integer;
  v_coins  integer;
  v_id     uuid;
  v_until  timestamptz;
begin
  if not transfer_window_open() then raise exception 'WINDOW_SHUT'; end if;

  select * into v_borrow from clubs where claimed_by = p_manager;
  if not found then raise exception 'NO_CLUB'; end if;

  select * into v_p from players where id = p_player for update;
  if not found then raise exception 'NO_PLAYER'; end if;
  if v_p.academy_club_id is not null then raise exception 'NOT_A_SENIOR'; end if;
  if v_p.club_id is null then raise exception 'NOT_AT_A_CLUB'; end if;
  if v_p.club_id = v_borrow.id then raise exception 'ALREADY_YOURS'; end if;
  if v_p.owner_club_id is not null then raise exception 'ON_LOAN'; end if;
  if coalesce(v_p.not_for_sale, false) then raise exception 'NOT_FOR_SALE'; end if;
  if coalesce(v_p.squad_role, '') = 'Retired' or v_p.retired_at is not null then
    raise exception 'GONE';
  end if;

  select * into v_owner from clubs where id = v_p.club_id;
  -- human clubs only, both sides. decide_offer_ai and ai_offers_round have no
  -- source in this repository, so a computer club cannot be taught to answer.
  if v_owner.claimed_by is null then raise exception 'NOT_MANAGED'; end if;

  if p_fee is null or p_fee < 0 then raise exception 'BAD_FEE'; end if;
  -- the resale hold is not bypassed: the game already values a no_fee player
  -- at nothing, so he may be borrowed for nothing and not for coins
  if coalesce(v_p.no_fee, false) and p_fee <> 0 then raise exception 'NO_FEE_PLAYER'; end if;
  v_cap := loan_fee_cap(v_p.overall_rating, v_p.age);
  if p_fee > v_cap then raise exception 'FEE_TOO_HIGH'; end if;
  if p_fee > 0 then
    select coalesce(coins, 0) into v_coins from managers where id = p_manager;
    if v_coins < p_fee then raise exception 'NOT_ENOUGH_COINS'; end if;
  end if;

  if (select count(*) from players where club_id = v_borrow.id
       and owner_club_id is not null) >= 2 then raise exception 'BORROW_FULL'; end if;
  if (select count(*) from players
       where owner_club_id = v_owner.id) >= 2 then raise exception 'LEND_FULL'; end if;

  select id into v_season from seasons where is_active limit 1;
  if exists (
    select 1 from loans
     where season_id = v_season
       and status in ('accepted','returned')
       and least(owner_club_id, borrow_club_id) = least(v_owner.id, v_borrow.id)
       and greatest(owner_club_id, borrow_club_id) = greatest(v_owner.id, v_borrow.id)
  ) then raise exception 'PAIR_USED'; end if;

  if squad_load(v_borrow.id) >= 28 then raise exception 'SQUAD_FULL'; end if;
  if playable(v_owner.id) - 1 < 18 then raise exception 'SQUAD_TOO_SMALL'; end if;
  if v_p.position = 'GK' and (
       select count(*) from players
        where club_id = v_owner.id and owner_club_id is null
          and position = 'GK' and id <> v_p.id) < 2
  then raise exception 'KEEPERS_NEEDED'; end if;

  if exists (
    select 1 from matches
     where status in ('live','in_progress')
       and (home_club_id in (v_borrow.id, v_owner.id)
            or away_club_id in (v_borrow.id, v_owner.id))
  ) then raise exception 'MATCH_IN_PLAY'; end if;

  if exists (
    select 1 from loans
     where player_id = p_player and borrow_club_id = v_borrow.id
       and status = 'pending' and expires_at > now()
  ) then raise exception 'ALREADY_PROPOSED'; end if;

  -- a proposal cannot outlive the window it was made in, the same rule
  -- offer_dies_with_the_window applies to a bid
  insert into loans (player_id, owner_club_id, borrow_club_id, season_id, fee, expires_at)
  values (p_player, v_owner.id, v_borrow.id, v_season, p_fee,
          least(now() + interval '24 hours', transfer_window_closes_at()))
  returning id into v_id;

  v_until := loan_returns_at();

  insert into notifications (club_id, kind, title, body, href, subject_id)
  values (v_owner.id, 'loan_proposed', 'Loan request',
          coalesce(v_borrow.name, 'A club') || ' want to borrow ' ||
            coalesce(v_p.name, 'one of your players') ||
            case when p_fee > 0
                 then ' for ' || to_char(p_fee, 'FM999G999G999') || ' coins'
                 else ' for nothing' end ||
            ', until the season ends.',
          '/loans', v_id)
  on conflict do nothing;

  return jsonb_build_object('ok', true, 'id', v_id, 'fee', p_fee, 'cap', v_cap,
                            'returnsAt', v_until, 'owner', v_owner.name);
end;
$function$;


-- ==================================================================== 7
-- ANSWERING ONE
/**
 * THE ONE PLACE A LOAN BEGINS, so every check that matters is here and under
 * the lock -- the proposal's own checks are for a readable error hours
 * earlier, exactly as make_offer checks coins that complete_offer checks
 * again.
 *
 * THE LOCKS COME FROM loan_lock AND NOWHERE ELSE -- the match rows of both
 * clubs, then both club rows, both ascending -- and then this function takes
 * the loans row and the player. complete_offer now calls the same function
 * with the same two clubs, which is the whole of the fix for a purchase and
 * an acceptance racing for the last place in a squad: before, this one locked
 * the clubs and that one locked only the offer, so the two read the same count
 * of 27 and both landed.
 *
 * THE ROW IS READ TWICE ON PURPOSE. The locks have to be taken before the row
 * that names which clubs they are can be believed, so the first read is
 * unlocked and only chooses the locks, and the second -- FOR UPDATE, after
 * them -- is the one every decision is made from. If the pair changed in
 * between, LOAN_CHANGED rather than a decision made on the wrong rows.
 */
create or replace function public.answer_loan(
  p_manager uuid,
  p_loan    uuid,
  p_action  text
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_l      loans%rowtype;
  v_owner  clubs%rowtype;
  v_borrow clubs%rowtype;
  v_p      players%rowtype;
  v_mine   clubs%rowtype;
  v_season uuid;
  v_coins  integer;
  v_cap    integer;
  v_until  timestamptz;
  v_first  uuid;
  v_second uuid;
begin
  select * into v_mine from clubs where claimed_by = p_manager;
  if not found then raise exception 'NO_CLUB'; end if;

  -- read first, WITHOUT a lock, only to find out which clubs are involved
  select * into v_l from loans where id = p_loan;
  if not found then raise exception 'NO_LOAN'; end if;
  if v_l.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;

  if p_action = 'accept' then
    -- the matches and then the clubs, through the one function that states
    -- the order, before the loans row and before any count
    v_first  := least(v_l.owner_club_id, v_l.borrow_club_id);
    v_second := greatest(v_l.owner_club_id, v_l.borrow_club_id);
    perform loan_lock(array[v_first, v_second]);
  end if;

  -- now the row itself, and everything decided again from what it really says
  select * into v_l from loans where id = p_loan for update;
  if not found then raise exception 'NO_LOAN'; end if;
  if v_l.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  if v_l.expires_at <= now() then raise exception 'LOAN_EXPIRED'; end if;

  if p_action = 'withdraw' then
    if v_l.borrow_club_id is distinct from v_mine.id then raise exception 'NOT_YOURS'; end if;
    update loans set status = 'withdrawn', decided_at = now() where id = p_loan;
    return jsonb_build_object('ok', true, 'status', 'withdrawn');
  end if;

  if v_l.owner_club_id is distinct from v_mine.id then raise exception 'NOT_YOURS'; end if;

  if p_action = 'refuse' then
    update loans set status = 'refused', decided_at = now() where id = p_loan;
    insert into notifications (club_id, kind, title, body, href, subject_id)
    select v_l.borrow_club_id, 'loan_refused', 'Loan turned down',
           coalesce(v_l.owner_club_name, 'They') || ' will not lend you ' ||
             coalesce(v_l.player_name, 'him') || '.',
           '/loans', p_loan
     where exists (select 1 from clubs where id = v_l.borrow_club_id and claimed_by is not null)
    on conflict do nothing;
    return jsonb_build_object('ok', true, 'status', 'refused');
  end if;

  if p_action <> 'accept' then raise exception 'BAD_ACTION'; end if;

  -- the clubs were locked above, before this row was; re-derive the pair from
  -- the locked row rather than trusting the unlocked read that chose them
  if v_first is distinct from least(v_l.owner_club_id, v_l.borrow_club_id)
     or v_second is distinct from greatest(v_l.owner_club_id, v_l.borrow_club_id) then
    raise exception 'LOAN_CHANGED';
  end if;

  select * into v_owner  from clubs where id = v_l.owner_club_id;
  select * into v_borrow from clubs where id = v_l.borrow_club_id;
  if v_owner.claimed_by is null or v_borrow.claimed_by is null then
    raise exception 'NOT_MANAGED';
  end if;

  select * into v_p from players where id = v_l.player_id for update;
  if not found then raise exception 'NO_PLAYER'; end if;
  if v_p.club_id is distinct from v_owner.id then raise exception 'ALREADY_GONE'; end if;
  if v_p.owner_club_id is not null then raise exception 'ON_LOAN'; end if;
  if coalesce(v_p.not_for_sale, false) then raise exception 'NOT_FOR_SALE'; end if;
  -- a voluntary disposal does not quietly rearrange the eleven, which is what
  -- sell_player decided with IN_XI. The owner takes him out first.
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

  -- he arrives at the borrowing club, so that squad grows by one
  if squad_load(v_borrow.id) >= 28 then raise exception 'SQUAD_FULL'; end if;
  -- and the lender must still be able to field a side without him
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
   * THE FEE, REVALIDATED. The cap moves with his rating and his age, and the
   * balance moves with everything the borrowing manager has bought since he
   * asked.
   *
   * AND THE DEBIT IS THE CONDITION, not something checked beforehand. This
   * used to read the balance, compare it, and then subtract -- three
   * statements, and the first two answer about a balance nobody is holding.
   * A purchase completing in another connection between the read and the
   * subtraction took the same coins, and both went through: 1,000 coins paid
   * for a 1,000-coin signing and a 1,000-coin loan fee, ending at -1,000.
   *
   * buy_player has done it the right way since it was written:
   *
   *     update managers set coins = coins - v_price
   *      where id = p_manager and coins >= v_price;
   *     if not found then raise exception 'NOT_ENOUGH_COINS'; end if;
   *
   * One statement. Postgres takes the row lock, re-evaluates `coins >= fee`
   * against the committed value, and matches nothing if the money has gone --
   * so whatever order two spenders interleave in, the second one finds the
   * balance it is actually spending. Copied here verbatim in shape, including
   * the error code, so nothing a manager sees changes.
   *
   * It is a plain `update ... where`, so it needs no place in the lock order:
   * no path reads a purse and later writes it.
   */
  if coalesce(v_p.no_fee, false) and v_l.fee <> 0 then raise exception 'NO_FEE_PLAYER'; end if;
  v_cap := loan_fee_cap(v_p.overall_rating, v_p.age);
  if v_l.fee > v_cap then raise exception 'FEE_TOO_HIGH'; end if;
  if v_l.fee > 0 then
    update managers set coins = coalesce(coins, 0) - v_l.fee
     where id = v_borrow.claimed_by and coalesce(coins, 0) >= v_l.fee
    returning coins into v_coins;
    if not found then raise exception 'NOT_ENOUGH_COINS'; end if;
    update managers set coins = coalesce(coins, 0) + v_l.fee where id = v_owner.claimed_by;
  end if;

  v_until := loan_returns_at();

  /**
   * He has no owner yet, so this write does not need the announcement to get
   * past the guard -- the trigger's WHEN clause only fires on a row that is
   * ALREADY on loan. It is made anyway and closed again at once, so that the
   * one statement that creates a loan is as narrow as the ones that end it.
   */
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

  -- any bid for him is off, exactly as complete_offer ends the others
  update offers set status = 'expired', decided_at = now()
   where (player_id = v_p.id or swap_player_id = v_p.id)
     and status in ('pending','countered');

  -- and every other proposal for him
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
$function$;


-- ==================================================================== 8
-- HANDING HIM BACK EARLY, AND THE SWEEPS
/**
 * ONLY THE BORROWER, and there is no recall: the owner cannot take him back
 * before the season turns. No refund either, and the acceptance notice says
 * so in those words before a manager agrees to anything.
 */
create or replace function public.return_loan_early(p_manager uuid, p_loan uuid)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_l    loans%rowtype;
  v_mine clubs%rowtype;
begin
  select * into v_mine from clubs where claimed_by = p_manager;
  if not found then raise exception 'NO_CLUB'; end if;

  select * into v_l from loans where id = p_loan;
  if not found then raise exception 'NO_LOAN'; end if;
  if v_l.borrow_club_id is distinct from v_mine.id then raise exception 'NOT_YOURS'; end if;
  if v_l.status <> 'accepted' or v_l.returned_at is not null then
    raise exception 'ALREADY_DECIDED';
  end if;

  /**
   * No match check here any more. It used to be an unlocked `exists` read at
   * exactly this point, which answers about a moment that has already passed:
   * a kickoff claimed between this statement and the write got through. The
   * check now lives inside loan_close, under loan_lock, where it covers this
   * path, replace_squad and the rollover sweep at once instead of only this
   * one. MATCH_IN_PLAY still comes back to the caller unchanged.
   */
  return loan_close(p_loan, 'handed back early');
end;
$function$;

/**
 * EVERY LOAN HOME, BEFORE ANYTHING ELSE AT THE ROLLOVER.
 *
 * Called from lib/rolloverRun.ts immediately before apply_rollover, which is
 * the only point where every match of the season is complete, the drain has
 * finished and nothing has been deleted yet. Idempotent, so a retried tick
 * costs one query.
 *
 * It takes no season argument on purpose: the live truth is
 * players.owner_club_id, and a loan row that disagreed with it would be
 * skipped by anything keyed on the season.
 */
create or replace function public.return_loans_at_rollover()
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_n integer := 0;
  v_r record;
begin
  for v_r in
    select id from loans
     where status = 'accepted' and returned_at is null
     order by id
  loop
    perform loan_close(v_r.id, 'season over');
    v_n := v_n + 1;
  end loop;

  -- the belt: a player carrying an owner with no loan row to close would
  -- block the club deletions further down apply_rollover, so say so here
  if exists (select 1 from players where owner_club_id is not null) then
    raise exception 'LOANS_STILL_OPEN';
  end if;

  return jsonb_build_object('ok', true, 'returned', v_n);
end;
$function$;

create or replace function public.expire_loans()
returns integer language plpgsql set search_path to 'public' as $function$
declare v_n integer;
begin
  with gone as (
    update loans set status = 'expired', decided_at = now()
     where status = 'pending' and expires_at <= now()
    returning 1
  )
  select count(*) into v_n from gone;
  return coalesce(v_n, 0);
end;
$function$;

revoke all on function public.loan_close(uuid, text) from public, anon, authenticated;
revoke all on function public.propose_loan(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.answer_loan(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.return_loan_early(uuid, uuid) from public, anon, authenticated;
revoke all on function public.return_loans_at_rollover() from public, anon, authenticated;
revoke all on function public.expire_loans() from public, anon, authenticated;
revoke all on function public.squad_load(uuid) from public, anon, authenticated;
revoke all on function public.playable(uuid) from public, anon, authenticated;
revoke all on function public.loan_fee_cap(integer, integer) from public, anon, authenticated;
revoke all on function public.rollover_gate_at(timestamptz) from public, anon, authenticated;
revoke all on function public.loan_returns_at() from public, anon, authenticated;
revoke all on function public.loan_lock(uuid[]) from public, anon, authenticated;
revoke all on function public.loan_match_in_play(uuid[]) from public, anon, authenticated;

grant execute on function public.loan_close(uuid, text) to service_role;
grant execute on function public.propose_loan(uuid, uuid, integer) to service_role;
grant execute on function public.answer_loan(uuid, uuid, text) to service_role;
grant execute on function public.return_loan_early(uuid, uuid) to service_role;
grant execute on function public.return_loans_at_rollover() to service_role;
grant execute on function public.expire_loans() to service_role;
grant execute on function public.squad_load(uuid) to service_role;
grant execute on function public.playable(uuid) to service_role;
grant execute on function public.loan_fee_cap(integer, integer) to service_role;
grant execute on function public.rollover_gate_at(timestamptz) to service_role;
grant execute on function public.loan_returns_at() to service_role;
grant execute on function public.loan_lock(uuid[]) to service_role;
grant execute on function public.loan_match_in_play(uuid[]) to service_role;


-- ==================================================================== 9
-- THE SPLICES
/**
 * one_def refuses to guess which function is meant, and splice_once refuses
 * to change a body whose anchor is missing or doubled. Each splice carries
 * its own marker comment, so running this migration twice is a no-op one
 * splice at a time rather than all-or-nothing.
 *
 * Both helpers are dropped at the end of the file.
 */
create or replace function public.one_def(p_name text)
returns text language plpgsql as $function$
declare v text; n integer;
begin
  select count(*) into n from pg_proc p
    join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.proname = p_name;
  if n <> 1 then
    raise exception '110: expected exactly one public.%, found %', p_name, n;
  end if;
  select pg_get_functiondef(p.oid) into v from pg_proc p
    join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.proname = p_name;
  return v;
end;
$function$;

create or replace function public.splice_once(
  p_name text, p_find text, p_replace text, p_marker text
)
returns text language plpgsql as $function$
declare v text; n integer; m text;
begin
  v := public.one_def(p_name);
  /**
   * THE MARKER IS LOOKED FOR AS A WHOLE COMMENT, not as a substring, and
   * that is not tidiness.
   *
   * Every replacement below writes its marker as a block comment holding
   * nothing but the marker. The first version of this searched for the bare
   * marker instead, so splicing 110-17a into complete_offer put the text
   * 110-17a in the body -- and the NEXT splice, looking for 110-17, found
   * it inside 110-17a,
   * decided it had already run, and silently did nothing. The lock it was
   * supposed to install was simply absent, and the harness's own marker
   * check was fooled in exactly the same way, so it reported the splice
   * present. Two tests then failed for a reason that had nothing to do with
   * what they were testing.
   *
   * Searching for the delimited comment cannot be fooled by a longer marker
   * that starts with a shorter one.
   */
  m := '/* ' || p_marker || ' */';
  if position(m in v) > 0 then return p_name || ': already'; end if;
  n := (length(v) - length(replace(v, p_find, ''))) / length(p_find);
  if n <> 1 then
    raise exception '110: expected "%" exactly once in %, found %', p_find, p_name, n;
  end if;
  execute replace(v, p_find, p_replace);
  return p_name || ': spliced';
end;
$function$;

do $do$
declare r text;
begin

  /* ---- complete_offer: the single completion point every deal passes
          through, so this is where a borrowed man must not be sold ------- */

  /**
   * 110-17: THE LOCKS, AND THE RACE THEY CLOSE.
   *
   * complete_offer locked the offer row and then the player, and never the
   * buying club. answer_loan locks both clubs. Two different locks, so the
   * two paths did not see each other at all: with a squad of 27, an offer
   * being completed and a loan being accepted both read squad_load as 27,
   * both decided there was room, and both landed -- 29. Two purchases raced
   * the same way, because neither held anything the other wanted either.
   *
   * So it calls the same loan_lock, with the same two clubs, before it reads
   * anything. The offer row has to be read first to learn which clubs those
   * are, and that read is therefore UNLOCKED and used for nothing else: the
   * row is taken FOR UPDATE again afterwards, and OFFER_CHANGED if the pair
   * moved underneath. Exactly the shape answer_loan uses.
   *
   * loan_lock only locks. It refuses nothing, raises nothing and changes no
   * outcome of a deal that was going to complete, which is what makes it
   * safe to put on the live sale path.
   */
  r := public.splice_once('complete_offer',
    '  v_season  uuid;',
    '  v_season  uuid;
  v_lock_a  uuid; /* 110-17a */
  v_lock_b  uuid;',
    '110-17a');
  raise notice '%', r;

  r := public.splice_once('complete_offer',
    'select * into v_o from offers where id = p_offer for update;',
    '/* 110-17 */
  select from_club_id, to_club_id into v_lock_a, v_lock_b
    from offers where id = p_offer;
  if not found then raise exception ''NO_OFFER''; end if;
  perform loan_lock(array[v_lock_a, v_lock_b]);

  select * into v_o from offers where id = p_offer for update;
  if v_o.from_club_id is distinct from v_lock_a
     or v_o.to_club_id is distinct from v_lock_b then
    raise exception ''OFFER_CHANGED'';
  end if;',
    '110-17');
  raise notice '%', r;

  /**
   * 110-21: THE DOOR THE APP ACTUALLY USES.
   *
   * 110-17 put complete_offer on loan_lock, and complete_offer is NOT how a
   * sale begins. app/api/offers/route.ts calls `respond_offer`, whose fourth
   * line is
   *
   *     select * into v_o from offers where id = p_offer for update;
   *
   * and which only reaches complete_offer -- and therefore loan_lock --
   * several branches later, on `accept` or on `pay`. So the real path ran
   *
   *     offers -> matches -> clubs
   *
   * against answer_loan's matches -> clubs -> loans -> players -> offers,
   * because the last thing an acceptance does is expire every bid for the
   * man it has just lent. Opposite order, one cycle, and Postgres kills one
   * of them: on the bench it killed the LOAN, so the manager accepting a
   * loan request got "deadlock detected" and the bid went through instead.
   *
   * Reproduced in section AA of sim/loans.ts before this splice existed.
   * None of the direct complete_offer tests could show it, because none of
   * them ever takes the offer row before the clubs -- which is exactly what
   * the entry point does.
   *
   * SO THE LOCKS COME FIRST HERE TOO, by the same shape answer_loan and
   * complete_offer use: read the row unlocked to learn which clubs it is
   * about, take the locks in the stated order, then take the row FOR UPDATE
   * and check it still names the same two clubs.
   *
   * The `if not found then raise NO_OFFER` on the line below is left where
   * it is and still does its job: an offer that vanished between the two
   * reads leaves v_o null and is reported as missing rather than as changed.
   */
  r := public.splice_once('respond_offer',
    '  v_swapped boolean;',
    '  v_swapped boolean;
  v_lock_a  uuid; /* 110-21a */
  v_lock_b  uuid;',
    '110-21a');
  raise notice '%', r;

  r := public.splice_once('respond_offer',
    'select * into v_o from offers where id = p_offer for update;',
    '/* 110-21 */
  select from_club_id, to_club_id into v_lock_a, v_lock_b
    from offers where id = p_offer;
  if not found then raise exception ''NO_OFFER''; end if;
  perform loan_lock(array[v_lock_a, v_lock_b]);

  select * into v_o from offers where id = p_offer for update;
  if found and (v_o.from_club_id is distinct from v_lock_a
     or v_o.to_club_id is distinct from v_lock_b) then
    raise exception ''OFFER_CHANGED'';
  end if;',
    '110-21');
  raise notice '%', r;

  /**
   * 110-18 and 110-19: THE DEBIT BECOMES THE CONDITION.
   *
   * Both sides of the money here read the balance, compared it and then
   * subtracted -- three statements, and the first two answer about a balance
   * nobody is holding. So a loan fee and a purchase could take the same coins
   * and both go through, ending below zero. Fixing it only in answer_loan
   * would have proved nothing: whichever path still read first could be the
   * one that overspent.
   *
   * buy_player has had the right shape all along -- subtract conditionally
   * and let `not found` be the refusal -- so the subtraction becomes that.
   * Same error codes, same messages; the only difference is that a balance
   * cannot go below zero any more.
   *
   * THE READ ABOVE EACH ONE IS LEFT WHERE IT IS, deliberately. It is now
   * what make_offer's identical read has always been: a cheap early refusal
   * on a stale number. The statement below is the one that decides.
   *
   * EVERY ANCHOR HERE IS ONE LINE, and that is not a style choice. The
   * deployed bodies carry CRLF line endings -- complete_offer has 174
   * carriage returns in it -- so an anchor written across two lines with \n
   * between them matches nothing at all, which is exactly how the first
   * version of these two failed. A single line is the same bytes either way.
   */
  r := public.splice_once('complete_offer',
    'update managers set coins = coins - v_fee where id = v_buyer.claimed_by;',
    '/* 110-18 */ update managers set coins = coalesce(coins, 0) - v_fee
       where id = v_buyer.claimed_by and coalesce(coins, 0) >= v_fee;
      if not found then raise exception ''NOT_ENOUGH_COINS''; end if;',
    '110-18');
  raise notice '%', r;

  /* the negative-fee branch: the SELLER is the one paying, and `coins +
     v_fee` with v_fee below zero is the subtraction */
  r := public.splice_once('complete_offer',
    'update managers set coins = coins + v_fee where id = v_seller.claimed_by;',
    '/* 110-19 */ update managers set coins = coalesce(coins, 0) + v_fee
       where id = v_seller.claimed_by and coalesce(coins, 0) >= -v_fee;
      if not found then raise exception ''THEY_CANNOT_AFFORD_IT''; end if;',
    '110-19');
  raise notice '%', r;

  r := public.splice_once('complete_offer',
    'if v_p.club_id is distinct from v_seller.id then raise exception ''ALREADY_GONE''; end if;',
    'if v_p.club_id is distinct from v_seller.id then raise exception ''ALREADY_GONE''; end if;
  /* 110-1 */ if v_p.owner_club_id is not null then raise exception ''ON_LOAN''; end if;',
    '110-1');
  raise notice '%', r;

  r := public.splice_once('complete_offer',
    'if v_swap.club_id is distinct from v_buyer.id then raise exception ''SWAP_ALREADY_GONE''; end if;',
    'if v_swap.club_id is distinct from v_buyer.id then raise exception ''SWAP_ALREADY_GONE''; end if;
    /* 110-2 */ if v_swap.owner_club_id is not null then raise exception ''ON_LOAN''; end if;',
    '110-2');
  raise notice '%', r;

  /**
   * THE CEILING IS A NET CHECK, and it goes in the branch that already holds
   * the floor check -- the one a swap does not enter.
   *
   * complete_offer reasons this way about the floor already: "only a straight
   * sale can shrink a squad". A one-for-one swap is net zero on both sides,
   * so a swap at a full squad of 28 is legal and must stay legal. Putting
   * SQUAD_FULL above this branch instead of inside it would break it.
   *
   * It is also the first ceiling complete_offer has ever had: an accepted
   * offer could take a squad past 28 before today.
   */
  r := public.splice_once('complete_offer',
    'select count(1) into v_left from players where club_id = v_seller.id;',
    '/* 110-3 */ v_left := playable(v_seller.id);
    if squad_load(v_buyer.id) >= 28 then raise exception ''SQUAD_FULL''; end if;',
    '110-3');
  raise notice '%', r;

  /* a borrowed keeper does not keep anyone else out of trouble */
  r := public.splice_once('complete_offer',
    'where club_id = v_seller.id and position = ''GK'' and id <> v_p.id;',
    'where club_id = v_seller.id and owner_club_id is null /* 110-4 */
       and position = ''GK'' and id <> v_p.id;',
    '110-4');
  raise notice '%', r;

  /* ---- make_offer: the early refusal, so the error is readable --------- */

  r := public.splice_once('make_offer',
    'if coalesce(v_player.no_fee, false) then raise exception ''FREE_AGENT''; end if;',
    'if coalesce(v_player.no_fee, false) then raise exception ''FREE_AGENT''; end if;
  /* 110-5 */ if v_player.owner_club_id is not null then raise exception ''ON_LOAN''; end if;',
    '110-5');
  raise notice '%', r;

  r := public.splice_once('make_offer',
    'select count(1) into v_left from players where club_id = v_seller.id;',
    '/* 110-6 */ v_left := playable(v_seller.id);',
    '110-6');
  raise notice '%', r;

  r := public.splice_once('make_offer',
    'where club_id = v_buyer.id and position = ''GK'' and id <> v_swap.id;',
    'where club_id = v_buyer.id and owner_club_id is null /* 110-7 */
         and position = ''GK'' and id <> v_swap.id;',
    '110-7');
  raise notice '%', r;

  r := public.splice_once('make_offer',
    'where club_id = v_seller.id and position = ''GK'' and id <> v_player.id;',
    'where club_id = v_seller.id and owner_club_id is null /* 110-8 */
         and position = ''GK'' and id <> v_player.id;',
    '110-8');
  raise notice '%', r;

  /* and the one for a straight sale, which counts by parameter rather than by
     the row -- a separate statement, so a separate splice */
  r := public.splice_once('make_offer',
    'where club_id = v_seller.id and position = ''GK'' and id <> p_player;',
    'where club_id = v_seller.id and owner_club_id is null /* 110-8b */
       and position = ''GK'' and id <> p_player;',
    '110-8b');
  raise notice '%', r;

  /* ---- sell_player: a borrower could sell him into the market and keep
          the coins. Its only ownership test is club_id. ----------------- */

  r := public.splice_once('sell_player',
    'if not found then raise exception ''NOT_YOURS''; end if;',
    'if not found then raise exception ''NOT_YOURS''; end if;
  /* 110-9 */ if v_player.owner_club_id is not null then raise exception ''ON_LOAN''; end if;',
    '110-9');
  raise notice '%', r;

  r := public.splice_once('sell_player',
    'from players where club_id = v_club.id;',
    'from players where club_id = v_club.id and owner_club_id is null; /* 110-10 */',
    '110-10');
  raise notice '%', r;

  /* ---- the acquisition doors: count the place a loan is holding -------- */

  r := public.splice_once('buy_player',
    'select count(*) into v_size from players where club_id = v_club.id;',
    'v_size := squad_load(v_club.id); /* 110-11 */',
    '110-11');
  raise notice '%', r;

  r := public.splice_once('offer_for_star',
    'select count(*) into v_size from players where club_id = v_club.id;',
    'v_size := squad_load(v_club.id); /* 110-12 */',
    '110-12');
  raise notice '%', r;

  r := public.splice_once('promote_prospect',
    'select count(*) into v_n from players where club_id = v_club.id;',
    'v_n := squad_load(v_club.id); /* 110-13 */',
    '110-13');
  raise notice '%', r;

  /* ---- set_not_for_sale: a borrower marking someone else's player would
          block his own return, because players_not_for_sale_guard raises on
          any club-to-club move of a marked man ------------------------- */

  r := public.splice_once('set_not_for_sale',
    'if v_p.club_id is distinct from v_club.id then raise exception ''NOT_YOURS''; end if;',
    'if v_p.club_id is distinct from v_club.id then raise exception ''NOT_YOURS''; end if;
  /* 110-14 */ if v_p.owner_club_id is not null then raise exception ''ON_LOAN''; end if;',
    '110-14');
  raise notice '%', r;

  /* ---- player_state: a watcher is not told a borrowed man is biddable.
          'on_loan' matches neither branch in shortlist_news, so the state is
          recorded and no notice is sent -- and on his return 'on_loan' ->
          'owned_open' is not the owned_closed -> owned_open transition that
          announces a lifted not-for-sale mark either. ------------------- */

  r := public.splice_once('player_state',
    'when p.club_id is not null and coalesce(p.not_for_sale, false) then ''owned_closed''',
    'when p.owner_club_id is not null then ''on_loan'' /* 110-15 */
      when p.club_id is not null and coalesce(p.not_for_sale, false) then ''owned_closed''',
    '110-15');
  raise notice '%', r;

  /* ---- replace_squad: the one destructive path that fires mid-week ----- */
  /**
   * Its delete matches a loaned-IN player, whose club_id IS this club, and
   * would take his transfers and shortlists rows with him. So: send every
   * borrowed man home first, refuse if the club's own loans out would not fit
   * beside a fresh 25, and narrow the delete so the first step cannot be
   * walked round.
   *
   * Loans OUT need nothing: their men have club_id = the borrowing club, so
   * the delete never matched them. The new manager inherits them, and they
   * are not recalled because the parent picked a new squad.
   */
  /**
   * 110-20: THE TAKEOVER TAKES ITS LOCKS FOR BOTH CLUBS, UP FRONT.
   *
   * replace_squad already locks its own club's match rows and then the club
   * row -- that is where the order in loan_lock comes from. But 110-16 below
   * makes it reach a SECOND club: it sends every borrowed man home, and
   * loan_close locks the parent's rows too. Taken there, those locks arrive
   * after this function's own, so a takeover and an acceptance between the
   * same two clubs could hold one each and wait for the other for ever --
   * and a lower-numbered parent club makes the order descending into the
   * bargain.
   *
   * So the whole set is taken HERE, before this function locks anything:
   * this club plus the parent of every man it is holding on loan, through
   * the one function that states the order. Its own loop below then finds
   * those rows already held, which costs nothing, and 110-16's loan_close
   * calls find theirs held too.
   */
  r := public.splice_once('replace_squad',
    '  for v_match in',
    '  /* 110-20 */
  perform loan_lock((
    select coalesce(array_agg(distinct s.x), array[]::uuid[]) from (
      select p_club_id as x
      union
      select l.owner_club_id from loans l
       where l.borrow_club_id = p_club_id
         and l.status = ''accepted'' and l.returned_at is null
    ) s where s.x is not null));

  for v_match in',
    '110-20');
  raise notice '%', r;

  r := public.splice_once('replace_squad',
    'delete from players where club_id = p_club_id;',
    '/* 110-16 */
  perform loan_close(id, ''squad replaced'') from loans
   where borrow_club_id = p_club_id and status = ''accepted'' and returned_at is null;

  if 25 + (select count(*) from players where owner_club_id = p_club_id) > 28 then
    raise exception ''LOANS_OUT_BLOCK_SQUAD'';
  end if;

  delete from players where club_id = p_club_id and owner_club_id is null;',
    '110-16');
  raise notice '%', r;

end
$do$;

drop function if exists public.splice_once(text, text, text, text);
drop function if exists public.one_def(text);


-- ==================================================================== 10
-- WHAT THIS LEFT ALONE, SAID OUT LOUD
/**
 *   apply_ageing          nothing. The carry line and the academy unlock both
 *                         test only `club_id is not null`, which a loaned man
 *                         satisfies, so his loan appearances count as senior
 *                         appearances and the resale hold keeps its timing.
 *   apply_rollover        nothing. Returns run before it, and if one is
 *                         somehow still open its `delete from clubs` fails on
 *                         players.owner_club_id -- loudly, losing nothing.
 *   set_lineup,           nothing. Both pick by club_id, which a loan keeps
 *   restore_lineups       truthful. Their deployed bodies match no text in
 *                         this repository, which is why not touching them is
 *                         the point.
 *   shortlist_news        nothing. See 110-15.
 *   clubs_manager_changed nothing. It clears not_for_sale where club_id = the
 *                         club, and a loaned player's mark is always false:
 *                         a marked man cannot be lent, and a borrower cannot
 *                         mark one.
 *   othersInLeague        nothing. The loan screen reads every league through
 *                         its own query; the free-agent pool and its tier
 *                         rules are untouched.
 */
