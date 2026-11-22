-- 111_a_computer_club_will_lend.sql
--
-- A MANAGER MAY ASK A COMPUTER CLUB FOR A LOAN, AND IT ANSWERS AT ONCE.
--
-- 110 shipped with both sides of a loan required to be managed, and the
-- reason is recorded in its own source: decide_offer_ai has no source in this
-- repository, so a computer club could not be taught to answer. Meanwhile the
-- screen promised "Borrow a player from any club, in any league or any tier"
-- and headed its list "Every club, every league". This closes that gap.
--
-- SCOPE. A human manager asks a computer club. Computer clubs do not ask and
-- do not borrow. Every approved loan rule is unchanged: the return date, the
-- reserved return place, two in and two out, one agreement per pair per
-- season, the academy rule, the fee cap, the 18-man floor, two keepers.
--
-- WHAT IS NEW
--
--   line_need()       how many men a shape wants on a line, mirroring
--                     linesFor() in lib/aiStyle.ts.
--   loan_cover_ok()   the computer club's coverage rule, in the game's own
--                     terms (section 2 below).
--   loan_min_fee()    half the cap, rounded up to 500, never above the cap.
--   loan_accept()     answer_loan's accept half, lifted out whole so that one
--                     copy serves both callers.
--   decide_loan_ai()  the computer club's judgement.
--   answer_loan       unchanged in behaviour; it now calls loan_accept.
--   propose_loan      an unmanaged owner is no longer refused.
--   loans.decision_note  why a request was refused, so the answer survives
--                     the screen being closed.
--
-- NOTHING IS DROPPED. Every function here is `create or replace`, which keeps
-- the owner and the ACL. A drop-and-recreate would reset them to Postgres's
-- default of EXECUTE TO PUBLIC, which is how a locked-down function quietly
-- becomes callable from a browser.

-- ===========================================================================
-- 1. WHAT A SHAPE WANTS ON EACH LINE
--
-- The same table as linesFor() in lib/aiStyle.ts, plus the keeper the shape
-- names never mention. A second copy of a table is a second chance to drift,
-- so sim/line-need.ts walks every formation name and asserts this function
-- and that one agree -- the treatment sim/loan-gate.ts gives the return date.
-- ===========================================================================

create or replace function public.line_need(p_formation text, p_line text)
returns integer language sql immutable set search_path to 'public' as $function$
  select case p_line
    when 'GK' then 1
    when 'DEF' then case coalesce(p_formation, '4-4-2')
                      when '4-3-3'   then 4
                      when '3-5-2'   then 3
                      when '5-3-2'   then 5
                      when '4-2-3-1' then 4
                      when '4-5-1'   then 4
                      else 4 end
    when 'MID' then case coalesce(p_formation, '4-4-2')
                      when '4-3-3'   then 3
                      when '3-5-2'   then 5
                      when '5-3-2'   then 3
                      when '4-2-3-1' then 5
                      when '4-5-1'   then 5
                      else 4 end
    when 'FWD' then case coalesce(p_formation, '4-4-2')
                      when '4-3-3'   then 3
                      when '3-5-2'   then 2
                      when '5-3-2'   then 2
                      when '4-2-3-1' then 1
                      when '4-5-1'   then 1
                      else 2 end
    else 0
  end
$function$;

-- ===========================================================================
-- 2. THE COVERAGE RULE
--
-- "Leave one other man on his line" is not a protection: position_line has
-- only four values and CB, LB, RB, LWB and RWB are all DEF, so it says
-- nothing about a left-back.
--
-- BUT THE GAME DOES NOT MODEL A LEFT-BACK EITHER, which is the answer rather
-- than an excuse. lib/arrangeXi.ts is explicit -- a man standing in a slot on
-- his own line "loses nothing for the distance": fit is 1 at lineGap 0, 0.9
-- one line away, 0.75 two. A centre-back plays left-back at full strength.
-- Losing a LINE is the only thing the engine penalises.
--
-- So the club's own shape decides. clubs.selected_formation holds it and
-- line_need says how many each line wants.
--
-- WHO COUNTS. Men actually available for a league match, by the game's own
-- rules: not injured (injured_for), not serving a ban (ban_matches, which
-- is what is_suspended reads), his own and not somebody else's
-- (owner_club_id is null), a senior and not a prospect (academy_club_id is
-- null).
--
-- AND HE IS EXCLUDED BY ID, NOT BY SUBTRACTING ONE. Ola, 22 Nov: "do not
-- blindly subtract one if he was already unavailable". A man who is injured
-- or suspended is not in the count to begin with, so lending him costs the
-- club nothing it had, and `id <> p_player` says exactly that while
-- `count - 1` would say something false.
-- ===========================================================================

