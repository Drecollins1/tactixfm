-- 047_pitch_adverts.sql
--
-- ADVERTISING BOARDS ROUND THE PITCH (chat 43, Ola: "there will be places for
-- people to advertise like actual football advertising at the boards on the
-- edge of the pitch").
--
-- Real inventory rather than decoration. Every match being watched is a shop
-- window, so the boards are rows in a table with a run of dates and a weight,
-- not strings hard-coded into the page.
--
-- WHAT A BOARD IS
--
-- Short text, two colours, and a weight saying how often it should come round
-- against the others. `starts_at` and `ends_at` make a campaign: a sponsor
-- buys a fortnight and it stops showing by itself. `impressions` counts how
-- many times the board has been served to someone opening a match, which is
-- the number a sponsor will ask for.
--
-- HOUSE ADVERTS
--
-- Seeded below with weight 1, so the boards are never blank. Anything sold
-- goes in above them at a higher weight and crowds them out naturally.
--
-- ROW LEVEL SECURITY IS ON, and there are no policies. The browser never reads
-- this table; /api/match serves the boards with the service key, which bypasses
-- RLS. Same shape as team_talks, push_subscriptions, alerts and offers. The
-- offers table was created by hand without this line and sat open to the world
-- for weeks (044), so it goes in the same migration as the table from now on.

create table if not exists public.adverts (
  id          uuid primary key default gen_random_uuid(),
  sponsor     text not null,
  body        text not null,
  bg          text not null default '#0B1712',
  fg          text not null default '#EDE7D9',
  weight      integer not null default 1 check (weight between 1 and 100),
  starts_at   timestamptz,
  ends_at     timestamptz,
  active      boolean not null default true,
  impressions bigint not null default 0,
  created_at  timestamptz not null default now()
);

alter table public.adverts enable row level security;

create index if not exists adverts_live_idx on public.adverts (active, starts_at, ends_at);

/**
 * The boards for one match, and the count of having shown them, in a single
 * statement. Weight decides how often a board comes round: a weight of 5 is
 * five times as likely to be drawn as a weight of 1, done by sorting on a
 * random number raised to the power of 1/weight, which is the usual trick for
 * a weighted sample without replacement.
 */
create or replace function public.take_adverts(p_count integer default 6)
returns table (id uuid, sponsor text, body text, bg text, fg text)
language plpgsql
set search_path to 'public'
as $function$
declare
  v_ids uuid[];
begin
  select array_agg(a.id) into v_ids
  from (
    select x.id
      from adverts x
     where x.active
       and (x.starts_at is null or x.starts_at <= now())
       and (x.ends_at is null or x.ends_at > now())
     order by random() ^ (1.0 / x.weight) desc
     limit greatest(1, least(p_count, 12))
  ) a;

  if v_ids is null then
    return;
  end if;

  update adverts set impressions = impressions + 1 where adverts.id = any(v_ids);

  return query
    select a.id, a.sponsor, a.body, a.bg, a.fg
      from adverts a
     where a.id = any(v_ids);
end;
$function$;

revoke all on function public.take_adverts(integer) from public, anon, authenticated;
grant execute on function public.take_adverts(integer) to service_role;

-- house boards, so the pitch is never bare
insert into public.adverts (sponsor, body, bg, fg, weight)
select * from (values
  ('Tactix FM', 'TACTIX FM · MANAGE YOUR CLUB', '#0B1712', '#E9A13B', 1),
  ('Tactix FM', 'BRING A FRIEND · TACTIX FM', '#0B1712', '#EDE7D9', 1),
  ('Tactix FM', 'THE WINDOW IS OPEN · MAKE AN OFFER', '#132019', '#7CF2A8', 1),
  ('Tactix FM', 'TEAM TALKS WIN POINTS', '#132019', '#EDE7D9', 1),
  ('Tactix FM', 'ADVERTISE HERE', '#E9A13B', '#0B1712', 1),
  ('Tactix FM', 'TRAIN HARD · PLAY SUNDAY', '#0B1712', '#5FB3F2', 1)
) as v(sponsor, body, bg, fg, weight)
where not exists (select 1 from public.adverts);
