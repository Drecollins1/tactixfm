-- 112_a_player_can_be_put_on_the_loan_list.sql
--
-- A MANAGER MAY ADVERTISE HIS OWN PLAYER AS AVAILABLE FOR LOAN, SO OTHER
-- MANAGERS CAN FIND HIM AND ASK.
--
-- WHY (Ola, 23 November). 110 and 111 made the asking work; nothing made the
-- offering work. A manager with a reserve he would happily lend has no way to
-- say so, and a manager looking to borrow must open clubs one at a time and
-- guess. This is the shop window.
--
-- WHAT A LISTING IS, AND WHAT IT IS NOT
--
--   It is a WILLINGNESS TO BE ASKED. Nothing more.
--
--   It is NOT an acceptance: every request is still answered by the owning
--   manager through answer_loan, and he may refuse.
--   It is NOT a reservation: the player can be sold, picked, bid for and
--   loaned to somebody else while he sits on the list.
--   It is NOT a loan: no player moves and no coin moves because of it.
--   It is NOT A GATE. An UNLISTED player stays exactly as requestable as he
--   is today -- a manager may still open his club and ask, as 110 and 111
--   allow. Nothing in this file is read by propose_loan, answer_loan or
--   loan_accept, and that is deliberate: see section 5.
--
-- NOTHING EXISTING IS REPLACED. This migration adds two columns, two
-- functions and two triggers, and it does not touch one line of 108's
-- not-for-sale rules or 110 and 111's loan rules. No deployed function is
-- re-created here, so no owner and no ACL can be lost, and the rollback is a
-- clean drop of what the file added.
--
-- THE NOT-FOR-SALE QUESTION IS LEFT EXACTLY WHERE IT IS, and section 4 writes
-- down why, because it is a product decision and not an engineering one.

-- ===========================================================================
-- 0. PREFLIGHT
--
-- If `loan_listed` already exists and is not the column this file expects,
-- stop before anything is changed. 108 refuses the same way over
-- `not_for_sale`, and for the same reason: a column of a different type or
-- nullability silently changes what every query below means.
-- ===========================================================================

do $$
declare
  v_type text;
  v_null text;
begin
  select data_type, is_nullable into v_type, v_null
    from information_schema.columns
   where table_schema = 'public' and table_name = 'players'
     and column_name = 'loan_listed';
  if v_type is not null and (v_type <> 'boolean' or v_null <> 'NO') then
    raise exception
      'players.loan_listed already exists as % (nullable %) -- not what 112 '
      'expects. Nothing changed.', v_type, v_null;
  end if;
end $$;

-- ===========================================================================
-- 1. THE FLAG
--
-- TWO COLUMNS AND NOT A TABLE. A listing has no state of its own beyond "yes"
-- and "when": it is not negotiated, it does not expire on a clock of its own,
-- and there is never more than one per player. A `loan_listings` table would
-- carry a second copy of who owns him and a second thing to keep in step with
-- `players.club_id`, which is the thing that actually moves.
--
-- WHEN, AND NOT ONLY WHETHER. loan_listed_at is what the Loans screen sorts
-- the shop window by, so a man put up this morning is above one put up three
-- weeks ago. It is also the only record of a listing that has since been
-- cleared, which is worth having when a manager asks why his advert vanished.
-- ===========================================================================

alter table public.players
  add column if not exists loan_listed boolean not null default false;

alter table public.players
  add column if not exists loan_listed_at timestamptz;

comment on column public.players.loan_listed is
  'His manager has advertised him as available for loan (112). A willingness '
  'to be asked, not an acceptance, not a reservation and not a loan. It is '
  'read by the screens only: propose_loan and loan_accept do not consult it, '
  'so an unlisted player is exactly as requestable as a listed one.';

comment on column public.players.loan_listed_at is
  'When he was last put on the loan list (112). Null when he never was, or '
  'when the listing was cleared by a move.';

