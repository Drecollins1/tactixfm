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
| migrations | **089 to 098**, in that order |
| activation | two calls, with the deployment between them: `select public.activate_discipline();` before, `select public.confirm_app_live();` after |
| app | `lib/kickoffGate.ts` (new), `lib/playMatch.ts`, `lib/squadShape.ts`, `app/api/simulate-due/route.ts`, `app/api/play/route.ts`, `app/api/squad/route.ts`, `app/api/match/route.ts`, `app/squad/page.tsx` |
| out of scope | Release B; the 11 November 2026 audit's three drifted functions (`apply_rollover`, `cover_injuries`, `announce_change`) and its six production-only ones; legacy reds without `redKind`, which stay unresolved |

**The approved policy in one line:** a straight red is three matches, a
second yellow one, every fifth yellow one; bans are league-only; a
suspended man may play friendlies; the side is covered automatically before
a league kickoff; everything is cleared at the season rollover; and
**suspensions start prospectively at activation.**

**The bench evidence, all with recorded originals and restoration read back
field by field:** `kickoff-hold` 27, `friendly-eligibility` 25,
`prospective-start` 37, `badge-shot` 3, `discipline-journey` 69,
`ban-timeline` 56, `discipline-e2e` 21, `sent-off-e2e` 12, `second-yellow`
9, `cards-identity` 24, plus `queue-e2e` for the three substitution
functions 095 rewrites. `npx next build` clean.

---

## 2. The capture, which is the rollback

### TAKEN, 12 November 2026 — and nothing differs

Ola ran the query on production and handed over its answer; the comparison
and the rollback are done.

| | |
|---|---|
| captured at | 2026-11-12T11:22:50Z, from `wsqkmdopnqsipteswngx` |
| the rollback | `.release/wsqkmdopnqsipteswngx-before.sql` — the four functions with their grants, verbatim from `pg_proc` |
| the comparison | **all four match the repository's pre-089 text, body for body** |
| grants | `service_role` only, on every one of them — no `anon`, no `authenticated`, no PUBLIC |
| security | `definer` on `set_sub_queue` and `flush_sub_queue`, `invoker` on `set_lineup` and `make_sub` — which is exactly what 095 declares |
| `search_path` | `public` on all four, as the migrations set |
| columns the release adds | **none present** |
| `discipline_activation` | not there |
| bench marker | absent, so it is production and not the bench |

| function | on production | the repository's last pre-089 definition |
|---|---|---|
| `set_lineup(uuid, uuid[], uuid[])` | same | `006_coins_and_lineup.sql` |
| `make_sub(uuid, uuid, uuid, uuid)` | same | `025_no_injured_substitute.sql` |
| `set_sub_queue(uuid, uuid, jsonb)` | same | `078_substitutions_at_a_stoppage.sql` |
| `flush_sub_queue(uuid, integer)` | same | `081_queued_substitutions_are_announced.sql` |

**So nothing of production's is about to be overwritten unexplained**, and
the rollback for the four is a file rather than a reconstruction. The
11 November 2026 audit's three differences are elsewhere
(`apply_rollover`, `cover_injuries`, `announce_change`) and this release
does not touch them.

The rest of this section is how it was taken, kept because it will be
needed again the next time something replaces a function.

### Why I could not take it myself: a missing credential, not a refusal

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
-- Tactix FM: what is on this project now, for the cards-and-suspensions release.
--
-- READ-ONLY. It reads the catalogue and nothing else: no game row is
-- touched, and nothing is written.
--
-- WHY IT COMES OUT AS BASE64 IN NUMBERED PIECES. The answer is a JSON
-- document of a few hundred kilobytes, and the SQL editor will not hand
-- that over intact: copying the cell gives its abbreviated preview, and
-- Download CSV splits the value on its own commas, drops the JSON's
-- line-ending commas and cuts long values in half at about 32,767
-- characters. Base64 has no commas, no quotes and no newlines in it, so
-- there is nothing in it for a CSV exporter to break, and the pieces are
-- numbered so they can be put back in order and checked.
--
-- Run it, download the result as CSV, and give the file to
-- sim/capture-definitions.ts --from <file>.

