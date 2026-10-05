-- 038_push_reminders.sql
--
-- A REASON TO COME BACK (chat 42, Ola).
--
-- WHY
--
-- Tactix FM had no way to tell a manager anything: no push, no service
-- worker, no manifest. Nothing in the app could ask anyone to return.
--
-- That matters most because of what shipped the same day. The team talk is
-- worth +3.42 points a season and lifts promotion from 17% to 27% -- but only
-- to a manager who is there in the hour before kick-off. With six kick-offs a
-- day, Monday to Saturday, remembering is the whole difficulty. The same is
-- true of everything else already built: the live match, the three pauses, the
-- substitutions and the tactic changes are all worth nothing to someone who
-- missed them.
--
-- WHAT IS HERE
--
--   push_subscriptions  one row per device a manager has allowed. A manager
--                       may have several (phone, laptop), so the key is the
--                       endpoint, not the manager.
--
--   push_sent           what has already gone out, so a cron that runs every
--                       five minutes cannot send the same reminder twice.
--                       This is the whole dedupe: one statement inserts the
--                       record and only a successful insert sends anything,
--                       so two overlapping runs cannot both get through.
--                       Read-then-write is the bug that has bitten this
--                       project three times.
--
-- Both cascade on delete. Migration 036 exists because one `transfers` row
-- with a plain `references` stopped a whole season rolling over; a reminder is
-- worth far less than that, so when a club or a match goes, its rows go too.
--
-- NOT TESTED ON A LOCAL POSTGRES -- no Postgres or Docker on the machine this
-- was written on. It is additive: two new tables and nothing existing is
-- touched.

create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  manager_id uuid not null,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now(),
  -- when a push last failed for good (410 Gone), so dead devices stop being
  -- retried for ever
  failed_at  timestamptz
);

create index if not exists push_subscriptions_manager_idx
  on public.push_subscriptions (manager_id);

create table if not exists public.push_sent (
  id         uuid primary key default gen_random_uuid(),
  match_id   uuid not null references public.matches(id) on delete cascade,
  club_id    uuid not null references public.clubs(id)   on delete cascade,
  kind       text not null,
  created_at timestamptz not null default now(),
  unique (match_id, club_id, kind)
);

-- The browser never reads either table. No policy is added, so the public key
-- sees nothing; everything goes through the routes with the service key.
alter table public.push_subscriptions enable row level security;
alter table public.push_sent enable row level security;
