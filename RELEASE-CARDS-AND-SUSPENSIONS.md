# Releasing cards and suspensions

**Nothing in this document has been done.** No production write, no
migration applied to production, no activation, nothing merged, nothing
deployed, and Release B's minimum-side enforcement stays off. This is the
procedure and the rollback, written down to be reviewed before any of it is
run. Every step that touches production is yours to run; I will not run
one.

The policy, the evidence and the limitations are in
[CARDS-AND-SUSPENSIONS.md](CARDS-AND-SUSPENSIONS.md). This is only the day.

---

## 1. The release candidate

| | |
|---|---|
| branch | `cards-and-suspensions` |
| commit | the tip of that branch — the commit this document arrived in |
| migrations | **089, 090, 091, 092, 093, 094, 095, 096, 097** |
| activation | one call: `select public.activate_discipline();` |
| app | `lib/kickoffGate.ts` (new), `lib/playMatch.ts`, `lib/squadShape.ts`, `app/api/simulate-due/route.ts`, `app/api/play/route.ts`, `app/api/squad/route.ts`, `app/api/match/route.ts`, `app/squad/page.tsx` |
| out of scope | Release B; the 11 November 2026 audit's three drifted functions (`apply_rollover`, `cover_injuries`, `announce_change`) and its six production-only ones; legacy reds without `redKind`, which stay unresolved |

**The approved policy in one line:** a straight red is three matches, a
second yellow one, every fifth yellow one; bans are league-only; a
suspended man may play friendlies; the side is covered automatically before
a league kickoff; everything is cleared at the season rollover; and
**suspensions start prospectively at activation.**

**The bench evidence, all with recorded originals and restoration read back
field by field:** `kickoff-hold` 27, `friendly-eligibility` 25,
`prospective-start` 24, `badge-shot` 3, `discipline-journey` 69,
`ban-timeline` 56, `discipline-e2e` 21, `sent-off-e2e` 12, `second-yellow`
9, `cards-identity` 24, plus `queue-e2e` for the three substitution
functions 095 rewrites. `npx next build` clean.

---

## 2. The capture, which is the rollback

### Why I have not taken it: a missing credential, not a refusal

Reading production is permitted and I would have run this. What is on this
machine is:

- this worktree: **bench credentials only** — by design, so that nothing
  here can reach production at all;
- the main checkout's `.env.local`: production's Supabase **URL and
  service_role key**, and no Postgres connection string;
- no Supabase CLI session and no access token (`~/.supabase` holds only
  telemetry).

The service_role key is not enough. PostgREST exposes the `public` schema,
not the catalogue: there is no `pg_proc` in the project's OpenAPI document
and an RPC call for `pg_get_functiondef` answers **404**. So the definitions
cannot be read over HTTP with what is here. **That is a missing database
credential and nothing else** — no part of this is something I am declining
to do.

**Two ways to close it, neither of which puts a credential in a chat
message.** The second needs nothing but the SQL editor.

### Path A — the SQL editor (no credential anywhere)

**You run this on PRODUCTION (`wsqkmdopnqsipteswngx`) in the Supabase SQL
editor. It READS only: it reads the catalogue and no game row, and writes
nothing.** It returns one row and one column — a JSON document. Click the
cell, copy it, and save it in the worktree as `.release/production.json`.