with doc as (
  select jsonb_pretty(jsonb_build_object(
  'capturedAt', now(),
  'database',   current_database(),
  -- the bench carries this marker and production does not: it is how the
  -- comparison knows which project it is looking at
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
       and p.proname in ('activate_discipline', 'apply_due_discipline', 'apply_match_discipline', 'ban_summary', 'clear_discipline_at_rollover', 'confirm_app_live', 'cover_suspensions', 'exclude_old_engine_match', 'flush_sub_queue', 'is_suspended', 'make_sub', 'sent_off_in', 'set_lineup', 'set_sub_queue', 'took_part')), '[]'::jsonb),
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
))::text as t),
b64 as (
  -- encode() breaks its output into 76-character lines; they go here
  select replace(encode(convert_to(t, 'UTF8'), 'base64'), chr(10), '') as e from doc)
select n                              as part,
       substr(e, 1 + (n - 1) * 4000, 4000) as chunk
  from b64,
       generate_series(1, ceil(length(e)::numeric / 4000)::int) as n
 order by n;
```

**Why the answer comes back as base64 in numbered pieces.** We tried the
obvious shapes first and the editor damaged both. Copying the cell gives
its *preview* — an ellipsis through the middle of a function body, the
other fourteen functions simply absent, and still valid JSON, which is
what makes it dangerous; that file came to 791 bytes. **Download CSV** was
worse in a quieter way: it split the value on the JSON's own commas into
seventeen columns, dropped those commas, and cut a long function body in
half at about 32,767 characters.

Base64 has no comma, no quote and no newline in it, so there is nothing
there for a CSV exporter to break, and the pieces are numbered so they can
be put back in order and checked. A missing piece is an error by name, not
a silent hole.

So, in the Supabase SQL editor:

1. run the query above; the grid shows a few dozen short rows of
   `part, chunk`;
2. in the results pane use **Export → Download CSV** (the download arrow);
3. move the file into **`.release/`** in the worktree, under any name, and
   tell me which.

`.release/` is gitignored, and nothing in the capture is secret: function
definitions and grants, no keys and no player data.

**Shapes it reads:** the numbered pieces as CSV or as exported JSON, and —
for a project small enough that the editor hands it over whole — a plain
JSON document or the row around it. **A truncated preview is refused by
name** rather than compared: a shortened body would read as DIFFERS and a
missing function as "not on this project yet", which are the two
conclusions worth acting on and the two most dangerous to get wrong.

That query is generated from the migrations, so it cannot go stale:
`npx --yes tsx sim/capture-definitions.ts --print-sql` rewrites
`.release/capture.sql` and the block above is spliced from it. It carries
**definitions, signatures (`identity`), owners, security settings,
`search_path` config, the raw ACL and the four grants that matter**, which
is everything the comparison and the rollback need.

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
098_until_the_new_app_is_live.sql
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

### Step 3 — look at the window (a read)

**You run this on PRODUCTION. It READS only.** Immediately before
activating — not an hour earlier, and not from the schedule in your head:

```sql
select
  (select count(*) from matches where status in ('live','in_progress')) as playing,
  (select count(*) from matches
    where status = 'scheduled' and match_date <= now())                 as already_due,
  (select min(match_date) from matches
    where status = 'scheduled' and match_date > now())                  as next_kickoff,
  (select round(extract(epoch from (min(match_date) - now()))/60) from matches
    where status = 'scheduled' and match_date > now())                  as minutes_to_next;