create or replace function public.loan_cover_ok(p_club uuid, p_player uuid)
returns boolean language sql stable set search_path to 'public' as $function$
  with him as (
    select public.position_line(position) as line from players where id = p_player
  )
  select (
    select count(*)
      from players p, him
     where p.club_id = p_club
       and p.id <> p_player
       and p.owner_club_id is null
       and p.academy_club_id is null
       and coalesce(p.injured_for, 0) = 0
       and coalesce(p.ban_matches, 0) = 0
       and public.position_line(p.position) = him.line
  ) >= (
    select public.line_need(
             (select c.selected_formation from clubs c where c.id = p_club),
             him.line)
      from him
  )
$function$;

-- ===========================================================================
-- 3. WHAT A COMPUTER CLUB WANTS FOR HIM
--
-- Half the cap, rounded UP to the next 500, and never above the cap. The
-- least() is not decoration: on a small cap the rounding would otherwise
-- push the minimum past the ceiling and leave a player with no legal fee at
-- all -- at a cap of 500, half is 250, which rounds up to 500, which is the
-- cap, so there is exactly one legal fee and it still exists.
--
-- IT IS NOT AN EIGHTH OF HIS PRICE. A quarter halved is an eighth only while
-- the 25,000 ceiling is not biting. Measured from these functions: rating 40
-- is 25% of price, 70 is 12.5%, 90 is 2.5%.
-- ===========================================================================

create or replace function public.loan_min_fee(p_rating integer, p_age integer)
returns integer language sql immutable set search_path to 'public' as $function$
  select least(
    (ceil(public.loan_fee_cap(p_rating, p_age) / 2.0 / 500) * 500)::integer,
    public.loan_fee_cap(p_rating, p_age))
$function$;

-- ===========================================================================
-- 4. WHY A REQUEST WAS REFUSED, KEPT
--
-- A refusal that exists only in the reply to one HTTP request is gone the
-- moment the tab closes. The row already survives; this gives it its reason.
-- ===========================================================================

alter table public.loans add column if not exists decision_note text;

comment on column public.loans.decision_note is
  'Why a loan ended as it did, in the words shown to the manager. Written by '
  'decide_loan_ai on a computer club''s refusal; null for a human answer, '
  'which arrives as a notification instead.';

-- ===========================================================================
-- 5. THE ACCEPT HALF, LIFTED OUT
--
-- Verbatim from 110's answer_loan, with two changes and no others:
--
--   * it takes the lock and re-reads for itself, so either caller may hand it
--     nothing but an id;
--   * p_expect_owner is re-asserted AFTER the lock, which is how answer_loan
--     keeps "you may only answer for your own club" true across the gap
--     between the unlocked read that chose the clubs and the locked one that
--     acts.
--
-- One copy of the lock order, the conditional debit, the guard bypass, the
-- transfers row and the cancelling of other bids. Two copies would be two
-- chances to drift.
-- ===========================================================================

create or replace function public.loan_accept(
  p_loan         uuid,
  p_expect_owner uuid
)
returns jsonb language plpgsql set search_path to 'public' as $function$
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
$function$;

-- ===========================================================================
-- 6. ANSWERING, FOR A MANAGER -- unchanged behaviour
--
-- Withdraw and refuse are exactly as 110 wrote them. Accept hands over to
-- loan_accept, which takes the same locks in the same order and makes the
-- same checks, so a human-to-human loan does what it did last night. The 241
-- assertions in sim/loans.ts are the proof of that and are run as a
-- regression suite, not as new work.
-- ===========================================================================