```sql
select jsonb_pretty(jsonb_build_object(
  'capturedAt', now(),
  'database',   current_database(),
  'benchMarker', to_regclass('public.__tactix_test_only')::text,
  'functions', coalesce((
    select jsonb_agg(jsonb_build_object(
             'name',       p.proname,
             'identity',   p.oid::regprocedure::text,
             'definition', pg_get_functiondef(p.oid),
             'body',       p.prosrc,
             'owner',      pg_get_userbyid(p.proowner),
             'security',   case when p.prosecdef then 'definer' else 'invoker' end,
             'config',     to_jsonb(p.proconfig),
             'acl',        p.proacl::text,
             'grants', jsonb_build_object(
               'anon',          case when to_regrole('anon') is null then null
                                     else has_function_privilege('anon', p.oid, 'EXECUTE') end,
               'authenticated', case when to_regrole('authenticated') is null then null
                                     else has_function_privilege('authenticated', p.oid, 'EXECUTE') end,
               'service_role',  case when to_regrole('service_role') is null then null
                                     else has_function_privilege('service_role', p.oid, 'EXECUTE') end,
               'public',        has_function_privilege('public', p.oid, 'EXECUTE')))
           order by p.proname, p.oid)
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('activate_discipline', 'apply_due_discipline',
                         'apply_match_discipline', 'ban_summary',
                         'clear_discipline_at_rollover', 'cover_suspensions',
                         'exclude_old_engine_match', 'flush_sub_queue',
                         'is_suspended', 'make_sub', 'sent_off_in',
                         'set_lineup', 'set_sub_queue', 'took_part')), '[]'::jsonb),
  'columns', coalesce((
    select jsonb_agg(jsonb_build_object(
             'table_name', table_name, 'column_name', column_name)
           order by table_name, column_name)
      from information_schema.columns
     where table_schema = 'public'
       and (table_name, column_name) in (
         ('players','ban_matches'), ('players','ban_since'), ('players','ban_reason'),
         ('players','bans'), ('players','yellows_season'),
         ('matches','discipline_applied'), ('seasons','discipline_cleared_at'))), '[]'::jsonb),
  'disciplineActivationTable', to_regclass('public.discipline_activation')::text
))::text as capture;
```

That query is generated from the migrations, so it cannot go stale:
`npx --yes tsx sim/capture-definitions.ts --print-sql` writes the current
one to `.release/capture.sql`. It carries **definitions, signatures
(`identity`), owners, security settings, `search_path` config, the raw ACL
and the four grants that matter**, which is everything the comparison and
the rollback need.

Then, with the file saved, either of us runs this — it touches no database:

```bash
npx --yes tsx sim/capture-definitions.ts --from .release/production.json --expect wsqkmdopnqsipteswngx
```

It writes `.release/wsqkmdopnqsipteswngx-before.sql` — the definitions with
their grants, which **is** the rollback — and `…-before.json`, and prints
the comparison. It refuses if the capture carries the bench marker, so a
bench file cannot be mistaken for production.

### Path B — straight at the database

If you would rather I took it directly: put the production connection
string in **`.env.capture.local`** in the worktree (gitignored, never
committed, and not something to paste into a chat message), and the same
tool reads it:

```bash
npx --yes tsx sim/capture-definitions.ts --expect wsqkmdopnqsipteswngx
```

It puts the session into `default_transaction_read_only` at the server and
stops if the server will not agree, so the connection cannot write even by
mistake.

### Proven today, end to end, on the bench

The query was run against the bench, its single cell saved to a file, and
the tool read that file and produced both outputs and the comparison — the
same path, with the same code, on a project shaped like production.

### What to look for in the comparison

Four functions are replaced by this release and all four have a pre-089
definition in the repository:

| function | the repository's last pre-089 definition |
|---|---|
| `set_lineup(uuid, uuid[], uuid[])` | `006_coins_and_lineup.sql` |
| `make_sub(uuid, uuid, uuid, uuid)` | `025_no_injured_substitute.sql` |
| `set_sub_queue(uuid, uuid, jsonb)` | `078_substitutions_at_a_stoppage.sql` |
| `flush_sub_queue(uuid, integer)` | `081_queued_substitutions_are_announced.sql` |

**If any of the four says DIFFERS, stop and look at it.** 089, 091 and 095
rebuild those four from the repository's text, so a production-only
difference would be overwritten silently — which is the exact failure the
audit exists to prevent. A difference is not necessarily wrong; it is
something to understand before it is replaced. The other ten are new and
can differ from nothing.

Expect every grant to read `service_role` and nothing else. If any of the
four is executable by `anon` or `authenticated` today, say so before we go
on: the release sets them to `service_role` only, which would be a real
change in who can call them.

---

## 3. The order

### Step 0 — choose the window (a read)

Production plays ten fixtures a round, six minutes apart, each live for
about seven minutes, with two hours between rounds. That shape is where to
look for a gap — it is **not** the check. The check is step 3.

### Step 1 — capture and compare

Section 2. Nothing else proceeds until this is done and read.

### Step 2 — apply the migrations (WRITES)

**You run these on PRODUCTION (`wsqkmdopnqsipteswngx`) in the Supabase SQL
editor. They WRITE.** Each file whole, in this order, each one once:

```
089_a_man_sent_off_takes_no_further_part.sql
090_cards_that_follow_a_player.sql
091_a_ban_a_manager_cannot_route_around.sql
092_one_ban_at_a_time_in_the_order_they_were_earned.sql
093_a_ban_is_served_by_a_match_he_missed.sql
094_two_fixtures_one_player.sql
095_a_league_ban_is_a_league_ban.sql
096_the_policy_starts_here.sql
097_a_match_the_old_engine_played.sql
```

Two of them write data as well as schema, and both are deliberate:

- **091** sets `seasons.discipline_cleared_at = now()` for every season that
  is already closed. Without it the first rollover tick would walk
  backwards through old seasons clearing live bans.
- **096** creates the activation table and the activation function. **It
  draws no boundary on its own** — that is step 4.

This step may be done well before the rest. Nothing in the running game
calls the new functions (see "why the gap is safe" below), and 089's
dismissal rule is the one thing that starts applying immediately, which is
approved policy and wanted either way.

### Step 3 — the fresh window check, minutes before activating (a read)

**You run this on PRODUCTION. It READS only.** Immediately before
activating — not an hour earlier, and not from the schedule in your head:

```sql
select
  (select count(*) from matches where status in ('live','in_progress')) as playing,
  (select min(match_date) from matches
    where status = 'scheduled' and match_date > now())                  as next_kickoff,
  (select extract(epoch from (min(match_date) - now()))/60 from matches
    where status = 'scheduled' and match_date > now())                  as minutes_to_next;
```

**Both must hold, or you do not activate:**

- `playing` is **0**; and
- `minutes_to_next` is **at least 45**.

Forty-five is not the length of the work — the activation is one statement
and a merge takes a few minutes — it is the margin that makes the next two
steps uninterruptible. If the number is smaller, wait for the next gap.
`activate_discipline()` independently refuses while anything is live, but
it cannot know what is about to kick off, which is why this check exists.

### Step 4 — draw the boundary (WRITES)

**You run this on PRODUCTION. It WRITES: it sets
`matches.discipline_applied = true` on every match already played, and
writes one row recording that it did.**

```sql
select public.activate_discipline();
```

Copy the answer into the release notes. It reports `activatedAt` (the
boundary), `matchesExcluded`, `newestExcluded`, `dueAndStillToPlay` and
`playersCarryingAtActivation`, **which must be 0**.

What it does and does not do:

- it marks every match whose status is not `scheduled` as already through
  discipline, so no ban and no yellow can come from football played before
  the boundary;
- it **refuses** while any match is `live` or `in_progress`;
- a **scheduled** fixture is never touched, including one already past its
  kickoff time: it has not been played, so it is the first football the
  policy applies to;
- it touches **nothing else** — commentary, statistics, scores, dates, the
  league table and the archive are exactly as they were;
- run twice it changes nothing and answers `already`.

### Step 5 — deploy, immediately (WRITES, and it is public)

Merging `cards-and-suspensions` into `main` deploys to production and
reaches about sixteen real managers. That is yours to approve and yours to
press. **It follows step 4 by minutes, in the same gap.**

### Step 6 — the gap check, the moment the deployment is live (a read)

**You run this on PRODUCTION. It READS only.**

```sql
select m.id, m.status, m.started_at, m.match_date
  from matches m, discipline_activation a
 where m.status <> 'scheduled'
   and coalesce(m.started_at, m.match_date) >= a.activated_at
 order by coalesce(m.started_at, m.match_date);
```

Every row is a match that started after the boundary. **Each one is either
a match the NEW code started — fine, it is a post-activation match in full
— or a match the old engine started in the gap, which must be excluded by
name.** If the list is empty, there is nothing to do and the release is
done.

### Step 7 — watch the first round (reads)

The scheduler's reply now carries `disciplined`, `waiting` and
`waitingDetail`. A fixture waiting a minute or two is ordinary; one waiting
twenty minutes raises a `kickoff-held` alert. After the first round,
`select count(*) from players where ban_matches > 0` should be a small
number you can tie to red cards in that round's commentary.

---

## 4. The gap between activation and deployment

### Why the gap is safe in itself