/**
 * THE SHOP WINDOW IS THE ONLY QUERY THAT READS THIS ACROSS ALL CLUBS, and it
 * always reads it as true, so a partial index is the whole of it.
 *
 * THE SHAPE IS THE WINDOW'S OWN ORDER, down to the direction of both keys
 * and the millisecond cast. That is what loan_window pages by, and a cursor
 * that walks an order the index does not have is a sort of the whole set on
 * every page.
 *
 * COALESCE RATHER THAN `nulls last`, so the order is TOTAL. loan_listed_at
 * is set whenever the flag goes on and nulled when it goes off, so a listed
 * man with no stamp should not exist -- but "should not exist" is not an
 * ordering, and a row-wise cursor comparison against a null is null, which
 * silently drops the row. '-infinity' puts any such row last and keeps the
 * comparison total.
 *
 * AND ::timestamptz(3), WHICH IS NOT TIDINESS. Postgres keeps microseconds;
 * JavaScript's Date holds milliseconds. A cursor read out of the database
 * and handed back through anything that parses it as a Date comes back a
 * few microseconds SMALLER than the row it names, so `row < cursor` is
 * false for that row and for every row sharing its stamp -- and the next
 * page is empty, or short, with nothing to say so. Found on the bench: a
 * walk that should have returned eighty men returned thirty.
 *
 * Rounding the sort key to milliseconds makes the value the client can hold
 * the value the database orders by. The id breaks any tie inside the same
 * millisecond, so the order is still total.
 *
 * DROPPED FIRST because the definition changed and `if not exists` would
 * keep the old one. 112 is not released, so there is no deployed index to
 * preserve.
 */
drop index if exists public.players_loan_listed_idx;
create index if not exists players_loan_listed_idx
  on public.players
     ((coalesce(loan_listed_at, '-infinity'::timestamptz)::timestamptz(3)) desc,
      id desc)
  where loan_listed;

-- ===========================================================================
-- 2. WHAT A LISTING IS WORTH TODAY
--
-- ONE FUNCTION, SO THE SCREENS CANNOT DISAGREE WITH EACH OTHER. 108 made the
-- same decision with player_state(): the word "available" has to come from
-- one place or the shop window and the owner's own squad screen will tell two
-- different stories about the same man.
--
-- It answers the OWNER-SIDE question only -- "can this club lend this man at
-- all, right now" -- and deliberately not the asker-side one. Whether the man
-- asking has a free loan place, room in his squad, the coins, or has already
-- agreed a loan with this club this season depends on WHO is asking, and
-- those refusals stay where they are, in propose_loan and loan_accept.
--
-- THE ORDER IS loan_accept's ORDER, not an order of its own: ALREADY_GONE,
-- ON_LOAN, NOT_FOR_SALE, IN_XI, then the club's own arithmetic. A manager
-- shown the second reason when the first one also applies would take the
-- wrong action.
--
--   gone             retired, deleted, or at no club at all
--   prospect         still in an academy, so not a senior player (103)
--   away             already out on loan somewhere
--   not_for_sale     his manager has marked him (108) -- see section 4
--   in_xi            in his club's starting eleven
--   lend_full        his club already has two men out on loan
--   squad_too_small  lending him would leave his club fewer than 18 of its own
--   keepers_needed   he is the club's second keeper
--   listed           advertised, and askable right now
--   unlisted         not advertised -- WHICH DOES NOT MEAN UNASKABLE
--
-- The last two are the only ones that depend on the new column. Everything
-- above them is a fact about the player that would be true with or without
-- this migration, which is why a dormant advert is never a stale one: the
-- shop window asks this function rather than the column.
-- ===========================================================================

create or replace function public.loan_listing_state(p_player uuid)
returns text language sql stable set search_path to 'public' as $function$
  select coalesce((
    select case
      when p.academy_club_id is not null then 'prospect'
      when p.club_id is null then 'gone'
      when coalesce(p.squad_role, '') = 'Retired' or p.retired_at is not null
        then 'gone'
      when p.owner_club_id is not null then 'away'
      when coalesce(p.not_for_sale, false) then 'not_for_sale'
      when coalesce(p.squad_role, '') = 'Starting XI' then 'in_xi'
      when (select count(*) from players o
             where o.owner_club_id = p.club_id) >= 2 then 'lend_full'
      when public.playable(p.club_id) - 1 < 18 then 'squad_too_small'
      when p.position = 'GK' and (
             select count(*) from players g
              where g.club_id = p.club_id and g.owner_club_id is null
                and g.position = 'GK' and g.id <> p.id) < 2
        then 'keepers_needed'
      when coalesce(p.loan_listed, false) then 'listed'
      else 'unlisted'
    end
    from players p where p.id = p_player
  ), 'gone')