create or replace function public.answer_loan(
  p_manager uuid,
  p_loan    uuid,
  p_action  text
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_l    loans%rowtype;
  v_mine clubs%rowtype;
begin
  select * into v_mine from clubs where claimed_by = p_manager;
  if not found then raise exception 'NO_CLUB'; end if;

  select * into v_l from loans where id = p_loan;
  if not found then raise exception 'NO_LOAN'; end if;
  if v_l.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;

  if p_action = 'accept' then
    if v_l.owner_club_id is distinct from v_mine.id then raise exception 'NOT_YOURS'; end if;
    return loan_accept(p_loan, v_mine.id);
  end if;

  -- withdraw and refuse touch one row and need no club locks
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

  raise exception 'BAD_ACTION';
end;
$function$;

-- ===========================================================================
-- 7. A COMPUTER CLUB'S JUDGEMENT
--
-- judge_swap_offer's shape (042): value it, decide, say so -- deterministic,
-- no random(). A manager cannot re-roll a refusal anyway, because
-- propose_loan raises ALREADY_PROPOSED, and a rule he can learn is better
-- than a die he cannot see.
--
-- THE TAKEOVER. A club's claimed_by can change under us. loan_lock holds both
-- club rows FOR UPDATE, so claimed_by is re-read after the lock: if the club
-- now has a manager, nothing is decided on his behalf. The request stays
-- pending and he is told, which is what he would expect on his first day.
-- ===========================================================================

create or replace function public.decide_loan_ai(p_loan uuid)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_l     loans%rowtype;
  v_owner clubs%rowtype;
  v_p     players%rowtype;
  v_min   integer;
  v_cap   integer;
  v_why   text;
begin
  select * into v_l from loans where id = p_loan;
  if not found then raise exception 'NO_LOAN'; end if;

  perform loan_lock(array[least(v_l.owner_club_id, v_l.borrow_club_id),
                          greatest(v_l.owner_club_id, v_l.borrow_club_id)]);

  select * into v_l from loans where id = p_loan for update;
  if v_l.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;

  select * into v_owner from clubs where id = v_l.owner_club_id;

  /* the takeover, decided after the lock and not before it */
  if v_owner.claimed_by is not null then
    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (v_owner.id, 'loan_proposed', 'Loan request',
            coalesce(v_l.borrow_club_name, 'A club') || ' want to borrow ' ||
              coalesce(v_l.player_name, 'one of your players') || '.',
            '/loans', p_loan)
    on conflict do nothing;
    return jsonb_build_object('ok', true, 'status', 'pending',
                              'why', 'That club has just been taken over.'
                                     || ' Its new manager will answer.');
  end if;

  select * into v_p from players where id = v_l.player_id;
  if not found then raise exception 'NO_PLAYER'; end if;

  v_cap := loan_fee_cap(v_p.overall_rating, v_p.age);
  v_min := loan_min_fee(v_p.overall_rating, v_p.age);

  /**
   * THE TWO ZERO-FEE EXEMPTIONS, both of them cases where nothing is the
   * ONLY fee the rules permit, so wanting coins for him would make him
   * unborrowable rather than expensive.
   *
   *   no_fee      propose_loan raises NO_FEE_PLAYER on any non-zero fee, so
   *               a minimum above zero can never be met. The first run of
   *               sim/loans-from-ai.ts caught exactly that: the club refused
   *               a free request for a man it was not allowed to charge for.
   *   cap of 0    a quarter of a price under 2,000 floors to nothing, so the
   *               cap is 0 and FEE_TOO_HIGH refuses every fee above it.
   *               loan_min_fee already returns 0 there; this is the first
   *               case, written out rather than left to arithmetic.
   */
  if coalesce(v_p.no_fee, false) then v_min := 0; end if;

  /* ---------------------------------------------------------- the reasons */
  if coalesce(v_p.squad_role, '') = 'Starting XI' then
    v_why := 'He is in our first eleven.';
  elsif coalesce(v_p.injured_for, 0) > 0 then
    v_why := 'He is hurt, and he is staying here until he is fit.';
  elsif coalesce(v_p.not_for_sale, false) then
    v_why := 'He is not available.';
  elsif not loan_cover_ok(v_owner.id, v_p.id) then
    v_why := 'We would have nobody left to cover his position.';
  elsif v_l.fee < v_min then
    v_why := case when v_min = 0
                  then 'Not for that.'
                  else 'Not for that. We would want '
                       || to_char(v_min, 'FM999G999G999') || ' coins.' end;
  end if;

  if v_why is not null then
    update loans
       set status = 'refused', decided_at = now(), decision_note = v_why
     where id = p_loan;
    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (v_l.borrow_club_id, 'loan_refused', 'Loan turned down',
            coalesce(v_owner.name, 'They') || ' will not lend you ' ||
              coalesce(v_p.name, 'him') || '. ' || v_why,
            '/loans', p_loan)
    on conflict do nothing;
    return jsonb_build_object('ok', true, 'status', 'refused', 'why', v_why,
                              'min', v_min, 'cap', v_cap);
  end if;

  return loan_accept(p_loan, v_owner.id);
end;
$function$;

-- ===========================================================================
-- 8. ASKING
--
-- Two changes to 110's propose_loan and no others.
--
-- THE LOCK ORDER, which is the one that matters. 110's propose_loan locks the
-- PLAYER row and nothing else, and never takes a club or match lock, so it
-- cannot deadlock against answer_loan. The moment it can also ACCEPT, through
-- decide_loan_ai, it would hold players and then want matches and clubs,
-- while answer_loan holds matches and clubs and then wants players -- a
-- cycle, and exactly the shape that hid in respond_offer until it was
-- reproduced through the real entry point.
--
-- So when the owner is unmanaged this reads the player WITHOUT a lock to
-- learn whose he is, takes loan_lock, and only then re-reads him FOR UPDATE
-- and re-asserts that he is still there -- the pattern loan_close and
-- answer_loan already use. A request to a MANAGED club takes no club locks at
-- all, exactly as it did last night.
-- ===========================================================================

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
  v_ai     boolean;
  v_locked uuid;        -- the club the locks were actually taken on
begin
  if not transfer_window_open() then raise exception 'WINDOW_SHUT'; end if;

  select * into v_borrow from clubs where claimed_by = p_manager;
  if not found then raise exception 'NO_CLUB'; end if;

  /* unlocked, only to learn whose he is and whether this will end in an
     acceptance -- see the lock-order note above */
  select * into v_p from players where id = p_player;
  if not found then raise exception 'NO_PLAYER'; end if;
  if v_p.club_id is null then raise exception 'NOT_AT_A_CLUB'; end if;
  select claimed_by is null into v_ai from clubs where id = v_p.club_id;
  if v_ai is null then raise exception 'NOT_AT_A_CLUB'; end if;

  if v_ai then
    v_locked := v_p.club_id;
    perform loan_lock(array[least(v_locked, v_borrow.id),
                            greatest(v_locked, v_borrow.id)]);
  end if;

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

  /**
   * HE MUST STILL BE AT THE CLUB THE LOCKS WERE TAKEN ON.
   *
   * This is the check the comment above used to promise and not make. The
   * locks were taken on v_locked, read BEFORE the lock and therefore from a
   * snapshot that another transaction may have moved on: a sale completing
   * in that gap leaves this one holding two clubs that have nothing to do
   * with where he now is, and everything below -- the squad counts, the
   * match check, the pair rule -- would then be asked about the wrong club
   * entirely, unlocked. Checking claimed_by alone does not catch it, because
   * the club he moved to may be a computer club too.
   *
   * So it is compared by id, and a move refuses rather than relocks: taking
   * a second pair of club locks here, after holding one pair, is how a lock
   * order becomes a cycle. The manager asks again and the second attempt
   * locks the right pair from the start.
   */
  if v_locked is not null and v_p.club_id is distinct from v_locked then
    raise exception 'LOAN_CHANGED';
  end if;

  select * into v_owner from clubs where id = v_p.club_id;
  /* and the club must not have changed hands in that same gap */
  if v_ai and v_owner.claimed_by is not null then v_ai := false; end if;
  if (not v_ai) and v_owner.claimed_by is null then raise exception 'LOAN_CHANGED'; end if;

  if p_fee is null or p_fee < 0 then raise exception 'BAD_FEE'; end if;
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

  insert into loans (player_id, owner_club_id, borrow_club_id, season_id, fee, expires_at)
  values (p_player, v_owner.id, v_borrow.id, v_season, p_fee,
          least(now() + interval '24 hours', transfer_window_closes_at()))
  returning id into v_id;

  v_until := loan_returns_at();

  /* a computer club answers at once, exactly as make_offer has it answer a
     bid: insert the row, then hand it to the judgement and return what it
     says */
  if v_ai then
    return decide_loan_ai(v_id) || jsonb_build_object('id', v_id, 'cap', v_cap,
                                                      'returnsAt', v_until,
                                                      'owner', v_owner.name);
  end if;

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
                            'returnsAt', v_until, 'owner', v_owner.name,
                            'status', 'pending');
end;
$function$;

-- ===========================================================================
-- 9. PERMISSIONS
--
-- service_role and nobody else, like every other loan function. A function
-- `authenticated` can execute is a function a browser can call with a user's
-- own token.
-- ===========================================================================

revoke all on function public.line_need(text, text) from public, anon, authenticated;
revoke all on function public.loan_cover_ok(uuid, uuid) from public, anon, authenticated;
revoke all on function public.loan_min_fee(integer, integer) from public, anon, authenticated;
revoke all on function public.loan_accept(uuid, uuid) from public, anon, authenticated;
revoke all on function public.decide_loan_ai(uuid) from public, anon, authenticated;
revoke all on function public.answer_loan(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.propose_loan(uuid, uuid, integer) from public, anon, authenticated;

grant execute on function public.line_need(text, text) to service_role;
grant execute on function public.loan_cover_ok(uuid, uuid) to service_role;
grant execute on function public.loan_min_fee(integer, integer) to service_role;
grant execute on function public.loan_accept(uuid, uuid) to service_role;
grant execute on function public.decide_loan_ai(uuid) to service_role;
grant execute on function public.answer_loan(uuid, uuid, text) to service_role;
grant execute on function public.propose_loan(uuid, uuid, integer) to service_role;