`apply_due_discipline`, `apply_match_discipline`, `cover_suspensions`, the
kickoff gate and `activate_discipline` have exactly one caller between
them, and it is the code **in this branch**. The version running on
production at step 4 has never heard of any of them: it finishes matches,
covers injuries and kicks off, and that is all. So the new functions sit
unused for as long as the gap lasts, and no tick can impose the season's
history. **That is why the deploy is step 5 and not step 1.**

### What is NOT safe about it, and the rule

The old scheduler **can still start a fixture** after
`activate_discipline()` returns. That fixture would be played by the old
engine — no pre-kickoff cover, no gate, nobody taken out of a side — and
then, the moment the new code arrives, disciplined as though it had been
played under the new rules. That is the one way a match can be silently
treated as a fully supported post-activation match when it was not.

**The rule: a match the old engine played after the boundary is never left
to be disciplined. It is excluded by name and written on the record, or the
release does not proceed.**

```sql
select public.exclude_old_engine_match('<match id>');
```

**You run that on PRODUCTION. It WRITES**, the same single column the
activation writes, and appends the id to
`discipline_activation.old_engine_matches` so the release notes say which
matches these were and why. It is guarded at both ends: it refuses a
fixture that has not been played (`NOT_STARTED`), it refuses a match from
before the boundary (`BEFORE_THE_BOUNDARY` — the activation covers that
one), it refuses entirely if there is no boundary yet (`ACTIVATION_FIRST`),
and run twice it changes nothing. It exists so that this is a named,
guarded, recorded step rather than a hand-written UPDATE on production at
the worst possible moment.

### What stops the release

| what happens | what you do |
|---|---|
| step 3 says anything is `playing`, or under 45 minutes to the next kickoff | **do not activate.** Wait for the next gap. |
| a fixture starts between step 4 and step 5 | **stop: do not merge.** Let the round finish under the old engine, exclude each of those matches with `exclude_old_engine_match`, then go back to step 3 and deploy in the next gap. |
| the deployment fails, or is not confirmed live within 20 minutes of activation | treat it as the row above: **no merge**, watch for started fixtures, exclude any, retry from step 3 in the next gap. The database is already activated and that is harmless — nothing calls the new functions until the deploy lands. |
| step 6 lists a match that started before the deployment was live | exclude it by name, before or immediately after it completes, and put the id in the release notes. |
| anything else surprises you | the release is two statements and a merge; stopping costs nothing and the rollback in section 5 is there. |

**The one thing not to do** is deploy into a round that the old engine has
already started. Nothing in the game will complain, the matches will be
disciplined as though they had been covered, and the first anyone will know
is a manager asking why a man he never saw sent off is suspended.

---

## 5. Rollback

**From the capture, not from the repository.**
`.release/wsqkmdopnqsipteswngx-before.sql` holds production's own
definitions with its own grants; running it puts those four functions back
exactly as they were found.

### Rolling back the application alone

Promoting the previous deployment in Vercel is the fastest move, and it is
**not** a clean undo. The previous application still calls `set_lineup`,
`make_sub`, `set_sub_queue` and `flush_sub_queue`, and this release has
replaced all four. What it stops and what it does not:

**Stops**, because nothing calls them any more: imposing bans
(`apply_due_discipline`), serving them, the pre-kickoff cover, the kickoff
hold, the squad badges, and the new messages. Counters already on player
rows freeze where they are.

**Stays active, at the database, under the old application:**

- **089's dismissal rule.** `make_sub`, `set_sub_queue` and
  `flush_sub_queue` still refuse to bring on or replace a man who has been
  sent off in that match. That is approved policy and is usually wanted —
  but the old app has no `SENT_OFF` in its message table, so the manager
  sees an unexplained failure rather than a sentence.
- **095's league-suspension refusals in those same three functions.** Any
  player carrying `ban_matches > 0` cannot be brought on in a league match
  — while nothing covers him out of the side beforehand, nothing shows a
  badge, and nothing counts the ban down, because serving only happens in
  the new discipline pass. A frozen, invisible, permanent refusal.
- **`clear_discipline_at_rollover` is no longer called**, so a season
  rollover under the old app would not clear bans either.

**So the decision rule is:**

**You run this on PRODUCTION. It READS only.**

```sql
select count(*) as carrying from players where coalesce(ban_matches, 0) > 0;
```