$function$;

-- ===========================================================================
-- 2b. THE SAME ANSWER FOR A WHOLE LIST OF MEN
--
-- loan_listing_state answers for one player. Two screens need it for a
-- squad's worth at a time, and asking it once per player from a route is a
-- round trip each -- twenty of them to draw one list.
--
-- SO THE SET FORM EXISTS, and the routes use it. It is the same function
-- underneath, which is the point: a batched copy with its own ladder of
-- reasons would be the second implementation this file was written to avoid.
-- ===========================================================================

create or replace function public.loan_listing_states(p_players uuid[])
returns table (player_id uuid, state text)
language sql stable set search_path to 'public' as $function$
  select p.id, public.loan_listing_state(p.id)
    from players p
   where p.id = any(coalesce(p_players, array[]::uuid[]))
$function$;

-- ===========================================================================
-- 2c. THE SHOP WINDOW ITSELF
--
-- Every man his own manager has advertised, from every club, league and
-- tier, that can actually be asked for right now -- with his club, his
-- ceiling and a computer club's floor, in ONE statement.
--
-- WHY IT IS A FUNCTION AND NOT A QUERY IN A ROUTE. Two screens show this
-- list: the Loans screen, which is all leagues by design, and the market's
-- loan view. A copy of the query in each is two chances to disagree about
-- the word "available", and the first version of this feature did exactly
-- that -- the market read the column while the Loans screen read the state,
-- so a man who had just walked into his club's starting eleven was offered
-- on one screen and hidden on the other.
--
-- THE FILTER COMES BEFORE THE PAGE. `limit` applies to the rows that are
-- still eligible, not to the rows that merely carry the flag. The first
-- version read sixty raw adverts and then filtered them, so sixty-one
-- dormant adverts placed this morning would have hidden every eligible one
-- placed last week. A browse that silently loses players is worse than no
-- browse: nobody can tell it is happening.
--
-- A CURSOR, NOT AN OFFSET, AND FOR THE SAME REASON ONE STEP ON.
--
-- `offset 30` means "skip the first thirty rows THERE ARE NOW". A manager
-- reads page one, somebody on it withdraws his advert or walks into his
-- club's eleven, and the set shrinks by one under the reader: every row
-- after it moves up a place, and the row that was 31st is now 30th -- the
-- last one skipped, and the first one page two does not return. An
-- ELIGIBLE player, gone from the browse entirely, and nothing on the screen
-- says so. De-duplicating on the client is no help at all: it catches a row
-- seen twice, which is the harmless half of the same drift.
--
-- So page two asks for "the rows AFTER this exact man" instead:
--
--     (coalesce(loan_listed_at,'-infinity'), id) < (p_after_at, p_after_id)
--
-- a row comparison in the same order and the same direction as the ORDER BY,
-- which is why both keys are `desc`. The tiebreak was `id asc` at first; a
-- mixed direction cannot be written as one row comparison, and the tiebreak
-- is arbitrary anyway as long as it is stable and total.
--
-- What changes above the cursor no longer matters. What changes BELOW it is
-- seen on the next page, which is what a browse should do. An advert placed
-- while a manager pages carries `now()` and therefore sorts above him: he
-- sees it when the screen is next loaded, not wedged into the middle of a
-- list he is halfway down.
--
-- AND THE FEES ARE WORKED OUT HERE, by the same loan_fee_cap and
-- loan_min_fee that propose_loan and decide_loan_ai measure an offer
-- against. They used to be two RPCs per player from the route.
--
-- p_viewer_club is left out of the result -- a manager does not need his own
-- men offered back to him -- and null shows everybody, which is what a
-- manager with no club sees.
-- ===========================================================================

/* the parameter list changed from (uuid, integer, integer), and `create or
   replace` would leave the old one beside the new as an overload */
drop function if exists public.loan_window(uuid, integer, integer);

create or replace function public.loan_window(
  p_viewer_club uuid,
  p_limit    integer default 30,
  p_after_at timestamptz default null,
  p_after_id uuid default null
)
/**
 * "position" IS QUOTED, and it has to be. It is a col_name_keyword in
 * Postgres -- `position(x in y)` is a function in the grammar -- so an
 * unquoted `position text` in a RETURNS TABLE list is a syntax error, not a
 * column. The players table spells it unquoted and gets away with it
 * because CREATE TABLE takes a different production. Found by applying this
 * file to the bench.
 */
