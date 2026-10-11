-- 058_offers_in_the_inbox.sql
--
-- ONE INBOX, NOT TWO.
--
-- 057 gave friendlies a notification each. Ola now wants every club matter
-- in one place behind a single icon -- "friendly challenges received,
-- friendly results, transfer offers received, transfer offer responses" --
-- and asked plainly not to introduce another table for it.
--
-- There is no need to. `offers` has the same shape as `friendlies`:
-- from_club_id, to_club_id, status, decided_at. So the same two triggers
-- do the same job on it, writing into the same notifications table, with
-- the same unique index making a duplicate impossible.
--
-- WHO HEARS WHAT, on the same principle as 057: the news travels to
-- whoever is waiting on it, and never to the person who caused it.
--
--   a new offer    -> the club being bid FOR. The bidder knows; he bid.
--   accepted       -> the BIDDER, who has been waiting on an answer.
--   rejected       -> the BIDDER, same.
--   withdrawn      -> the club bid for, whose offer has gone away.
--   a counter      -> the BIDDER, because a counter is an answer.
--   expired        -> nobody. An offer nobody answered is not news, and
--                     announcing it would mean a notification for every
--                     bid that was quietly ignored. There are 127 of them.
--
-- NOT TOUCHED: offer_answer, the offers API, the offers screen, the fee
-- arithmetic, the swap logic. A trigger adds the announcement without
-- reaching into any of it, which is what kept 056 and 057 safe and is the
-- same reason here -- I still cannot read those function bodies.
--
-- Nothing in this file concerns the match engine, the season rollover or
-- any competition data.

create or replace function public.notify_offer_sent()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_from text;
  v_who  text;
begin
  select name into v_from from clubs  where id = new.from_club_id;
  select name into v_who  from players where id = new.player_id;

  insert into notifications (club_id, kind, title, body, href, subject_id)
  values (new.to_club_id, 'offer_received',
          'Transfer offer',
          coalesce(v_from, 'A club') || ' have bid ' ||
            to_char(coalesce(new.fee, 0), 'FM999G999G999') || ' coins for ' ||
            coalesce(v_who, 'one of your players') || '.',
          '/offers', new.id)
  on conflict do nothing;
  return null;
end;
$function$;

drop trigger if exists notify_offer_sent on public.offers;
create trigger notify_offer_sent
  after insert on public.offers
  for each row execute function public.notify_offer_sent();

create or replace function public.notify_offer_answered()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_from text;
  v_to   text;
  v_who  text;
begin
  select name into v_from from clubs  where id = new.from_club_id;
  select name into v_to   from clubs  where id = new.to_club_id;
  select name into v_who  from players where id = new.player_id;

  -- a counter is an answer even though the status has not moved
  if new.status = 'pending'
     and new.counter_fee is distinct from old.counter_fee
     and new.counter_fee is not null then
    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (new.from_club_id, 'offer_countered',
            'Counter offer',
            coalesce(v_to, 'They') || ' want ' ||
              to_char(new.counter_fee, 'FM999G999G999') || ' coins for ' ||
              coalesce(v_who, 'him') || '.',
            '/offers', new.id)
    on conflict do nothing;
    return null;
  end if;

  if new.status is not distinct from old.status then return null; end if;

  if new.status = 'accepted' then
    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (new.from_club_id, 'offer_accepted',
            'Offer accepted',
            coalesce(v_to, 'They') || ' have accepted your bid for ' ||
              coalesce(v_who, 'him') || '.',
            '/squad', new.id)
    on conflict do nothing;

  elsif new.status = 'rejected' then
    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (new.from_club_id, 'offer_rejected',
            'Offer turned down',
            coalesce(v_to, 'They') || ' have turned down your bid for ' ||
              coalesce(v_who, 'him') || '.',
            '/offers', new.id)
    on conflict do nothing;

  elsif new.status = 'withdrawn' then
    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (new.to_club_id, 'offer_withdrawn',
            'Offer withdrawn',
            coalesce(v_from, 'They') || ' have withdrawn their bid for ' ||
              coalesce(v_who, 'him') || '.',
            '/offers', new.id)
    on conflict do nothing;
  end if;

  return null;
end;
$function$;

drop trigger if exists notify_offer_answered on public.offers;
create trigger notify_offer_answered
  after update on public.offers
  for each row execute function public.notify_offer_answered();

revoke all on function public.notify_offer_sent() from public, anon, authenticated;
revoke all on function public.notify_offer_answered() from public, anon, authenticated;

/**
 * THE OFFERS ALREADY SITTING THERE, backfilled exactly as 057 did it: the
 * notifications the triggers would have written, from the status each
 * offer is in now.
 *
 * ONLY THE LIVE ONES. There are 127 expired and 57 long-since answered
 * offers in the table, and filling a manager's new inbox with months of
 * settled business the first time he opens it would bury the two things he
 * actually needs to see. Pending offers only -- those are the ones with an
 * action still attached.
 *
 * on conflict do nothing, so this file is safe to run twice.
 */
insert into public.notifications (club_id, kind, title, body, href, subject_id, created_at)
select o.to_club_id, 'offer_received', 'Transfer offer',
       coalesce(cf.name, 'A club') || ' have bid ' ||
         to_char(coalesce(o.fee, 0), 'FM999G999G999') || ' coins for ' ||
         coalesce(p.name, 'one of your players') || '.',
       '/offers', o.id, o.created_at
  from offers o
  join clubs cf on cf.id = o.from_club_id
  left join players p on p.id = o.player_id
 where o.status = 'pending'
on conflict do nothing;
