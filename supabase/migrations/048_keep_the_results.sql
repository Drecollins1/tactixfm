-- 048_keep_the_results.sql
--
-- THE LEAGUE'S HISTORY IS BEING DELETED (chat 43).
--
-- A manager asked to see past results. Looking for where to read them from
-- turned up something worse than a missing screen: apply_rollover ends a
-- season with
--
--     delete from matches where season_id = v_old;
--
-- and has done since migration 004. Seven seasons have been played and seven
-- seasons of results are gone -- the matches table holds season 8 and nothing
-- else. Season 8 ends on the 11th, and on that rollover its 390 results go the
-- same way.
--
-- Those seven seasons cannot be recovered. This stops the eighth from joining
-- them.
--
-- A TRIGGER RATHER THAN A REWRITE
--
-- The obvious fix is to edit apply_rollover. It is a three-hundred line
-- all-or-nothing function that has been edited by hand in the SQL editor more
-- than once, so the version running is not necessarily the version in 004, and
-- replacing it wholesale from this file could quietly undo those edits.
--
-- A BEFORE DELETE trigger needs none of that. Whatever deletes a completed
-- match -- the rollover, a club being removed, a hand on the SQL editor -- the
-- result is written down first. It cannot be forgotten by a later change to
-- the function, which is a better guarantee than remembering to copy a line.
--
-- NAMES, NOT JUST IDS
--
-- A rollover deletes computer clubs and whole leagues as well as matches. If
-- the archive only held ids, a season's results would decay into rows about
-- clubs that no longer exist. So the names are copied in at the moment of
-- archiving and the ids are kept alongside them, nullable, for the clubs that
-- do survive.

create table if not exists public.match_archive (
  id            uuid primary key,
  season_id     uuid,
  season_number integer,
  league_id     uuid,
  league_name   text,
  round         integer,
  played_at     timestamptz,
  home_club_id  uuid,
  home_name     text,
  home_score    integer,
  away_club_id  uuid,
  away_name     text,
  away_score    integer,
  archived_at   timestamptz not null default now()
);

alter table public.match_archive enable row level security;

create index if not exists match_archive_season_idx
  on public.match_archive (season_id, league_id, round);
create index if not exists match_archive_club_idx
  on public.match_archive (home_club_id, away_club_id);

create or replace function public.archive_match()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  insert into match_archive (
    id, season_id, season_number, league_id, league_name, round, played_at,
    home_club_id, home_name, home_score, away_club_id, away_name, away_score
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
    old.away_score
  )
  on conflict (id) do nothing;
  return old;
end;
$function$;

drop trigger if exists archive_match_before_delete on public.matches;

create trigger archive_match_before_delete
  before delete on public.matches
  for each row
  when (old.status = 'completed')
  execute function public.archive_match();

/**
 * The seasons a club has results for, newest first, and which league it played
 * in each one. Past seasons come from the archive; the season being played now
 * is still in matches, so it is added on top.
 *
 * A club can change league between seasons -- that is what promotion is -- so
 * the league is whichever one THIS club played in that season rather than
 * whichever one it is in today.
 */
-- `is_current` rather than `current`: CURRENT is a keyword, and a column named
-- after one is the sort of thing that works until the one query where it does
-- not. Each half of the union is parenthesised because an ORDER BY inside a
-- UNION branch belongs to the whole union otherwise, and DISTINCT ON needs its
-- own ordering to pick the row it keeps.
create or replace function public.seasons_for_club(p_club uuid)
returns table (
  season_id uuid,
  season_number integer,
  league_id uuid,
  league_name text,
  is_current boolean
)
language sql
stable
set search_path to 'public'
as $function$
  (
    select distinct on (a.season_id)
           a.season_id, a.season_number, a.league_id, a.league_name, false
      from match_archive a
     where a.home_club_id = p_club or a.away_club_id = p_club
     order by a.season_id, a.played_at desc
  )
  union all
  (
    select distinct on (m.season_id)
           m.season_id,
           (select s.season_number from seasons s where s.id = m.season_id),
           m.league_id,
           (select l.name from leagues l where l.id = m.league_id),
           true
      from matches m
     where (m.home_club_id = p_club or m.away_club_id = p_club)
       and m.status = 'completed'
     order by m.season_id, m.match_date desc
  )
$function$;

revoke all on function public.seasons_for_club(uuid) from public, anon, authenticated;
grant execute on function public.seasons_for_club(uuid) to service_role;
