-- 020_managers_need_a_login.sql
--
-- Club Empire: a manager must have a login (chat 40).
-- Run in the Supabase SQL Editor on 15 September 2026.
-- This file is a RECORD of what is in the database.
--
-- managers.id has always held an auth.users id, but nothing enforced it. The
-- result was a row called "Real Test Manager" sitting in the database since
-- 8 September with 100,000 coins, no club and no way to log in -- deleted by
-- hand this morning. Signup also deletes the auth user when something goes
-- wrong partway through, which used to leave the manager row behind.
--
-- ON DELETE CASCADE is deliberate: it is what makes that rollback clean up
-- both halves rather than half of itself.
--
-- Checked first: no manager was without a login. Tested on a local Postgres --
-- a manager row with no login is refused, and deleting a login takes the
-- manager with it.
--
-- STILL OPEN, deliberately not decided here: deleting a manager leaves his
-- CLUB with claimed_by pointing at somebody who no longer exists. Whether that
-- club should be freed for the next signup or deleted with him is a design
-- question, not a constraint.

alter table public.managers
  add constraint managers_id_fkey
  foreign key (id) references auth.users (id) on delete cascade;