returns table (
  id uuid, name text, age integer, "position" text,
  overall_rating integer, potential_rating integer, profile text,
  squad_role text, injured_for integer, no_fee boolean,
  club_id uuid, club_name text, tier text, league text, human boolean,
  cap integer, min integer, listed_at timestamptz
)
language sql stable set search_path to 'public' as $function$
  select p.id, p.name, p.age::integer, p.position,
         p.overall_rating::integer, p.potential_rating::integer, p.profile,
         p.squad_role, coalesce(p.injured_for, 0)::integer,
         coalesce(p.no_fee, false),
         c.id, c.name, c.league_tier,
         (select l.name from league_clubs lc
             join leagues l on l.id = lc.league_id
            where lc.club_id = c.id limit 1),
         c.claimed_by is not null,
         public.loan_fee_cap(p.overall_rating, p.age),
         case when coalesce(p.no_fee, false) then 0
              else public.loan_min_fee(p.overall_rating, p.age) end,
         /* THE SORT KEY ITSELF, not the raw column: this is the value a
            caller hands back as the cursor, so it has to be the value the
            ORDER BY and the comparison above actually use */
         coalesce(p.loan_listed_at, '-infinity'::timestamptz)::timestamptz(3)
    from players p
    join clubs c on c.id = p.club_id
   where p.loan_listed
     and p.academy_club_id is null
     and (p_viewer_club is null or p.club_id is distinct from p_viewer_club)
     /* the cursor, and nothing at all on the first page. Both sides are
        rounded to milliseconds, which is all a JavaScript Date can hold --
        see the index above for what that costs when they disagree. */
     and (p_after_id is null
          or (coalesce(p.loan_listed_at, '-infinity'::timestamptz)::timestamptz(3),
              p.id)
              < (coalesce(p_after_at, '-infinity'::timestamptz)::timestamptz(3),
                 p_after_id))
     and public.loan_listing_state(p.id) = 'listed'
   order by coalesce(p.loan_listed_at, '-infinity'::timestamptz)::timestamptz(3) desc,
            p.id desc
   limit greatest(0, least(coalesce(p_limit, 30), 100))
$function$;

/**
 * HOW MANY THERE ARE IN ALL, so a screen can say "(12)" truthfully and know
 * when to stop offering another page. The same WHERE as above, which is why
 * it is here rather than counted in a route from a page of rows -- a count
 * of what was fetched is not a count of what exists.
 */
create or replace function public.loan_window_count(p_viewer_club uuid)
returns integer language sql stable set search_path to 'public' as $function$
  select count(*)::integer
    from players p
    join clubs c on c.id = p.club_id
   where p.loan_listed
     and p.academy_club_id is null
     and (p_viewer_club is null or p.club_id is distinct from p_viewer_club)
     and public.loan_listing_state(p.id) = 'listed'
$function$;