- **`carrying` is 0** — an application-only rollback is enough. Nobody can
  hit a suspension refusal, and all that is left is 089's dismissal rule,
  which is approved. Keep the schema; the release can be tried again.
- **`carrying` is above 0** — an application-only rollback is **not**
  enough. Restore the captured definitions of the four functions as well
  (below), which is what takes the refusals out; the ban columns then sit
  there as inert data until the schema comes out or the release is retried.
  Clearing those bans instead is a decision about real squads, so it is
  yours, not a step in this document.

### Restoring the captured definitions (WRITES)

**You run this on PRODUCTION. It WRITES.** In this order:

1. roll the application back first, so nothing is calling what is about to
   change under it;
2. run `.release/wsqkmdopnqsipteswngx-before.sql` — the captured
   definitions and grants for `set_lineup`, `make_sub`, `set_sub_queue` and
   `flush_sub_queue`. `sent_off_in` stays on the project but nothing calls
   it any more, so it is inert.

That is the whole of what is needed to put the game's behaviour back. The
columns and the new functions can stay: unused, they do nothing.

### Taking the schema out too (WRITES)

Only if you want the project back as it was. After the two steps above:

```sql
drop function if exists public.exclude_old_engine_match(uuid);
drop function if exists public.activate_discipline();
drop table    if exists public.discipline_activation;
drop function if exists public.took_part(jsonb, text, uuid);
drop function if exists public.ban_summary(jsonb);
drop function if exists public.cover_suspensions(uuid);
drop function if exists public.clear_discipline_at_rollover(uuid);
drop function if exists public.apply_due_discipline(integer);
drop function if exists public.apply_match_discipline(uuid);
drop function if exists public.is_suspended(uuid);
drop function if exists public.sent_off_in(uuid, uuid);
alter table public.players drop column if exists bans;
alter table public.players drop column if exists ban_reason;
alter table public.players drop column if exists ban_since;
alter table public.players drop column if exists ban_matches;
alter table public.players drop column if exists yellows_season;
alter table public.matches drop column if exists discipline_applied;
alter table public.seasons drop column if exists discipline_cleared_at;
```

**Two things that do not come back on their own.** 091's backfill of
`seasons.discipline_cleared_at` goes with the column, so there is nothing
to undo. And dropping `discipline_applied` takes the exclusion with it: if
the release is tried again later, **the activation must be run again**,
because every match would once more arrive as outstanding.

**What a rollback cannot undo** is a suspension a manager has already seen
and played around. Bans imposed between the deploy and the rollback vanish
with the columns; the cards stay in the commentary, which is where they
always were.

---

## 6. The announcement — a draft, not sent

Thresholds, league-only, the cover, the reset and the prospective start, in
the game's own voice. **Nothing has been sent and nothing is scheduled.**
Where it goes — the in-game notice, the inbox, or the group — is yours.

> **Cards now count.**
>
> From today, cards carry a suspension.
>
> - A **straight red** is three league matches.
> - A **second yellow** in the same match is one.
> - Every **fifth yellow** across the season is one more.
>
> **Suspensions are for league matches only.** A suspended player can still
> play in a friendly, and a friendly never adds to a ban or works one off.
>
> **You do not have to do anything.** If a suspended man is in your side
> when a league match kicks off, the game takes him out and sends on the
> best eligible replacement in his position, and tells you who came in. His
> suspension shows on your squad screen with the reason and the number of
> league matches left.
>
> **Everything is wiped at the end of the season.** Yellows and suspensions
> are cleared at the rollover; nobody carries a ban into a new season.
>
> **None of it is backdated.** Cards shown before today count for nothing —
> they stay in the match records, but no one starts the day suspended. It
> begins with the next match you play.

---

## 7. Blockers

**One, and it is the capture.** Section 2 has not been done, and I cannot
do it: there is no production database credential on this machine, and the
service_role key cannot read the catalogue. It is a missing credential, not
a prohibition — reading production is permitted, and either path in section
2 clears it in ten minutes without a credential going into a chat message.

Until the capture exists and those four functions have been compared, there
is no rollback and no evidence the release is not about to overwrite
something nobody has explained.

Everything else is ready: the bench suites are green, the build is clean,
the boundary and its stop conditions are written down, and the only policy
decision in the plan — whether this season counts — you have made.