```

**All three must hold:** `playing` **0**, `already_due` **0**, and
`minutes_to_next` **at least 45**.

This read is for your eyes; **the activation enforces the same three
itself** and refuses otherwise — `NOT_A_SETTLED_WINDOW`,
`FIXTURES_ALREADY_DUE`, `NOT_ENOUGH_CLEAR_TIME`. `already_due` is the one
that keeps the gap empty: a fixture past its kickoff time will be started
by the scheduler within the minute, and in the gap that scheduler is the
OLD one. Forty-five minutes is not the length of the work — the activation
is one statement and a deploy is a few minutes — it is the room the next
two steps need.

### Step 4 — draw the boundary (WRITES)

**You run this on PRODUCTION. It WRITES: it sets
`matches.discipline_applied = true` on every match already played, and
writes one row recording that it did.**

```sql
select public.activate_discipline();
```

Copy the answer into the release notes. It reports `activatedAt` (the
boundary), `matchesExcluded`, `newestExcluded`, `nextKickoff`,
`minutesClear` and `playersCarryingAtActivation`, **which must be 0**.
`appLiveAt` comes back null: discipline does not begin here, and will not
until step 7.

What it does and does not do:

- it marks every match whose status is not `scheduled` as already through
  discipline, so no ban and no yellow can come from football played before
  the boundary;
- it **refuses** unless the window is clear on all three counts: nothing
  live or in_progress, nothing already past its kickoff time, and at least
  45 minutes before the next one;
- a **scheduled** fixture is never touched: it has not been played, so it
  is the first football the policy applies to;
- it touches **nothing else** — commentary, statistics, scores, dates, the
  league table and the archive are exactly as they were;
- run twice it changes nothing and answers `already`.

### Step 5 — deploy (WRITES, and it is public)

Merging `cards-and-suspensions` into `main` deploys to production and
reaches about sixteen real managers. That is yours to approve and yours to
press. It follows step 4 in the same gap.

**Discipline is inert from step 4 until step 7**, whatever the scheduler
does in between, so this step is not a race — see section 4.

### Step 6 — the gap check (a read)

**You run this on PRODUCTION once the deployment is live. It READS only.**

```sql
select m.id, m.status, m.started_at, m.match_date
  from matches m, discipline_activation a
 where m.status <> 'scheduled'
   and coalesce(m.started_at, m.match_date) >= a.activated_at
 order by coalesce(m.started_at, m.match_date);