-- ===========================================================================
-- 3. PUTTING HIM UP, AND TAKING HIM DOWN
--
-- ONLY THE OWNING MANAGER, AND THE SERVER DECIDES THAT. The button on the
-- squad screen is manners; this is the rule. set_not_for_sale (108) is the
-- shape being copied, down to the order of the two lines that matter:
--
--   THE LOCK IS TAKEN AND THEN THE OWNERSHIP IS CHECKED AGAIN, in that order.
--   If a sale or a loan committed first, this finds the man already at
--   another club and says NOT_YOURS rather than leaving an advert on a player
--   who has gone.
--
-- AND THE CLUB IS LOCKED TOO, NOT ONLY THE PLAYER.
--
-- The player lock alone leaves a hole, and it is a real one: `claimed_by` is
-- read BEFORE any lock is taken, and a manager change clears every listing
-- at that club (section 5, E2). Order the two the wrong way round --
--
--     this reads claimed_by  ->  the manager changes, the trigger clears
--     the adverts  ->  this writes loan_listed = true
--
-- -- and the club is left advertising a player on the word of a manager who
-- no longer runs it. The write is the last thing to happen and the trigger
-- has already been and gone.
--
-- So the club goes under loan_lock, THE HOUSE LOCK ORDER AND NOT A LOCK OF
-- ITS OWN -- matches first, then clubs, stated once in loan_lock(uuid[]) and
-- taken the same way by every path that can move a player. A bare
-- `select ... from clubs for update` here would be a second order, and two
-- orders is how a deadlock is built. `claimed_by` is then re-read under it
-- and compared again.
--
-- Both orderings are then safe, and sim/loan-listings.ts proves both with
-- two connections through this function:
--
--   the manager change commits first  ->  this blocks on loan_lock, wakes,
--     sees a different claimed_by and raises NOT_YOURS. Nothing is written.
--   this commits first  ->  the manager change blocks, wakes, and its own
--     trigger clears the advert that was just placed.
--
-- A BORROWER CANNOT ADVERTISE SOMEBODY ELSE'S PLAYER. He is in the squad and
-- picked like anyone else, but `owner_club_id` says who owns him, and the
-- advert is the owner's to place. ON_LOAN, which is what set_not_for_sale
-- already raises for him (110-14).
--
-- AND AN ACADEMY BOY CANNOT BE LISTED AT ALL. He is not a senior player, so
-- there is no loan to advertise: propose_loan raises NOT_A_SENIOR for him and
-- 104 hides him from everyone but his own club. He has no club_id either, so
-- the ownership check would refuse him anyway -- NOT_A_SENIOR is raised first
-- so the screen can say the true thing rather than "he is not in your squad".
--
-- WHAT IT DOES NOT DO. It does not touch `not_for_sale`, it does not end any
-- offer, it does not cancel any loan request, and taking an advert down
-- leaves every request already made standing. Section 5.
-- ===========================================================================

