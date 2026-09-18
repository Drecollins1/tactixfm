-- 026_match_only_changes.sql
--
-- A SHAPE OR TACTIC CHOSEN DURING A MATCH BELONGS TO THAT MATCH ONLY.
-- (chat 41, Ola's decision)
--
-- Until now /api/match wrote a mid-match change straight onto the club, so a
-- reaction in the 70th minute became the club's permanent formation. Mid-match
-- a shape that does not fit the eleven on the pitch is deliberately allowed
-- (Ola's rule: advise, do not block) -- so the club was left set to a shape its
-- own side did not fit. The squad page then refused EVERY swap, a keeper for a
-- keeper included, because it judged the whole XI rather than the change.
--
-- Found live: Da Newbreed FC set to 4-2-3-1 with a 3-5-2 side, Kaduna Kings
-- set to 4-3-3 with a 4-4-2 side.
--
-- Null in these columns means "whatever the club has chosen", which is the
-- state every match starts in and the state it returns to next week.

alter table matches add column if not exists home_formation text;
alter table matches add column if not exists away_formation text;
alter table matches add column if not exists home_tactic text;
alter table matches add column if not exists away_tactic text;
