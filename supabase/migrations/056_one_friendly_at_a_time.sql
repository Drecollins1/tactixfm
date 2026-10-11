-- 056_one_friendly_at_a_time.sql
--
-- YOU CANNOT PLAY TWO MATCHES AT ONCE.
--
-- Ola, with the new kick-off list in front of him, challenged Arsenal at
-- Sun 18:15 and then BARCA KINGS FC at Sun 18:15, and the game took both.
-- "I should not be able to challenge 2 managers in the same time."
--
-- THE HOLE. offer_friendly does check for a clash, but it looks in MATCHES:
--
--     where status = 'scheduled'
--       and match_date between p_kickoff - 45 min and p_kickoff + 45 min
--
-- A pending challenge has no match row. The row is only written when the
-- other manager accepts. So two, three -- the limit is three outstanding --
-- challenges may all be sent for the same minute, because at the moment
-- each is sent there is nothing in matches to collide with.
--
-- And it gets worse at the other end: answer_friendly checks the clock and
-- the gate before inserting, but nothing about a clash at all. If both
-- managers accept, both matches are created, and a club kicks off twice at
-- 18:15. Two live matches for one squad is not a fixture list, it is a bug
-- with an audience.
--
-- WHY A TRIGGER AND NOT A NEW FUNCTION BODY. offer_friendly and
-- answer_friendly both exist in migrations, so a create-or-replace would
-- PROBABLY be safe -- but "probably" is how four attempts were wasted on
-- save_advance, which turned out to have been hand-written in the SQL
-- editor and never in any migration. There is no generic SQL runner here,
-- so I cannot read the live bodies to be sure, and I am not willing to
-- overwrite a body I have not read. A trigger adds the rule without
-- touching either function, and it holds whichever way the row arrives --
-- the RPC, the SQL editor, or anything written later.
--
-- THE WINDOW is forty-five minutes either side, the same figure
-- offer_friendly already uses for league fixtures. A match is about ten
-- real minutes, so this is generous on purpose: back-to-back friendlies
-- are not the point of the feature.
--
-- WHO IS COMMITTED, AND WHO IS NOT. Sending a challenge commits the
-- SENDER -- he has said he will be there. It does not commit the man
-- receiving it, who has not answered yet. So:
--
--   * the sender clashes with his own pending AND accepted friendlies
--   * the recipient clashes only with his ACCEPTED ones
--
-- Otherwise a popular manager sitting on three unanswered challenges would
-- become unchallengeable by anybody, which punishes him for being popular.

/**
 * A challenge may not be sent into a slot either club is already spoken
 * for. Fires on the friendlies row, before offer_friendly's insert lands.
 */
create or replace function public.friendly_slot_is_free()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_to text;
begin
  -- the sender: anything he has going, answered or not
  if exists (
    select 1 from friendlies f
     where f.status in ('pending', 'accepted')
       and (f.from_club_id = new.from_club_id or f.to_club_id = new.from_club_id)
       and f.kickoff_at between new.kickoff_at - interval '45 minutes'
                            and new.kickoff_at + interval '45 minutes'
  ) then
    raise exception 'You already have a friendly arranged around that time.';
  end if;

  -- the recipient: only what he has actually agreed to
  if exists (
    select 1 from friendlies f
     where f.status = 'accepted'
       and (f.from_club_id = new.to_club_id or f.to_club_id = new.to_club_id)
       and f.kickoff_at between new.kickoff_at - interval '45 minutes'
                            and new.kickoff_at + interval '45 minutes'
  ) then
    select name into v_to from clubs where id = new.to_club_id;
    raise exception '% are already playing around that time.', coalesce(v_to, 'They');
  end if;

  return new;
end;
$function$;

drop trigger if exists friendly_slot_is_free on public.friendlies;
create trigger friendly_slot_is_free
  before insert on public.friendlies
  for each row execute function public.friendly_slot_is_free();

/**
 * THE ONE THAT ACTUALLY MATTERS. Whatever got past the check above -- a
 * challenge sent before this migration ran, two acceptances landing
 * together, a row written by hand -- a club still cannot end up with two
 * matches at the same time, because the match itself is refused.
 *
 * Friendlies only. League fixtures are generated in bulk by the rollover
 * and must not be second-guessed here.
 */
create or replace function public.friendly_match_slot_is_free()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if not coalesce(new.is_friendly, false) then return new; end if;

  if exists (
    select 1 from matches m
     where m.id is distinct from new.id
       and m.status in ('scheduled', 'live', 'in_progress')
       and (m.home_club_id in (new.home_club_id, new.away_club_id)
         or m.away_club_id in (new.home_club_id, new.away_club_id))
       and m.match_date between new.match_date - interval '45 minutes'
                            and new.match_date + interval '45 minutes'
  ) then
    raise exception 'One of you already has a match around that time.';
  end if;

  return new;
end;
$function$;

drop trigger if exists friendly_match_slot_is_free on public.matches;
create trigger friendly_match_slot_is_free
  before insert on public.matches
  for each row execute function public.friendly_match_slot_is_free();

revoke all on function public.friendly_slot_is_free() from public, anon, authenticated;
revoke all on function public.friendly_match_slot_is_free() from public, anon, authenticated;
