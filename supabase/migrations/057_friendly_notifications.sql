-- 057_friendly_notifications.sql
--
-- TELL THE OTHER MANAGER.
--
-- Ola challenged Arsenal, Arsenal accepted, and Ola was told nothing. He
-- found out by asking me to look in the database. A challenge is a
-- conversation between two people and only one of them was ever spoken to:
-- the recipient got a badge, the sender got silence -- accepted, rejected,
-- withdrawn, played, all of it.
--
-- WHAT THERE WAS TO REUSE, since Ola rightly asked me to look first.
--
--   news              does not exist. The "news" on the dashboard is
--                     COMPUTED on every load by leagueNews(), out of matches
--                     and transfers. Nothing is stored, so nothing can be
--                     unread, and nothing survives the next league result
--                     pushing it off the end of the list.
--   alerts            one row per KIND, holding last_sent and a count. It is
--                     the rate limiter for e-mailing the owner when a cron
--                     fails. Not a per-manager anything.
--   push_subscriptions  web push endpoints. A delivery channel, not a
--                     record: a push that arrives while the phone is off is
--                     gone, and two of fourteen managers have enrolled.
--   the badges        offersWaiting and friendliesWaiting are counted live
--                     off their own tables. Right for "how many are
--                     waiting", useless for "this happened and you have not
--                     seen it" -- an acceptance leaves nothing to count.
--
-- So there was no persistent notification anywhere to extend, and stored,
-- read/unread, surviving-a-re-login cannot be built out of any of the above.
-- One table, for this and for everything after it.
--
-- WRITTEN BY TRIGGERS, not by editing offer_friendly and answer_friendly.
-- Same reason as 056: there is no generic SQL runner here, I cannot read the
-- live bodies of those two functions, and I will not overwrite a body I have
-- not read. A trigger on `friendlies` also catches every path into the
-- table -- the RPC, settle_friendlies, expire_friendlies, a hand-written
-- update in the SQL editor -- so no future caller can forget to announce
-- itself. That is the failure this is fixing in the first place.
--
-- NOTHING HERE TOUCHES THE ROLLOVER. No season, no league, no fixture and no
-- match row is written. The one match row it reads is the finished
-- friendly's own score. Rollover is a few hours away; this is deliberately
-- beside it, not in it.

create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  club_id     uuid not null references public.clubs(id) on delete cascade,
  kind        text not null,
  title       text not null,
  body        text not null,
  href        text,
  -- what it is ABOUT, so one event cannot be announced twice however many
  -- times its trigger runs
  subject_id  uuid,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);

/**
 * DUPLICATES CANNOT HAPPEN, rather than being unlikely. One row per club per
 * kind per subject, enforced by the index -- so a retried accept, a
 * settle_friendlies that runs on every single page load, or a trigger that
 * fires twice all collide, and the second one is dropped by the database
 * rather than by anybody remembering to check.
 */
create unique index if not exists notifications_once
  on public.notifications (club_id, kind, subject_id)
  where subject_id is not null;

create index if not exists notifications_unread
  on public.notifications (club_id, created_at desc)
  where read_at is null;

create index if not exists notifications_for_club
  on public.notifications (club_id, created_at desc);

-- the house lockdown: on, with no policies, reachable only by the server
alter table public.notifications enable row level security;
revoke all on public.notifications from public, anon, authenticated;
grant all on public.notifications to service_role;

/**
 * Kick-off in words a manager recognises: Lagos time, like every other time
 * the game prints. One place, so a notification can never disagree with the
 * screen it came from.
 */
create or replace function public.wat_when(p_at timestamptz)
returns text
language sql
immutable
set search_path to 'public'
as $function$
  select to_char(p_at at time zone 'Africa/Lagos', 'Dy HH24:MI');
$function$;

/**
 * A challenge arrives. Only the club being challenged hears about it -- the
 * sender already knows, he just sent it.
 */
create or replace function public.notify_friendly_sent()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_from text;
begin
  select name into v_from from clubs where id = new.from_club_id;
  insert into notifications (club_id, kind, title, body, href, subject_id)
  values (new.to_club_id, 'friendly_challenge',
          'Friendly challenge',
          coalesce(v_from, 'A manager') || ' has challenged you to a friendly, ' ||
            wat_when(new.kickoff_at) || '. Accept it or turn it down.',
          '/friendlies', new.id)
  on conflict do nothing;
  return null;
end;
$function$;

drop trigger if exists notify_friendly_sent on public.friendlies;
create trigger notify_friendly_sent
  after insert on public.friendlies
  for each row execute function public.notify_friendly_sent();

/**
 * Every answer, in the direction the news has to travel.
 *
 *   accepted   -> the SENDER, who has been waiting on it. This is the one
 *                 that was missing.
 *   rejected   -> the SENDER, same.
 *   withdrawn  -> the RECIPIENT, whose challenge has gone away.
 *   played     -> BOTH, with the score, each told it from his own side.
 *
 * Nothing is said for 'expired'. A challenge nobody answered before its
 * kick-off is not news, and announcing it would mean a notification for
 * every challenge that was quietly ignored -- which is most of them.
 */
create or replace function public.notify_friendly_answered()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_from text;
  v_to   text;
  v_home integer;
  v_away integer;
  v_when text;
