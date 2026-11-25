-- 113_DISPLAY_SEASON_CHECK.sql -- READ-ONLY. Run on PRODUCTION at any time
-- after 113 is installed, and again on the day anybody proposes switching
-- wages on.
--
-- WHO RUNS IT: Ola, in the Supabase SQL editor. IT READS ONLY: every row is
-- a select, it creates nothing and changes nothing.
--
-- ===========================================================================
-- IT ASKS EXACTLY WHAT ACTIVATION ASKS
-- ===========================================================================
--
-- Every row below comes from wage_readiness() and wage_window_blocker(),
-- which are the same two functions 113_ACTIVATE.sql refuses on. A verdict
-- here that says READY and an activation that then refuses would mean the
-- two were asking different questions; they cannot, because there is only
-- one set of questions and this prints it.
--
-- THE VERDICT ROW IS >>> READY. Everything under it is the working, one
-- condition per row, with its own yes or no. A row whose code begins "note"
-- is never a blocker -- it is there so the verdict can be understood,
-- including who was excluded from it and why.
--
-- WHAT THE CONDITIONS MEAN
--
--   a_installed     113 is here.
--   b_withdrawn     and has not been withdrawn from this database.
--   c_charging      wages are not already on.
--   d_ui_live       the deploy that SHOWS the bills has been recorded, by
--                   113_UI_LIVE.sql. The database cannot tell whether a
--                   manager could see anything; somebody has to look and say
--                   so. The season is measured from that moment.
--   e_elapsed       seven days of it, a season being seven real days.
--   f_coverage      every league match a managed club played since then
--                   produced a statement. That is what proves the bills were
--                   recorded THROUGHOUT rather than for a while.
--   g_full_season   at least one club has played a whole season's worth of
--                   matches since the display began -- counted from THAT
--                   club's own fixtures, because Bronze League 2 was created
--                   mid-season with twelve fixtures in total.
--   h_zero_charge   not one coin charged, relieved, owed or repaid, no
--                   ledger row, no claim, no grant, no hardship episode and
--                   no charge statement. All of it, not two columns of it.
--   i_integrity     every claimed club has a manager who exists, so the
--                   launch grant can actually reach everybody.
--
--   note_newjoiners clubs that joined part-way through. They are EXCLUDED
--                   from g_full_season on purpose: a manager signing up must
--                   not postpone everybody else indefinitely. They still
--                   have to satisfy f_coverage for the matches they played.
--
-- NONE OF THIS AUTHORISES ANYTHING. Switching wages on is 113_ACTIVATE.sql,
-- which is a separate approval on a separate day.

select '>>> READY' as code,
       case when public.wage_activation_blocker() is null
            then 'YES -- every condition below is met'
            else 'NO' end as item,
       coalesce(public.wage_activation_blocker(),
                'and the release window is open as well') as value,
       public.wage_activation_blocker() is null as ok
union all
select code, item, value, ok from public.wage_readiness()
union all
select 'z_window', 'the release window',
       coalesce(public.wage_window_blocker(), 'open'),
       public.wage_window_blocker() is null
union all
select 'z_read_at', 'read at (WAT)',
       to_char(now() at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI:SS'),
       true
order by code
