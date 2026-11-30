/*
  115_a_player_can_be_renamed.sql

  Tactix FM: one table, so a name change can be undone.

  WHO RUNS IT: Ola, in the Supabase SQL editor.
  WHICH PROJECT: the bench first (zmbyehqbmvbooxrhxhkw). PRODUCTION only once
    the rename list itself has been reviewed and approved.
  WHAT IT DOES: WRITES. It creates one new table and nothing else. It does not
    rename anybody, does not read players, and does not touch a single
    existing row. The renames are a separate file, generated from the audit.

  WHY A TABLE AND NOT A COMMENT IN A PULL REQUEST.

  Nothing in this database has ever changed a player's name. `players.name` is
  written once, at generation, by replace_squad (003), apply_rollover (004),
  apply_ageing (031) and run_academy_intake (103), and no function, route or
  trigger has ever updated it -- which is why the name has been safe to copy
  into history and to credit goals by.

  The naming overhaul breaks that for a few hundred rows, once. A manager who
  looks at his squad tomorrow and finds a different man where M. Babatunde
  used to be deserves a straight answer to "what happened to him", and the
  only answer that survives a week is a record. So every change is written
  here, old name and new, with the reason the planner gave -- and 115_ROLLBACK
  puts every one of them back from this table alone.

  IT IS NAME-ONLY, AND THAT IS ENFORCED BY WHAT THE WRITER TOUCHES rather
  than promised in a comment: the generated rename file updates one column.
  Ids, attributes, ratings, ages, clubs, loans, appearances, goals, cards,
  coins and history are not mentioned in it.

  WHAT IT DELIBERATELY DOES NOT DO.

  It does not rewrite history. `transfers.swap_with_name`, `market_log.player_name`,
  `loans.player_name` and the `player` field inside `matches.commentary` all
  keep the name they were written with, because that is what they are for
  (071 made the same decision for club names, for the same reason). This
  table is the mapping that lets an old line be understood, not a licence to
  edit it. Migration 100 credits goals by `playerId` and only falls back to
  the name where an event carries no id, so a rename cannot move a goal.
*/

create table if not exists public.player_name_changes (
  id         uuid primary key default gen_random_uuid(),
  player_id  uuid not null references public.players(id) on delete cascade,
  old_name   text not null,
  new_name   text not null,
  /* why the planner chose him: which rule, and who kept the name instead */
  reason     text not null,
  /* the run this belonged to, so a rerun is recognisable and reversible on its own */
  batch      text not null,
  changed_at timestamptz not null default now()
);

alter table public.player_name_changes enable row level security;

/*
  NO POLICY, ON PURPOSE. Like market_log (007), this is a private record: the
  service role reaches it and anon does not. A manager is told about his own
  players by the explanation the release note carries, not by querying this.
*/

/*
  ONE ROW PER PLAYER PER RUN. A rename script that is run twice -- which is
  exactly what happens when a connection drops halfway -- must not leave two
  records of the same change, and must not record a second change from the
  new name to itself. The generated file inserts with
  `on conflict (player_id, batch) do nothing`, so the second run is a no-op
  rather than a mess.
*/
create unique index if not exists player_name_changes_once
  on public.player_name_changes (player_id, batch);

create index if not exists player_name_changes_player
  on public.player_name_changes (player_id, changed_at desc);

comment on table public.player_name_changes is
  'Every change ever made to players.name: old, new, why, and which run. '
  'Name-only. 115_ROLLBACK.sql restores from this table alone.';
comment on column public.player_name_changes.old_name is
  'The name he carried before the change. History keeps this name; the live '
  'row does not.';
comment on column public.player_name_changes.batch is
  'The run that made the change, e.g. "repetition-cleanup-2026-11-29". A '
  'rerun of the same batch changes nothing.';