create or replace function public.set_loan_listed(
  p_manager uuid,
  p_player  uuid,
  p_on      boolean
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club clubs%rowtype;
  v_p    players%rowtype;
  v_on   boolean := coalesce(p_on, false);
begin
  /* unlocked, and only to find out WHICH club to lock -- the same shape
     answer_loan and loan_close use, and for the same reason: the locks have
     to be taken in the stated order before the row that names them can be
     trusted, so the row is read twice and the second read is the one that
     counts */
  select * into v_club from clubs where claimed_by = p_manager;
  if not found then raise exception 'NO_CLUB'; end if;

  perform loan_lock(array[v_club.id]);

  /* and now, under the lock: is it still his club? */
  select * into v_club from clubs where id = v_club.id;
  if v_club.claimed_by is distinct from p_manager then
    raise exception 'NOT_YOURS';
  end if;

  select * into v_p from players where id = p_player for update;
  if not found then raise exception 'NO_PLAYER'; end if;
  if v_p.academy_club_id is not null then raise exception 'NOT_A_SENIOR'; end if;
  if v_p.club_id is distinct from v_club.id then raise exception 'NOT_YOURS'; end if;
  if v_p.owner_club_id is not null then raise exception 'ON_LOAN'; end if;

  update players
     set loan_listed = v_on,
         loan_listed_at = case when v_on then now() else null end
   where id = p_player;

  /* the state is read back AFTER the write, from the one function that knows
     it, so the screen is told what the shop window will actually show -- a
     listing that is dormant today says so at the moment it is placed rather
     than looking placed and appearing nowhere */
  return jsonb_build_object(
    'ok', true,
    'listed', v_on,
    'player', v_p.name,
    'state', loan_listing_state(p_player));
end;
$function$;

-- ===========================================================================
-- 4. NOT FOR SALE, WHICH IS LEFT ALONE
--
-- THE CONFLICT, STATED PLAINLY. Today a man marked not for sale cannot be
-- loaned either. That is not an oversight in 110: players_not_for_sale_guard
-- (108) raises on ANY club-to-club move of a marked man, and a loan out and
-- the journey home are both club-to-club moves. propose_loan and loan_accept
-- each raise NOT_FOR_SALE in front of it, so the refusal is said politely
-- instead of as a trigger error. PLAYER-LOANS.md section 5.1 records it.
--
-- So "keep him, but lend him" cannot be said in the game as it stands, and a
-- manager may well want to say it.
--
-- WHAT THIS MIGRATION DOES ABOUT IT: NOTHING.
--
--   * set_loan_listed does not look at not_for_sale, does not clear it, and
--     does not refuse because of it. The two flags mean two different things
--     and stay independent.
--   * A marked man may therefore be put on the list, and his advert is
--     DORMANT: loan_listing_state returns 'not_for_sale', the shop window
--     does not show him, and propose_loan refuses anyone who asks anyway.
--     Take the mark off and the advert is live again, with nothing to redo.
--   * The owner's own squad screen says this in words, so it is never silent.
--
-- WHY NOT REFUSE THE LISTING INSTEAD. Then the flag would mean "willing, and
-- also happened to be unmarked when I tapped it", and the two flags would
-- have a history between them. Computing availability live, every time,
-- leaves one meaning for each flag and one place that decides.
--
-- THE CHOICE THAT IS NOT MINE TO MAKE. If "I will lend him but I will not
-- sell him" is wanted, exactly one rule has to change, in exactly one place:
-- players_not_for_sale_guard would have to let a club-to-club move through
-- when it is a loan or a return, and stop clearing the mark on those moves.
-- That is a change to the deployed guard that protects every sale in the
-- game, it needs the loan paths to tell the guard which kind of move they
-- are making, and it is a rule change and not a feature. It is written up in
-- LOAN-LISTINGS.md for a decision and is deliberately not attempted here.
-- ===========================================================================

-- ===========================================================================
-- 5. WHEN A LISTING CLEARS
--
-- AN ADVERT MUST NOT OUTLIVE THE REASON IT WAS PLACED. Two triggers, and
-- between them they cover every way a player stops being this manager's to
-- lend.
--
-- E1, ON THE PLAYER. Any change of club, in either direction, and any change
-- of who owns him. That is: a loan accepted (club_id moves to the borrower
-- and owner_club_id is set), the journey home, a sale, a swap, a release into
-- the pool, and a transfer by any other path that exists or ever will --
-- because it keys on the columns that move rather than on the function that
-- moves them. 108 clears not_for_sale on exactly the same event, in
-- players_not_for_sale_guard, and the two are orthogonal: that one may raise,
-- this one only clears.
--
-- A MAN WHO COMES HOME IS NOT RE-ADVERTISED. His advert cleared when he left
-- and stays cleared when he returns; his manager puts him up again if he
-- wants to. An advert that reappeared by itself months later would be a
-- promise nobody made.
--
-- E2, ON THE CLUB. A new manager, or no manager. 108 already clears
-- not_for_sale here -- clubs_manager_changed, *"a watcher is told the man is
-- open to offers"* -- for the reason that one manager's decisions must not
-- bind the next one. An advert is a decision of exactly that kind.
--
-- A SEPARATE TRIGGER RATHER THAN A LINE SPLICED INTO clubs_manager_changed.
-- That function is deployed and 110 already splices into others; re-writing a
-- live function to add one statement risks the whole of it, and two triggers
-- on one event cost nothing. Both fire; neither can see the other's work,
-- because each writes a different column.
--
-- WHAT DOES *NOT* CLEAR A LISTING, on purpose:
--
--   * Marking him not for sale. Section 4: the advert goes dormant and comes
--     back. Clearing it would be the silent thing.
--   * Putting him in the starting eleven, injuring him, or booking him into a
--     ban. Dormant, and live again on its own, for the same reason.
--   * Taking the advert down while a request is open. The request is a thing
--     the other manager did and it stands until it is answered, withdrawn or
--     expires -- and loan_accept re-checks everything at the moment it is
--     answered, so a listing is never what makes an acceptance safe.
--   * The rollover. He is still the manager's player and the willingness is
--     still his to withdraw. A club that is deleted takes its players and
--     their adverts with it.
-- ===========================================================================

create or replace function public.players_loan_listing_clears()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  new.loan_listed := false;
  new.loan_listed_at := null;
  return new;
end;
$function$;

drop trigger if exists players_loan_listing_clears on public.players;
create trigger players_loan_listing_clears
  before update on public.players
  for each row
  when (new.club_id is distinct from old.club_id
        or new.owner_club_id is distinct from old.owner_club_id)
  execute function public.players_loan_listing_clears();

create or replace function public.clubs_manager_clears_listings()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  update players
     set loan_listed = false, loan_listed_at = null
   where club_id = new.id and coalesce(loan_listed, false);
  return null;
end;
$function$;

drop trigger if exists clubs_manager_clears_listings on public.clubs;
create trigger clubs_manager_clears_listings
  after update on public.clubs
  for each row
  when (new.claimed_by is distinct from old.claimed_by)
  execute function public.clubs_manager_clears_listings();

-- ===========================================================================
-- 6. PERMISSIONS
--
-- service_role and nobody else, like every loan function since 110. A
-- function `authenticated` can execute is a function a browser can call with
-- a user's own token -- and set_loan_listed takes the manager's id as an
-- argument, so a reachable copy of it would let any signed-in manager pass
-- somebody else's.
--
-- The two trigger functions are revoked as well. They are reached by the
-- triggers, which do not consult the ACL, so nothing needs EXECUTE on them.
-- ===========================================================================

revoke all on function public.loan_listing_state(uuid) from public, anon, authenticated;
revoke all on function public.loan_listing_states(uuid[]) from public, anon, authenticated;
revoke all on function public.loan_window(uuid, integer, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.loan_window_count(uuid) from public, anon, authenticated;
revoke all on function public.set_loan_listed(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.players_loan_listing_clears() from public, anon, authenticated;
revoke all on function public.clubs_manager_clears_listings() from public, anon, authenticated;

grant execute on function public.loan_listing_state(uuid) to service_role;
grant execute on function public.loan_listing_states(uuid[]) to service_role;
grant execute on function public.loan_window(uuid, integer, timestamptz, uuid) to service_role;
grant execute on function public.loan_window_count(uuid) to service_role;
grant execute on function public.set_loan_listed(uuid, uuid, boolean) to service_role;

-- ===========================================================================
-- 7. PROOF
--
-- What the file claims it did, asked of the catalogue rather than assumed.
-- A failure here raises, and the whole migration is one transaction.
-- ===========================================================================

do $$
declare
  v_missing text := '';
  v_one     text;
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'players'
       and column_name = 'loan_listed' and data_type = 'boolean'
       and is_nullable = 'NO') then
    v_missing := v_missing || ' players.loan_listed';
  end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'players'
       and column_name = 'loan_listed_at') then
    v_missing := v_missing || ' players.loan_listed_at';
  end if;
  for v_one in
    select x from unnest(array['loan_listing_state', 'loan_listing_states',
                               'loan_window', 'loan_window_count',
                               'set_loan_listed']) x
  loop
    if not exists (select 1 from pg_proc
                    where proname = v_one
                      and pronamespace = 'public'::regnamespace) then
      v_missing := v_missing || ' ' || v_one;
    end if;
  end loop;
  /* and the club really is locked before authority is re-read: the whole of
     the manager-change race is that order, so it is asserted and not trusted */
  if not exists (
    select 1 from pg_proc
     where proname = 'set_loan_listed' and pronamespace = 'public'::regnamespace
       and position('loan_lock' in prosrc) > 0
       and position('loan_lock' in prosrc) < position('claimed_by is distinct' in prosrc))
  then
    v_missing := v_missing || ' set_loan_listed''s club lock before its check';
  end if;
  if not exists (select 1 from pg_trigger
                  where tgname = 'players_loan_listing_clears'
                    and not tgisinternal) then
    v_missing := v_missing || ' trigger players_loan_listing_clears';
  end if;
  if not exists (select 1 from pg_trigger
                  where tgname = 'clubs_manager_clears_listings'
                    and not tgisinternal) then
    v_missing := v_missing || ' trigger clubs_manager_clears_listings';
  end if;
  if v_missing <> '' then
    raise exception '112 did not finish --%', v_missing;
  end if;

  /* AND THE ONE THING THAT MATTERS MOST: 110 and 111 are untouched. Their
     ten spliced markers are still in place and the loan path's own functions
     were not re-created by this file, so nothing of theirs can have moved. */
  if (select count(*) from pg_proc
       where pronamespace = 'public'::regnamespace
         and prosrc like '%/* 110-%') <> 10 then
    raise exception '112 expects 110''s ten markers to be intact; they are not';
  end if;

  raise notice '112 applied: the loan list, two functions, two triggers, '
               'and not one line of 108, 110 or 111 changed.';
end $$;
