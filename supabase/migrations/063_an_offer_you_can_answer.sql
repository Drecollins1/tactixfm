-- 063_an_offer_you_can_answer.sql
--
-- AN OFFER IN YOUR INBOX SHOULD BE ONE YOU CAN ANSWER.
--
-- Ola, 15 Oct, relaying a manager: "he got a transfer request, but he was
-- unable to accept or reject the offer as the window is not open, so why
-- did the request come outside the transfer window in the first place".
--
-- WHAT ACTUALLY HAPPENED, read off the table rather than assumed. The
-- sixteen offers still sitting at 'pending' were all created on TUESDAY
-- between 21:17 and 21:24 WAT, which is inside the window -- isodow 2 --
-- and every one of them was made by a COMPUTER club to a managed one, by
-- ai_offers_round on the minute cron. So nothing arrived out of window.
-- The manager's inference was wrong; his complaint was not.
--
-- What he hit was the 24-hour life of an offer running straight through
-- the close of the window. Made Tuesday 21:20, it expired Wednesday 21:20
-- -- and the window shuts at Wednesday 00:00. For twenty-one hours it was
-- live, visible, and impossible to answer, because respond_offer refuses
-- everything while the window is shut. An inbox item with two buttons
-- that both return "The transfer window is shut."
--
-- THREE CHANGES, and together they give one invariant: an offer is
-- visible exactly while it can be answered.
--
--   1  An offer may not outlive the window it was made in. Clamped at
--      insert, so it covers make_offer and ai_offers_round alike.
--   2  Turning one down, or taking your own back, no longer needs an
--      open window. Those two actions only clear the row.
--   3  (in app/api/offers) the list shows an offer while expires_at is
--      in the future, rather than trusting the sweep to have run.
--
-- The 163 rows already at 'expired' say expire_offers() does its job, so
-- it is not touched here. It is still only called when somebody loads the
-- page, which is why these sixteen sat for thirteen hours; the minute
-- cron now calls it too.

-- ---------------------------------------------------------------------
-- 1. WHEN THE WINDOW SHUTS.
--
-- transfer_window_open() (035) is Monday, Tuesday, and Sunday from 09:15
-- WAT. So the close is always the next Wednesday at midnight WAT, and
-- the one thing this must never do is disagree with that function about
-- which days are open.
--
-- isodow for Wednesday is 3. From Sunday that is three days, from Monday
-- two, from Tuesday one -- every open day lands on the same midnight.
-- The case for zero only arises on a Wednesday, when the window is shut
-- and nothing can be inserted anyway; it reads a week ahead rather than
-- a moment in the past, so the function is never nonsense on its own.

create or replace function public.transfer_window_closes_at()
returns timestamptz language sql stable set search_path to 'public' as $win$
  with lagos as (select now() at time zone 'Africa/Lagos' as t)
  select (
    date_trunc('day', (select t from lagos))
    + make_interval(days => case ((3 - extract(isodow from (select t from lagos))::int + 7) % 7)
                              when 0 then 7
                              else ((3 - extract(isodow from (select t from lagos))::int + 7) % 7)
                            end)
  ) at time zone 'Africa/Lagos'
$win$;

/**
 * AND NO OFFER OUTLIVES IT.
 *
 * least() only ever shortens: an offer made on a Sunday morning still
 * gets its full twenty-four hours, because Wednesday midnight is three
 * days away. It is the Tuesday evening ones -- which is when the
 * computer clubs were shopping -- that are cut back to the close.
 *
 * A manager loses no time he could have used. The hours this takes away
 * are the hours in which the answer buttons did not work.
 */
create or replace function public.offer_dies_with_the_window()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  new.expires_at := least(
    coalesce(new.expires_at, now() + interval '24 hours'),
    transfer_window_closes_at()
  );
  return new;
end;
$function$;

drop trigger if exists offer_dies_with_the_window on public.offers;
create trigger offer_dies_with_the_window
  before insert on public.offers
  for each row execute function public.offer_dies_with_the_window();

-- ---------------------------------------------------------------------
-- 2. TURNING ONE DOWN IS NOT A TRANSFER.
--
-- respond_offer began with two refusals that applied to all seven
-- actions:
--
--   if not transfer_window_open() then raise exception 'WINDOW_SHUT';
--   if v_o.expires_at <= now() then raise exception 'OFFER_EXPIRED';
--
-- Accept, counter, raise and pay all move a player or money, and must
-- keep both. Reject and withdraw move nothing: one clears a row the
-- manager does not want, the other takes back a bid he no longer wants
-- to stand. Refusing those leaves him with an inbox he cannot empty,
-- which is precisely what was reported.
--
-- The same answer the friendlies route already gives, in its own words:
-- "withdrawing and turning one down stay allowed: a manager must be able
-- to tidy up a challenge he can no longer play."
--
-- The body below is 042's, with those two lines moved down past the
-- reject and withdraw branches and nothing else altered -- generated
-- from 042 rather than retyped, so the rest cannot have drifted.
create or replace function public.respond_offer(
  p_manager uuid,
  p_offer   uuid,
  p_action  text,
  p_counter integer
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_o      offers%rowtype;
  v_club   clubs%rowtype;
  v_p      players%rowtype;
  v_value  integer;
  v_swapped boolean;
begin

  select * into v_o from offers where id = p_offer for update;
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
$function$;
revoke all on function public.respond_offer(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.respond_offer(uuid, uuid, text, integer) to service_role;
revoke all on function public.transfer_window_closes_at() from public, anon, authenticated;
revoke all on function public.offer_dies_with_the_window() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- NOTHING IS DELETED OR CHANGED BY THIS FILE. The clamp is on insert,
-- so it applies to the next offer and not to any already standing.
--
-- THE SIXTEEN ALREADY STUCK are a separate, deliberate statement, kept
-- out of this migration so that installing the fix and tidying live rows
-- are two decisions rather than one. They are all computer-club offers
-- to managed clubs, all thirteen hours past their deadline, and all
-- already invisible to the page once the app change lands. Run it when
-- you want them off the books:
--
--   update offers set status = 'expired', decided_at = now()
--    where status in ('pending', 'countered') and expires_at <= now();
--
-- Expected: 16 rows. No manager-to-manager offer is among them -- that
-- was checked, not assumed.
