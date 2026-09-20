-- 028_no_override_at_kickoff.sql
--
-- A MATCH STARTS WITH NO OVERRIDE (chat 41).
--
-- matches.home_formation / away_formation / home_tactic / away_tactic mean one
-- thing: a change the manager made DURING that match. Null means "whatever the
-- club has chosen".
--
-- The columns are older than that meaning. leagueCreator and apply_rollover
-- both filled them with '4-4-2' and 'balanced' at fixture creation, which was
-- harmless only while nothing read them. Migration 026 made the engine read
-- them -- and from that deploy every match in the game was played 4-4-2 and
-- balanced, whatever the club page showed. Ola lost and drew matches to it
-- before it was found. Rounds 31 to 36 of Season 5 were all played that way.
--
-- Rather than chase every writer -- leagueCreator, apply_rollover, and whatever
-- comes next -- the rule is enforced at the table. Nothing can set these at
-- creation time. Only the UPDATE in /api/match, during a live match, can.
--
-- apply_rollover still has '4-4-2' and 'balanced' written into its fixture
-- insert. The trigger makes that dead text. It is left alone deliberately: this
-- landed on rollover day and rewriting that function was not worth the risk.
-- Worth cleaning up later.

create or replace function public.matches_start_with_no_override()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  new.home_formation := null;
  new.away_formation := null;
  new.home_tactic    := null;
  new.away_tactic    := null;
  return new;
end;
$$;

drop trigger if exists matches_no_override_on_insert on matches;

create trigger matches_no_override_on_insert
before insert on matches
for each row execute function public.matches_start_with_no_override();
