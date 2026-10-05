-- 037_team_talk.sql
--
-- THE PRE-MATCH TEAM TALK (chat 42, Ola's decision: the talk only, drifting
-- back to 50).
--
-- WHY
--
-- Managers who never log in have been promoted while managers who turn up
-- every day finished 8th and 15th. The reason is that every lever in the game
-- is PERSISTENT: a shape, a tactic, an instruction or a training focus set
-- once in week 1 is still working in week 8. Nothing in the engine could tell
-- an attentive manager from a dormant one, so attention was worth exactly
-- nothing.
--
-- The team talk is the first thing that has to be earned again before every
-- single match. Miss it and the side plays at 50, which is neutral -- never
-- worse. Turning up can only help; not turning up is not punished, it simply
-- pays nothing.
--
-- Morale has TWO parts (Ola's decision, chat 42). RESULTS lift and drop a side
-- whether or not anyone is watching -- a win lifts it, a heavy defeat drops
-- it, a draw does almost nothing -- because that is football and a dormant
-- club feels it too. THE TALK is the part only a manager who is there gets,
-- and it expires at kickoff. This table is the talk; results are derived from
-- recent form at kickoff by lib/morale.ts and stored nowhere.
--
-- WHAT IT IS WORTH
--
-- Measured by sim/season.ts over 200 full 38-round seasons (76,000 matches),
-- with the attentive and dormant clubs sharing one squad in one league so that
-- nothing but behaviour separates them:
--
--   attentive  56.1 points, 8.1th, promoted 27% of seasons
--   dormant    52.7 points, 10.4th, promoted 17% of seasons
--
-- +3.42 points a season (+/-1.72) and 2.3 league places. Top 3 of 20 clubs is
-- 15% by pure chance, so a dormant manager gets about chance and an attentive
-- one clearly beats it. Before morale both sat at chance, which was the
-- complaint this is answering.
--
-- (These are the numbers AFTER QUALITY_BASELINE fixed attributes quietly
-- costing 0.25 goals a match. The talk first measured +2.25 points and 22%
-- against 15%; more goals means a point of strength buys more, so it got
-- stronger without the dial being touched. Ola's decision: leave it. Nothing
-- in the SQL below changed -- only this record of what it is worth.)
--
-- IT IS A READ, NOT A BUTTON
--
-- There is one right answer per match and the manager has to work it out:
--
--   underdog  (his XI rated 3+ below theirs)  -> calm them down
--   even      (within 3 either way)           -> rally them
--   favourite (his XI rated 3+ above theirs)  -> demand more
--
-- Right answer: +15. Wrong answer: +3, which measures level, so a misread
-- costs nothing but earns nothing either -- turning up is never punished. The
-- club page already shows the opponent, so this is a read rather than a guess.
--
-- The function works the gap out ITSELF and never takes a number from the
-- caller, so nothing on the browser side can award itself a good talk.
--
-- NO MORALE COLUMN, ON PURPOSE
--
-- This table holds only the talk. Base morale is DERIVED from the club's last
-- six results every time it is needed, older results counting for less, by
-- moraleFromResults() in lib/morale.ts. Three things follow:
--
--   - "drifting back to 50" needs no code: a club that has not played lately
--     has only faded results left and the sum tends to nothing
--   - the kickoff path stays a pure READ, so nothing can be applied twice when
--     a match is REPLAYED after a tactic change or a substitution, which it
--     is. Read then write is the bug that has bitten this project three times
--     (league points, change announcements, the pause record)
--   - finish_matches() does not have to change. It is one all-or-nothing
--     statement paying points and coins, and it is the last function in this
--     app that should grow a new job
--
-- AND IT CANNOT BLOCK A ROLLOVER
--
-- Both foreign keys are `on delete cascade`. Migration 036 exists because a
-- single `transfers` row with a plain `references` stopped a whole season
-- rolling over. A talk is worth less than a transfer record: when a club goes,
-- its talks go with it.
--
-- NOT TESTED ON A LOCAL POSTGRES. The machine this was written on has neither
-- Postgres nor Docker, so the usual sandbox check could not be done. It is
-- additive and inert -- a new table and a function nothing calls yet -- so
-- running it changes no behaviour, but its logic is unproven until the route
-- that calls it exists and is exercised against real data.

create table if not exists public.team_talks (
  id         uuid primary key default gen_random_uuid(),
  match_id   uuid not null references public.matches(id) on delete cascade,
  club_id    uuid not null references public.clubs(id)   on delete cascade,
  choice     text not null check (choice in ('calm', 'rally', 'demand')),
  bonus      integer not null check (bonus between 0 and 40),
  created_at timestamptz not null default now(),
  unique (match_id, club_id)
);

create index if not exists team_talks_match_idx on public.team_talks (match_id);

-- The browser never reads this table directly; the match and club pages are
-- served what they need. No policy is added, so the public key sees nothing.
alter table public.team_talks enable row level security;

create or replace function public.give_team_talk(
  p_manager uuid,
  p_match   uuid,
  p_choice  text
)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare
  v_club   clubs%rowtype;
  v_match  matches%rowtype;
  v_opp    uuid;
  v_mine   numeric;
  v_theirs numeric;
  v_gap    numeric;
  v_right  text;
  v_bonus  integer;
begin
  if p_choice is null or p_choice not in ('calm', 'rally', 'demand') then
    return jsonb_build_object('ok', false, 'error', 'That is not one of the talks.');
  end if;

  select * into v_club from clubs where claimed_by = p_manager;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'You do not have a club.');
  end if;

  select * into v_match from matches where id = p_match;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'There is no such match.');
  end if;

  if v_club.id not in (v_match.home_club_id, v_match.away_club_id) then
    return jsonb_build_object('ok', false, 'error', 'That is not your match.');
  end if;

  if v_match.status <> 'scheduled' then
    return jsonb_build_object('ok', false, 'error', 'They have already gone out.');
  end if;

  if v_match.match_date - now() > interval '60 minutes' then
    return jsonb_build_object(
      'ok', false,
      'error', 'Too early. The team talk opens an hour before kick-off.'
    );
  end if;

  v_opp := case
             when v_match.home_club_id = v_club.id then v_match.away_club_id
             else v_match.home_club_id
           end;

  select coalesce(avg(overall_rating), 0) into v_mine
    from players where club_id = v_club.id and squad_role = 'Starting XI';
  select coalesce(avg(overall_rating), 0) into v_theirs
    from players where club_id = v_opp and squad_role = 'Starting XI';

  v_gap   := v_mine - v_theirs;
  v_right := case
               when v_gap <= -3 then 'calm'
               when v_gap >=  3 then 'demand'
               else 'rally'
             end;
  -- the BONUS, not a morale: base morale comes from recent results at kickoff.
  -- These two numbers are MORALE.talkRight and MORALE.talkWrong in
  -- lib/morale.ts and must be changed in both places together.
  v_bonus := case when p_choice = v_right then 15 else 3 end;

  -- One statement decides it. Two taps at once cannot both get through: the
  -- second finds the unique key taken and inserts nothing.
  insert into team_talks (match_id, club_id, choice, bonus)
  values (p_match, v_club.id, p_choice, v_bonus)
  on conflict (match_id, club_id) do nothing;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'error', 'You have already spoken to them before this match.'
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'bonus', v_bonus,
    'landed', p_choice = v_right,
    'gap', round(v_gap, 1)
  );
end
$function$;

revoke all on function public.give_team_talk(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.give_team_talk(uuid, uuid, text) to service_role;