begin
  if new.status is not distinct from old.status then return null; end if;

  select name into v_from from clubs where id = new.from_club_id;
  select name into v_to   from clubs where id = new.to_club_id;
  v_when := wat_when(new.kickoff_at);

  if new.status = 'accepted' then
    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (new.from_club_id, 'friendly_accepted',
            'Friendly accepted',
            coalesce(v_to, 'They') || ' has accepted your friendly challenge. ' ||
              'Your match is confirmed for ' || v_when || '.',
            coalesce('/match/' || new.match_id::text, '/friendlies'), new.id)
    on conflict do nothing;

  elsif new.status = 'rejected' then
    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (new.from_club_id, 'friendly_rejected',
            'Friendly turned down',
            coalesce(v_to, 'They') || ' has turned down your friendly for ' || v_when || '.',
            '/friendlies', new.id)
    on conflict do nothing;

  elsif new.status = 'withdrawn' then
    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (new.to_club_id, 'friendly_called_off',
            'Friendly called off',
            coalesce(v_from, 'They') || ' has called off the friendly for ' || v_when || '.',
            '/friendlies', new.id)
    on conflict do nothing;

  elsif new.status = 'played' then
    select home_score, away_score into v_home, v_away
      from matches where id = new.match_id;

    -- from_club_id is the home side: that is the way answer_friendly books it
    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (new.from_club_id, 'friendly_played',
            'Friendly finished',
            coalesce(v_from, 'You') || ' ' || coalesce(v_home, 0) || '-' || coalesce(v_away, 0) ||
              ' ' || coalesce(v_to, 'them') || '. It counts for nothing, as agreed.',
            coalesce('/match/' || new.match_id::text, '/friendlies'), new.id)
    on conflict do nothing;

    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (new.to_club_id, 'friendly_played',
            'Friendly finished',
            coalesce(v_to, 'You') || ' ' || coalesce(v_away, 0) || '-' || coalesce(v_home, 0) ||
              ' ' || coalesce(v_from, 'them') || '. It counts for nothing, as agreed.',
            coalesce('/match/' || new.match_id::text, '/friendlies'), new.id)
    on conflict do nothing;
  end if;

  return null;
end;
$function$;

drop trigger if exists notify_friendly_answered on public.friendlies;
create trigger notify_friendly_answered
  after update of status on public.friendlies
  for each row execute function public.notify_friendly_answered();

/**
 * Mark as read: everything at once, or one row. Scoped to the caller's own
 * club inside the function, so no manager can mark -- or by implication
 * reach -- another's.
 */
create or replace function public.read_notifications(p_manager uuid, p_id uuid default null)
returns integer
language plpgsql
set search_path to 'public'
as $function$
declare
  v_club uuid;
  v_n    integer;
begin
  select id into v_club from clubs where claimed_by = p_manager;
  if v_club is null then return 0; end if;

  update notifications
     set read_at = now()
   where club_id = v_club
     and read_at is null
     and (p_id is null or id = p_id);
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

revoke all on function public.read_notifications(uuid, uuid) from public, anon, authenticated;
grant execute on function public.read_notifications(uuid, uuid) to service_role;
revoke all on function public.wat_when(timestamptz) from public, anon, authenticated;

/**
 * THE BACKFILL Ola asked for, and only that.
 *
 * Arsenal accepted before any of this existed, so the acceptance was never
 * announced. This writes the notifications the triggers WOULD have written
 * for every friendly already in the table, from the status each one is
 * sitting in now.
 *
 * It inserts into notifications and nothing else. No friendly is modified,
 * no fixture is touched, no match row is written -- the accepted Arsenal
 * fixture is read for its club names and its kick-off and left exactly as
 * it stands. on conflict do nothing throughout, so running this file again
 * changes nothing.
 */
insert into public.notifications (club_id, kind, title, body, href, subject_id, created_at)
select f.to_club_id, 'friendly_challenge', 'Friendly challenge',
       coalesce(cf.name, 'A manager') || ' has challenged you to a friendly, ' ||
         wat_when(f.kickoff_at) || '. Accept it or turn it down.',
       '/friendlies', f.id, f.created_at
  from friendlies f
  join clubs cf on cf.id = f.from_club_id
 where f.status = 'pending'
on conflict do nothing;

insert into public.notifications (club_id, kind, title, body, href, subject_id, created_at)
select f.from_club_id, 'friendly_accepted', 'Friendly accepted',
       coalesce(ct.name, 'They') || ' has accepted your friendly challenge. ' ||
         'Your match is confirmed for ' || wat_when(f.kickoff_at) || '.',
       coalesce('/match/' || f.match_id::text, '/friendlies'), f.id,
       coalesce(f.decided_at, f.created_at)
  from friendlies f
  join clubs ct on ct.id = f.to_club_id
 where f.status in ('accepted', 'played')
on conflict do nothing;

insert into public.notifications (club_id, kind, title, body, href, subject_id, created_at)
select f.to_club_id, 'friendly_called_off', 'Friendly called off',
       coalesce(cf.name, 'They') || ' has called off the friendly for ' ||
         wat_when(f.kickoff_at) || '.',
       '/friendlies', f.id, coalesce(f.decided_at, f.created_at)
  from friendlies f
  join clubs cf on cf.id = f.from_club_id
 where f.status = 'withdrawn'
on conflict do nothing;

insert into public.notifications (club_id, kind, title, body, href, subject_id, created_at)
select f.from_club_id, 'friendly_rejected', 'Friendly turned down',
       coalesce(ct.name, 'They') || ' has turned down your friendly for ' ||
         wat_when(f.kickoff_at) || '.',
       '/friendlies', f.id, coalesce(f.decided_at, f.created_at)
  from friendlies f
  join clubs ct on ct.id = f.to_club_id
 where f.status = 'rejected'
on conflict do nothing;