```

Every row is a match that started after the boundary. In a release that
went as planned there are **none**: nothing was due and nothing could
become due for 45 minutes. Each row that does appear is a fixture the old
engine played in the gap, and is excluded by name:

```sql
select public.exclude_old_engine_match('<match id>');
```

There is no hurry: nothing is being disciplined yet.

### Step 7 — let discipline begin (WRITES)

**You run this on PRODUCTION, last, once step 6's list is empty or
everything in it has been excluded. It WRITES one timestamp.**

```sql
select public.confirm_app_live();
```

It **refuses** — `OLD_ENGINE_MATCHES_OUTSTANDING` — while any match that
started after the boundary has not been through discipline, and names
them, so step 6 cannot be half done. `confirm_app_live(true)` is the
deliberate way past that, for the case where the deployment was late
enough that the NEW code itself played a fixture: those are
post-activation matches in full and their cards count. Either way the
answer is recorded on the activation row.

Until this call, every tick reports `disciplineWaiting: true` and imposes
nothing.

### Step 8 — watch the first round (reads)

The scheduler's reply now carries `disciplined`, `waiting` and
`waitingDetail`. A fixture waiting a minute or two is ordinary; one waiting
twenty minutes raises a `kickoff-held` alert. After the first round,
`select count(*) from players where ban_matches > 0` should be a small
number you can tie to red cards in that round's commentary.

---

## 4. The gap between activation and deployment

### What the gap is

`activate_discipline()` runs while the PREVIOUS application is still the
one serving the game, and the deployment lands a few minutes later. Two
different things can go wrong in those minutes, and they have different
answers.

### Nothing imposes the season's history, at any point in the gap

`apply_due_discipline`, `apply_match_discipline`, `cover_suspensions`, the
kickoff gate and the activation functions have exactly one caller between
them, and it is the code **in this branch**. The version running at step 4
has never heard of any of them. So the gap can last as long as it likes
and no tick will walk the season's history. **That is why the deploy is
step 5 and not step 1.**

### And nothing disciplines an old-engine match, because the pass is inert

The old scheduler can still start a fixture after the boundary — in the
ordinary release it cannot, because nothing is due and nothing becomes due
for 45 minutes, but a late deployment can outlast that. Such a fixture is
played by the old engine: no pre-kickoff cover, no gate, nobody taken out
of a side. **The first tick of the new code would discipline it within the
minute**, which is faster than anyone can read a list and exclude it — and
excluding it afterwards is no answer at all, because by then real players
are suspended and nothing here will ever quietly un-suspend anybody.

So the race is removed rather than outrun. **Migration 098: while a
boundary exists and `confirm_app_live()` has not been called, the
discipline pass does nothing** — not for one match, not for fifty, whether
it is called by the scheduler or by hand. It returns
`AWAITING_APP_CONFIRMATION` and claims nothing, so no match is even
half-processed. The sequence is therefore:

| | |
|---|---|
| activate | the boundary. Discipline is now **inert** |
| deploy | the new code runs; its ticks report `disciplineWaiting: true` |
| look | step 6: which matches started after the boundary |
| exclude | `exclude_old_engine_match()` for each one the old engine played |
| confirm | `confirm_app_live()` — and only now does discipline begin |

`confirm_app_live()` refuses while anything post-boundary is still
outstanding, so the exclusion cannot be forgotten, and both the refusal
and the acceptance are written onto the activation row.

**One consequence, and it is the safe direction.** Between the deployment
and the confirmation, a completed match that has not been disciplined
makes the kickoff gate hold that club's next fixture. If the confirmation
is minutes later, as it should be, nobody sees it; if it is an hour later,
those clubs' fixtures wait and the `kickoff-held` alert fires after
twenty minutes. The game stops rather than getting it wrong.

### Why `exclude_old_engine_match()` and not a hand-written UPDATE

It is guarded at both ends and recorded: it refuses a fixture that has not
been played (`NOT_STARTED`), one from before the boundary
(`BEFORE_THE_BOUNDARY` — the activation covers that), and everything if
there is no boundary (`ACTIVATION_FIRST`); run twice it changes nothing;
and it appends the id to `discipline_activation.old_engine_matches` so the
release notes say which matches these were.

---

## 4a. Stopping: before the merge, and after it

The two are different. Before the merge nothing is public and stopping
costs nothing. After it, the merge is in `main` and the deployment is
Vercel's to finish; "do not merge" is no longer available.

### Stage A — before the boundary

**Safe state:** migrations applied, nothing activated. The game is running
on the old application and nothing in the release is doing anything.

**Stop:** simply do not activate. There is nothing to undo. This state can
sit for days: the new functions are unreachable from the running app, and
089's dismissal rule, which does apply, is approved policy.

### Stage B — activated, not merged

**Safe state:** a boundary exists, `app_live_at` is null, discipline is
inert, the old app is serving the game. **This is a stable state and can
also sit for days.** The only thing that accumulates is old-engine
matches: every fixture played from here on is after the boundary and
nothing is disciplining it.

**Stop:** do not merge. **Recovery when you come back to it:** run step 6's
gap query first — it will now list every match played since the boundary —
exclude each one with `exclude_old_engine_match()`, then start again at
step 3 (the window check) and go on to the merge. Do not confirm until
after the deployment.

Nothing forces a re-activation: the boundary is still the boundary, and
the matches played since it are excluded by name rather than by moving the
line. If you would rather move the line instead, that is a rollback of 096
and 097 and a fresh activation, which section 5 covers.

### Stage C — merged, deployment not live yet

This is the one "don't merge" cannot answer. **Safe state:** production is
still serving the previous build; the database is activated and inert.

- **If the window still holds** (nothing due, next kickoff still far
  enough away): wait. A Vercel build is minutes.
- **If the deployment is slow and a kickoff is approaching** — the rule is
  the deployment must be live, or stopped, before `next_kickoff`. Cancel
  the build in Vercel. Production keeps serving the previous build, you
  are back in stage B, and the round that follows plays under the old
  engine; exclude those matches afterwards and retry in the next gap.
- **If the deployment fails outright:** you are in stage B with a commit on
  `main` that is not live. Either fix forward and deploy in the next gap,
  or `git revert` the merge and push, which deploys the previous code
  again and leaves you in stage B cleanly.
- **Do not confirm** in any of these cases. `confirm_app_live()` is the
  step that starts discipline, and nothing should start it while the game
  is being served by the old application.

### Stage D — deployment live, not confirmed

**Safe state:** the new app is serving the game, discipline is inert, the
kickoff gate is holding any club with an unsettled result. This is safe
but it is not a resting place — fixtures are waiting.

**Recovery:** step 6, then step 7. If something is wrong with the new
application itself, this is the cheapest moment to roll back: promote the
previous deployment, and because nothing has been confirmed, **no
suspension has been imposed at all** — `carrying` is still 0, so section
5's application-only rollback is clean except for the dismissal refusals,
which the captured definitions take out.

### Stage E — confirmed

The release is done and discipline is live. From here it is section 5's
rollback, not an abort — and if an old-engine match was missed and has
imposed a sanction, see below.

### If a sanction has already been imposed from an old-engine match

It can only happen if step 6 was skipped and step 7 run anyway, or if
`confirm_app_live(true)` was used without reading the list. **There is no
automatic reversal here and there will not be one**: a function that
cancels real suspensions is a far worse thing to own than this mistake.

What is true: the cards in that match were real and the sanction is the
one the policy gives for them. What is not true is that the match was
played under the new rules — it had no pre-kickoff cover, so a man already
suspended may have played in it. The decision is yours and it is one of
two: leave the sanctions and say so in the announcement, or roll the
release back per section 5 (which removes the columns, and with them the
bans) and release again later. I will carry out either; I will not write
something that quietly undoes a suspension.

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

- **`carrying` is 0** — the frozen-ban problem is gone, and that is the
  only part an application-only rollback settles. **It is still not a
  return to pre-release behaviour:** 089's dismissal rule is live in
  `make_sub`, `set_sub_queue` and `flush_sub_queue`, where the previous
  application has no message for it, and those three are the replaced
  definitions rather than the ones production had. If that is acceptable —
  it is approved policy, and it is the one rule that bites with nobody
  suspended — stop there and keep the schema. **If you want production as
  it was, the captured definitions must be restored as well**, and that is
  true whether or not anyone is carrying a ban.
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

## 7. The release log — 12 November 2026

**Where it actually stands right now: the migrations are applied to
production, the boundary is NOT drawn, and the application is NOT
deployed.** That is a stable state and can sit indefinitely.

| time (UTC) | what happened |
|---|---|
| 12:03 | Window read clear: nothing live, nothing overdue, 56 minutes to the 13:00 kickoff |
| ~12:06 | **Migrations 089 to 098 applied to production** in the SQL editor, as one bundle, "Success. No rows returned" |
| 12:12 | **Verified, read-only:** all seven columns present; `discipline_activation` present and **empty**; 091's backfill left no closed season unmarked; **1,003 played matches outstanding**; **nobody carrying a ban or a yellow**; every discipline function refused to the `anon` key; `ban_summary`, `took_part` and `is_suspended` reachable by `service_role` |
| 12:15 | `select public.activate_discipline();` **REFUSED**: `NOT_ENOUGH_CLEAR_TIME: the next kickoff is in 42 minute(s), and 45 were asked for`. **No activation row written, no match marked.** The margin had been spent talking through the steps |
| 12:20 | Ola: keep the 45-minute minimum, do not lower it. Wait for the next window |

### What the refusal did and did not do

**Did not:** write the activation row, mark any match as disciplined,
impose a suspension, touch a player, a score, a card or the table.
`discipline_activation` is still empty, which is also the guard that makes
the retry safe.

**Did:** confirm the margin check works against production, which is the
first time it has been asked anything but a bench question.

### What IS live on production as of now

- **089's dismissal rule.** `sent_off_in` and the three substitution
  functions are installed, so a man sent off takes no further part in that
  match. This applies immediately and is approved policy. The deployed
  application has no message for the refusal, so a manager who hits it in
  the next round sees a bare failure rather than a sentence.
- **The replaced definitions** of `set_lineup`, `make_sub`,
  `set_sub_queue` and `flush_sub_queue`. Their league-only suspension
  refusals are installed but **inert**: nobody is suspended.
- **Nothing else.** No discipline is imposed or served, because the only
  caller of the pass is the undeployed code. No pre-kickoff cover runs,
  for the same reason. No kickoff is held.
- **Release B's minimum-side enforcement is off**, as it was.

### The next window

Round 21 runs 13:00 to 13:54 — fifty fixtures — and is finished by about
**14:02**. Round 22 is at 15:00, so the gap is **58 clear minutes**.

**The window will be re-read at the time, not assumed**: nothing live,
nothing overdue, at least 45 minutes before the next kickoff. If any of
the three fails, the activation is not attempted.

---

## 8. Blockers

**None left.** The capture was the last one and it is done: the four
functions match, the grants and security settings are what the release
expects, none of the new columns exists yet, and
`.release/wsqkmdopnqsipteswngx-before.sql` is the rollback.

What remains is yours to decide rather than mine to clear: **when to run
it**, and whether in one sitting or two.

Everything else is ready: the bench suites are green, the build is clean,
the race between the deployment and the first tick is closed in 098 rather
than being watched for, stopping is written out for each stage of the day,
and the only policy decision in the plan — whether this season counts —
you have made.

**Not a blocker, but yours to say before the day:** whether to run the
release in two sittings. Stage B — activated, not merged — is stable
indefinitely, so the migrations and the boundary can be done in one quiet
gap and the deployment in the next, as long as every match played in
between is excluded before the confirmation. It is slower and it is
calmer, and section 4a is written so that either way is a procedure rather
than an improvisation.
