-- 113_UI_LIVE.sql -- record that the app showing the bills is live.
--
-- WHO RUNS IT: Ola, once, after the deploy that carries the wage screens is
-- up and he has looked at one. IT WRITES one timestamp and nothing else. It
-- charges nobody and it switches nothing on.
--
-- ===========================================================================
-- WHY A TIMESTAMP NEEDS A FILE OF ITS OWN
-- ===========================================================================
--
-- The approved display-only season is a season in which every bill is SHOWN.
-- A statement in match_finances is not a bill in front of a manager: the
-- database can prove the rows exist and cannot prove anybody could see them.
-- Applying the migration and deploying the app are two acts, days apart if
-- the release window and the deploy window do not line up, and the season
-- that matters begins at the second one.
--
-- So the deploy is recorded here, by somebody who has looked, and the
-- readiness check measures the season from this moment rather than from the
-- migration. Until it is set, wage_readiness() says so and refuses --
-- "cannot measure" rather than a number that would be wrong.
--
-- BEFORE YOU RUN IT, actually look:
--
--   * open the game as a manager and find the Wages card on the club page.
--     It should read "Wages are not being taken yet" and give a figure.
--   * the ticker should carry "Players' wages are coming".
--   * /guide#wages should be there.
--
-- If any of that is missing the deploy is not carrying the wage screens, and
-- recording it here would start a clock on a season nobody is being shown.

begin;

do $do$
declare v_at timestamptz;
begin
  if to_regclass('public.wage_system') is null then
    raise exception '113_UI_LIVE: 113 is not installed on this database.';
  end if;

  select ui_live_at into v_at from public.wage_system;
  if v_at is not null then
    raise exception
      '113_UI_LIVE: already recorded, at % WAT. The display-only season is '
      'measured from there. If that is wrong, it is a deliberate correction '
      'and not a re-run.',
      to_char(v_at at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI');
  end if;

  if exists (select 1 from public.wage_activation) then
    raise exception
      '113_UI_LIVE: wages are already being charged. Recording the display '
      'season now would be recording it after the fact.';
  end if;

  update public.wage_system set ui_live_at = now();
  raise notice '113_UI_LIVE: the display-only season starts now, % WAT',
    to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI');
end $do$;

commit;

-- and what it now says, read-only
select code, item, value, ok from public.wage_readiness() order by code;
