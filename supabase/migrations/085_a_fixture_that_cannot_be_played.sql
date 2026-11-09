-- 085_a_fixture_that_cannot_be_played.sql
--
-- Tactix FM: a club that cannot field a side loses the fixture (chat 60).
--
-- NOT APPLIED ANYWHERE YET. Prepared for review with the match policy.
--
-- WHY. Today MIN_PLAYERS is 3, and below that playMatch throws, the
-- scheduler catches it into a failed[] list, and the fixture stays
-- `scheduled` for ever -- the cron retries it every minute, indefinitely.
-- There is no forfeit, walkover or abandonment anywhere in the game. An
-- unplayable match therefore stalls the season it is in.
--
-- Ola's decisions, chat 60:
--
--   one side short   3-0 to the opponent, three league points
--   both sides short a clearly labelled DOUBLE FORFEIT, zero points each,
--                    and it must not count or display as an ordinary draw
--   either way       no player statistics, no fatigue, no injury rolls and
--                    no match-result coins, because no football was played
--
-- THE DRAW PROBLEM. A double forfeit stored as 0-0 with drawn + 1 is
-- indistinguishable from a goalless game, and would hand both clubs a point
-- in every table that counts points from wins and draws. So it increments
-- neither `drawn` nor the goal columns, and a new `forfeited` counter keeps
-- the row self-consistent:
--
--   played = won + drawn + lost + forfeited
--
-- which is what the table page can rely on instead of inferring a draw from
-- the gap.

-- ---------------------------------------------------------------- columns

alter table public.matches
  add column if not exists forfeit text
    check (forfeit is null or forfeit in ('home', 'away', 'both'));

-- the archive has to carry it or the label dies at the first rollover
alter table public.match_archive
  add column if not exists forfeit text;

-- played = won + drawn + lost + forfeited
alter table public.league_clubs
  add column if not exists forfeited integer not null default 0;

comment on column public.matches.forfeit is
  'which side could not field the minimum: home, away, both, or null for a real match';
comment on column public.league_clubs.forfeited is
  'double forfeits: counted in played, but never a win, draw or loss';

-- ------------------------------------------------------- the archive trigger
--
-- 048 archives a match on DELETE and names its columns one by one, so the new
-- column has to be added there or it is dropped at the rollover. Re-created
-- in full rather than patched, so the whole insert can be read in one place.

create or replace function public.archive_match()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  insert into match_archive (
    id, season_id, season_number, league_id, league_name, round, played_at,
    home_club_id, home_name, home_score, away_club_id, away_name, away_score,
    forfeit
  )
  values (
    old.id,
    old.season_id,
    (select s.season_number from seasons s where s.id = old.season_id),
    old.league_id,
    (select l.name from leagues l where l.id = old.league_id),
    old.round,
    old.match_date,
    old.home_club_id,
    (select c.name from clubs c where c.id = old.home_club_id),
    old.home_score,
    old.away_club_id,
    (select c.name from clubs c where c.id = old.away_club_id),
    old.away_score,
    old.forfeit
  )
  on conflict (id) do nothing;
  return old;
end;
$$;

-- the trigger itself is unchanged (048): before delete, when completed.

-- ------------------------------------------------------------ the resolution
--
-- ONCE, AND ONLY ONCE. The scheduler runs every minute and may overlap
-- itself, so this must be safe to call twice at the same instant with the
-- same fixture.
--
-- The guard is the claiming UPDATE itself, not a check before it:
--
--   update matches set ... where id = p_match and status = 'scheduled'
--
-- At READ COMMITTED that statement takes the row lock and re-checks its own
-- WHERE clause against the committed row, so of two concurrent callers
-- exactly one matches and the loser updates nothing and returns claimed
-- false. A `select ... then update` would let both through -- the mistake
-- 084 was written to fix, and it is the same mistake here.
--
-- Everything else happens inside the same transaction as the claim, so the
-- league table can never move without the fixture moving with it.

create or replace function public.resolve_forfeit(p_match uuid, p_side text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_match   matches%rowtype;
  v_home    integer;
  v_away    integer;
begin
  if p_side is null or p_side not in ('home', 'away', 'both') then
    raise exception 'BAD_SIDE: expected home, away or both';
  end if;

  -- 3-0 against whoever could not play; 0-0 when neither could
  v_home := case p_side when 'away' then 3 else 0 end;
  v_away := case p_side when 'home' then 3 else 0 end;

  -- THE CLAIM. Matches nothing if somebody already resolved this fixture.
  update matches
     set status     = 'completed',
         forfeit    = p_side,
         home_score = v_home,
         away_score = v_away,
         -- NOTHING MAY PICK THIS UP AGAIN. finish_matches() and
         -- restoreFinished() both look for status = 'live', so the status
         -- alone is enough today; the flags are set as well so that a
         -- function written later which keys off them cannot tire a squad
         -- or add points for a fixture that was never played.
         stats_applied   = true,
         fatigue_applied = true
   where id = p_match
     and status in ('scheduled', 'pending')
  returning * into v_match;

  if not found then
    return jsonb_build_object('claimed', false);
  end if;

  -- ---- the league table, in the same transaction as the claim
  if p_side = 'both' then
    -- played, and nothing else. NOT a draw: no point, no goal, no `drawn`.
    update league_clubs
       set played = played + 1, forfeited = forfeited + 1
     where league_id = v_match.league_id
       and club_id in (v_match.home_club_id, v_match.away_club_id);
  else
    -- the club that could not play
    update league_clubs
       set played = played + 1, lost = lost + 1, goals_against = goals_against + 3
     where league_id = v_match.league_id
       and club_id = case p_side when 'home'
                       then v_match.home_club_id else v_match.away_club_id end;
    -- and the one that turned up
    update league_clubs
       set played = played + 1, won = won + 1,
           goals_for = goals_for + 3, points = points + 3
     where league_id = v_match.league_id
       and club_id = case p_side when 'home'
                       then v_match.away_club_id else v_match.home_club_id end;
  end if;

  -- NOTHING ELSE IS TOUCHED. No apps, goals, assists or clean sheets; no
  -- freshness; no injured_for; no coins. There was no football in it.

  return jsonb_build_object(
    'claimed', true,
    'match', v_match.id,
    'side', p_side,
    'home_score', v_home,
    'away_score', v_away
  );
end;
$$;

revoke all on function public.resolve_forfeit(uuid, text) from public, anon, authenticated;
grant execute on function public.resolve_forfeit(uuid, text) to service_role;
