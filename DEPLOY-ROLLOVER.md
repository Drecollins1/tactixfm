# Deploying the permanent rollover fix

**For approval. Nothing here has been run.** No migration applied, nothing
pushed to main, no production data touched.

Sunday's manual contingency (`SUNDAY-CONTINGENCY.md`) **stays available and
unchanged** until a real rollover has turned a season on its own.

---

## What is being deployed, and in what order

Two independent changes. The order is deliberate: the one that fixes the
failure goes first and moves no data.

| Stage | Change | Fixes | Moves data |
|---|---|---|---|
| **1** | `073` + `074` + `075` + the rollover route + the two archive merges | the rollover timing out, in two consecutive seasons | no |
| **2** | `072` + the read fallback + the handover, behind a flag | the disk, the cache headroom, and watching last season back | yes, gradually |

Stage 1 can be deployed, watched for a week and kept, with stage 2 never
following. Stage 2 cannot usefully go first.

---

## Stage 1 — the resumable rollover

### What it does

The season used to turn inside one PostgREST request, cancelled at 8
seconds, against a delete that measured **12,436 ms**. Now:

1. **Freeze** the plan — once, atomically, before anything is deleted.
2. **Drain** the old season's matches **100 at a time**, across as many cron
   ticks as it takes.
3. **Apply** everything else in one transaction, exactly as today.

Freezing first is not tidiness: eligibility is derived from the first
kickoff of the matches being deleted, and `drain_season_matches` refuses to
run without a frozen plan, so the order is enforced by the database.

### Why 100

Measured, medians of independent preparations, every row still carrying a
full `engine_state` — which is what stage 1 meets, since the handover will
not have run:

```
batch   50    0.34 ms a match
batch  100    0.27 ms a match      flat: linear in the batch, no threshold
batch  250    0.26 ms a match      ~80% of it is FK cascades + archive trigger
```

Judged against **production's own** anchor of 6.55 ms a match, not the
isolated instance's, which is faster by a factor nobody has explained:

| batch | at production's rate | headroom under the 8 s ceiling |
|---|---|---|
| 50 | 0.33 s | 24× |
| **100** | **0.65 s** | **12×** |
| 250 | 1.64 s | 5× |
| 500 | 3.27 s | 2.4× |

100 costs nothing — 1,900 matches is 19 batches, about **12 seconds**, one
cron tick — and production would have to be twelve times slower than its own
worst measured rollover before a batch was cancelled. A cancelled batch
costs only that batch. `ROLLOVER_DRAIN_BATCH` can be raised later without a
redeploy; it is read per call.

### The order of deployment within stage 1

| | | Rollback |
|---|---|---|
| 1a | Apply **073** in the SQL editor. Creates `rollover_plan` and five functions. **Inert**: nothing calls them. | `drop table rollover_plan; drop function freeze_rollover_plan, frozen_rollover_plan, drain_season_matches, clear_rollover_plan, rollover_progress;` |
| 1b | Apply **074**. Replaces `seasons_for_club` so an active season is never also reported as finished. Harmless before the route ships — it only excludes rows that cannot exist yet. | re-run `059`, which has the previous definition verbatim |
| **1b″** | Apply **075**. A BEFORE INSERT trigger on `season_results` that refuses any verdict disagreeing with a frozen plan. **Inert** while no plan is frozen, which is always, until 1c ships. | `drop trigger season_results_match_frozen_plan on season_results; drop function season_results_match_frozen_plan;` |
| **1b′** | **`notify pgrst, 'reload schema';`** in the same SQL editor session. Cheap insurance — see below. | nothing to undo |
| 1c | Deploy the code: `lib/rolloverRun.ts`, `/api/rollover`, the `/api/league-results` and `/api/fixtures` archive merges. | **see the rollback section — a revert is safe only when no rollover is in flight** |

**1b before 1c, and both before any rollover.** The route is what starts
draining; until it ships, nothing creates the half-drained state that 074
and the merges exist to handle.

**On step 1b′, a correction to what this document said.** I had it as "not
optional": PostgREST keeps a schema cache, and a function that exists in the
database can answer **404** through the API until it is told to look again.
`sim/real-api.ts` was written partly to check that, and it reports:

```
0. THE SCHEMA CACHE
  before reloading: already visible
```

Supabase's PostgREST watches for DDL and had already picked the functions
up. So the reload is **not** required — it is one free statement that costs
nothing and removes a class of confusion if the watcher ever lags. Keep it;
do not treat a missing reload as the explanation if something 404s, because
on this evidence it would not be.

### Rollback — this section was wrong, and here is the correction

**What this document said before:** that reverting 1c mid-drain was safe,
because every batch had committed on its own and `apply_rollover` was still
atomic, so the old single-statement delete would simply face less work.

**That is true of the delete and false of the decision it belongs to.** Ola
caught it. `buildRolloverPlan` judges a club eligible for promotion by
comparing its `squad_selected_at` against the season's **first kickoff**,
which it reads from the matches the rollover is deleting. With the oldest
rounds already drained, the earliest surviving match is later, so **more
clubs read as eligible than really were** — and the old code does not fail,
it *commits*.

Reproduced in [sim/partial-rollback.ts](sim/partial-rollback.ts), on a club
that picked its squad fifteen hours into the season:

```
                       honest answer        after a half-drain
  Club 1  eligible          false                 TRUE
          outcome          stayed              PROMOTED
```

It then moved up a division, `season_results` recorded it as eligible, and
the matches it would have been judged on were gone. No error anywhere.

It is sneakier than it sounds: with **no** matches deleted the first kickoff
is right, and with **all** of them deleted it falls back to
`season.start_date` and comes out right again. Only the **partial** case is
wrong — which is exactly the state a mid-drain revert leaves.

### So the guard went into the database: migration 075

A written procedure was not enough, because the thing that would run is a
cron tick five minutes later with no human involved. **075 adds a BEFORE
INSERT trigger on `season_results`:** while `rollover_plan` holds a row for
a season, every result written for it must match the frozen plan — same
club, same position, same outcome, same eligibility. Anything else raises
`PLAN_DISAGREES_WITH_FROZEN`, and because `apply_rollover` is atomic the
refusal takes the whole rollover with it.

Measured, same fixture, with 075 in place:

```
  PASS  the old code still builds the wrong plan -- nothing about it has changed
  PASS  BUT THE DATABASE REFUSES IT   PLAN_DISAGREES_WITH_FROZEN: Club 1 claimed
                                      position 1 / promoted / eligible t ...
  PASS  nothing was recorded
  PASS  the old season is still active: the abort was total
  PASS  and Club 1 did not move
  PASS  the undrained half is still there, so the recovery still has it
```

The guard lives where an application revert cannot reach it, and it does
nothing at all when no plan is frozen — so the Sunday contingency, a
hand-run `apply_rollover` and every rollover before 073 behave exactly as
they always did.

### The recovery procedure, proved

**A revert is safe when no rollover is in flight. Check first, always:**

```sql
select rollover_progress();
-- in_progress: false  ->  revert freely
-- in_progress: true   ->  recover first, then revert
```

If one **is** in flight and Stage 1 must come out, recover *before*
reverting, in this order:

```sql
-- 1. the plan frozen before anything was deleted, applied as it stands.
--    The SQL editor allows 120 seconds, not the 8 PostgREST allows.
select apply_rollover((select plan from rollover_plan
                        where season_id = (select id from seasons where is_active)));

-- 2. confirm the season turned
select season_number, is_active, aged_at from seasons order by season_number desc limit 3;

-- 3. only now forget the plan
select clear_rollover_plan('<the old season id>');
```

Then revert the application. Proved in the same harness: original
eligibility preserved exactly, **all 380 results in `match_archive`** (the
drained half and the half `apply_rollover` took), every manager still
holding his club, player histories intact, one set of results so one prize
basis, and the ageing latch still taking exactly one claim.

And afterwards the old code is harmless: it finds the new season unfinished
and does nothing.

> **Never `delete from rollover_plan` while the season is still active and
> partially drained.** That was in an earlier version of this document and
> it is the worst available move: it destroys the only correct record of
> eligibility and disarms 075 at the same time. `clear_rollover_plan` comes
> *after* the apply, never instead of it.

---

## Stage 2 — the replay moves off the row

Only after stage 1 has turned a season on its own.

| | | Rollback |
|---|---|---|
| 2a | Apply **072**. Creates `match_replay` and four functions. Inert. | `drop table match_replay; drop function save_replay, read_replay, clear_match_state, matches_to_hand_over;` |
| 2b | Deploy the **read fallback** in `/api/match`. A no-op while the table is empty. | revert; nothing has moved |
| 2c | Deploy the **handover** with `REPLAY_HANDOVER` **unset**. Dead code. | revert, or leave it off |
| 2d | Set `REPLAY_HANDOVER=on`. Replays start moving, 20 a tick. | **unset it.** Packing stops at once; already-packed matches keep working, because the read fallback stays |
| 2e | Watch a week, including a rollover. | — |

**The rollback order is: stop writing, then stop reading. Never the
reverse.** Reverting the read while the handover still runs would hide every
replay already moved. So 2b is the last thing removed, if ever.

`pg_total_relation_size('matches')` falls **after autovacuum**, not at once:
nulling a column marks the old TOAST dead rather than gone. Measured steady
state is 63.5 KB a match down to 1.2 KB, 52.9× — but do not expect the graph
to move the same minute.

---

## How we verify before Sunday

### Already done — 252 checks, 18 of them through a real Supabase API

Every one on the isolated test project, running the migrations read off disk
rather than copies of them.

| Harness | Checks | What it proves |
|---|---|---|
| `sim/replay-live.ts` | 26 | the handover, four sabotages, concurrency, survival through a rollover |
| `sim/resumable-live.ts` | 54 | freeze/drain/apply, the order enforced by the database, two connections racing, replay history, manager assignments, promotion rules, exactly-once |
| `sim/rollover-route-live.ts` | 44 | **the whole application**: the real route, `buildRolloverPlan`, `apply_rollover`, `apply_ageing`, over HTTP as the cron calls it — initiating, resuming over 8 ticks, and completing; and 073 alone with no `match_replay` in the database at all |
| `sim/manager-during-rollover.ts` | 31 | all eight real pages, as a signed-in manager, before, during and after a drain — and with a stale plan row present |
| `sim/rpc-permissions.ts` | 49 | every new function and table: `service_role` may, `anon`/`authenticated`/`public` may not, RLS on with no policy, nothing `SECURITY DEFINER` — and 075's trigger exists, is BEFORE INSERT, and is enabled |
| `sim/partial-rollback.ts` | 30 | the mid-drain revert fault reproduced, 075 refusing it, and the recovery preserving eligibility, history and exactly-once prizes |
| `sim/real-api.ts` | 18 | the same RPCs through the isolated project's **real PostgREST**, against production's own 8-second ceiling |

```bash
npx --yes tsx sim/rollover-route-live.ts
npx --yes tsx sim/manager-during-rollover.ts
npx --yes tsx sim/rpc-permissions.ts
npx --yes tsx sim/partial-rollback.ts
```

### Outside the test proxy — `sim/real-api.ts`

`sim/pgRest.ts` is my reading of PostgREST, and a proxy agreeing with the
code it serves proves only that one person wrote both. Four things need a
real API, and this harness does them against the isolated project:

- **the schema cache** — whether `notify pgrst, 'reload schema'` was needed,
  which is step 1b′ above;
- **argument and return marshalling** — the ~400 KB plan going out as a
  `jsonb` RPC argument and coming back intact;
- **the grants from outside** — what `anon` actually receives when it calls
  them, not only what `has_function_privilege` says;
- **the statement timeout** — the 8 seconds that broke two seasons lives on
  PostgREST's own connection, and no proxy of mine has one.

It then runs `lib/rolloverRun.ts` unchanged against that real API and rolls
a season over end to end.

**Run on 27 October against `rollover-bench` (`tactix-testing`, Free, Nano,
eu-west-1). 18 of 18 passed.** Keys live in `.env.test.local`, gitignored
and never printed; the harness refuses any URL naming the live project and
the database behind it still has to carry the `__tactix_test_only` marker.

What it established that nothing else could:

| | |
|---|---|
| **The timeouts are production's** | `authenticator` on the test project carries `statement_timeout=8s lock_timeout=8s` — **the same ceiling that cancelled the real rollover twice.** So the drain below ran against the genuine constraint, not a friendlier one |
| `service_role` | `(none)` — corroborating the measured production finding that setting a timeout on that role does nothing, because PostgREST connects as `authenticator` |
| **The plan crosses the wire** | 84,510 bytes of json went out as a `jsonb` RPC argument and came back through `frozen_rollover_plan` with its three results intact |
| **The guard holds over HTTP** | `drain_season_matches` refused with `NO_FROZEN_PLAN` through the real API, not only through the proxy |
| **anon gets nothing** | `42501 permission denied for function rollover_progress`, and the same for `frozen_rollover_plan`, `clear_rollover_plan` and reading `rollover_plan` |
| **The rollover ran** | `lib/rolloverRun.ts` unchanged: 280 drained in 3 batches of 100, season 11 closed, season 12 open, 3 results, **380 matches in the archive**, frozen plan cleared |

Re-run it any time with:

```bash
npx --yes tsx sim/real-api.ts
```

### Before Sunday, on production

| When | What | How |
|---|---|---|
| On applying 073 | the objects exist and are inert | `select rollover_progress();` — expect `in_progress: false`, `stale_plans: 0` |
| On deploying 1c | a mid-week knock does nothing, loudly | `POST /api/rollover {"mode":"preview"}` — read-only, and `GET` before the gate must answer `rolled: false` with the gate's reason |
| Saturday | the Part A pre-flight of `SUNDAY-CONTINGENCY.md` | unchanged; it is still the fallback |
| Sunday 20:40 | the Part B checks and the final snapshot | `npx --yes tsx sim/sunday-check.ts` |
| Sunday 21:00 | watch it | `select rollover_progress();` and the `drained` / `batches` / `remaining` fields the route now returns |
| Sunday 21:01 | confirm the outcome | the C1/C2/C3 queries in `SUNDAY-CONTINGENCY.md`, unchanged |

**The contingency is not retired by this.** If the new path does not finish,
the manual sweep is still there and still works — it is one statement
against `engine_state`, and nothing in stage 1 touches that column.

---

## What a manager sees while a season drains

Measured by opening the real pages as a signed-in manager with the season
half deleted (`sim/manager-during-rollover.ts`), not reasoned about.

**No page errors, and nothing incomplete. Eight of eight pages answer 200
before, during and after.**

| | During the drain |
|---|---|
| The old season | **still the active one.** It closes only when the drain finishes and `apply_rollover` commits |
| League standings | **unchanged, byte for byte.** `league_clubs` is not touched until the final transaction |
| Historical results | **complete at every instant** — all 38 rounds, half of them served out of the archive |
| **The fixture list** | **complete at every instant** — 38 of 38, same matches, same scores, same order, no duplicates |
| The season picker | **one entry, not two.** This is what 074 fixes |
| Dashboard form dots | **unchanged.** The drain goes oldest round first, so the last five results are the last to go |
| Squad, club, manager | untouched. Every manager still holds his club; `apply_rollover` raises rather than orphan one |
| Transfers, player histories | untouched |
| The transfer market | opens normally. It reads no `matches` row at all |

### How the two pages are made complete

`/api/league-results` and `/api/fixtures` both now read `match_archive`
alongside `matches`. The archive row is written by a **BEFORE DELETE**
trigger, so each played match is in exactly one of the two tables at any
instant — merging them is complete *during* the drain, not merely at the end
of it.

**The risk in that merge is scope, and it is where the care went.** The
archive holds every season ever played, and the fixtures page has never
shown more than the current one; merged unfiltered it would quietly become a
career history. So:

- the season id comes from `rollover_plan`, which holds a row **only while a
  rollover is in progress**;
- it is checked against `seasons.is_active` before one archived row is
  admitted, so a **stale** plan row — left by a rollover whose tidy-up
  failed — resurrects nothing;
- rows are deduplicated by id, and `is_friendly` is recovered exactly, since
  a friendly is written with `league_id` null (054) and the archive keeps
  that;
- the list is re-sorted into kickoff order, which everything downstream
  assumes.

**What it costs when nothing is rolling over:** one indexed read of a table
with no rows in it. The other two queries never run.

Tested at four moments, not three: before, mid-drain, after, and with a
stale plan row deliberately inserted. After the rollover the fixture list is
the new season's 38 and nothing is `completed` — no old season mixed in.

### How many cron cycles

| Leagues | Matches | Batches of 100 | At production's rate | Cron cycles |
|---|---|---|---|---|
| 5 | 1,900 | 19 | ~12 s | **1** |
| 25 | 9,500 | 95 | ~62 s | 1–2 |
| 50 | 19,000 | 190 | ~124 s | 2–3 |
| 100 | 38,000 | 380 | ~249 s | 5 |

The route loops batches inside one request up to a 60-second budget, so
today's five leagues finish in the first tick. Beyond that it simply takes
more ticks, five minutes apart, and each one continues from where the last
stopped — proved over 8 ticks in `sim/rollover-route-live.ts`.

The archive merges are what make that scale safely: at 25 leagues the drain
window is minutes rather than seconds, and a page that was merely *briefly*
short at five leagues would be visibly wrong at fifty. They are in Stage 1
for that reason, not only for Sunday.

---

## Stage 1 — the recommendation

**Deploy it.** Not because it is finished in every respect, but because the
thing it replaces has failed twice and will fail again on the same
arithmetic, and because every part of this one is either atomic or
resumable.

### The sequence, in order

| | | |
|---|---|---|
| 1 | SQL editor, test the connection is the **production** project | you are about to change it |
| 2 | Apply **073** | `rollover_plan` + five functions. Nothing calls them |
| 3 | Apply **074** | `seasons_for_club` stops reporting an active season as finished |
| 4 | Apply **075** | the frozen-plan guard on `season_results`. Fires only while a plan exists |
| 5 | `notify pgrst, 'reload schema';` | free insurance; observed unnecessary on Supabase |
| 6 | `select rollover_progress();` | expect `in_progress: false`, `stale_plans: 0`. **Stop here if not** |
| 7 | Push the branch, let Vercel deploy | `lib/rolloverRun.ts`, `/api/rollover`, the two archive merges |
| 8 | Open the dashboard, the fixtures page and the results page as a manager | unchanged — nothing is rolling over |
| 9 | `POST /api/rollover {"mode":"preview"}` | read-only. Then confirm `select count(*) from rollover_plan` is still 0 |
| 10 | Leave it until Sunday | the gate holds it; the cron will answer `rolled: false` with the gate's reason every five minutes |

Steps 2–6 are one SQL editor session and take a minute. Step 7 is the only
irreversible-feeling one, and it is a revert away while nothing is in
flight.

| | |
|---|---|
| **Migrations** | 073, 074 and 075, then `notify pgrst, 'reload schema'`. All three additive and inert until the route ships: 073's objects go uncalled, 074 only excludes rows that cannot exist yet, and 075 only fires while a plan is frozen |
| **Application** | `lib/rolloverRun.ts`, `/api/rollover`, and the archive merges in `/api/league-results` and `/api/fixtures`. Batch **100** — twelve times production's own worst measured rate under an 8-second ceiling |
| **Production verification** | the table above: inert check on applying, a mid-week preview, Saturday's Part A, Sunday's `sunday-check.ts`, `rollover_progress()` at 21:00, the C1/C2/C3 queries at 21:01 |
| **Rollback** | check `rollover_progress()` first. **`in_progress: false` → revert freely.** `in_progress: true` → apply the frozen plan by hand, confirm the season turned, `clear_rollover_plan`, *then* revert. 075 makes a careless revert refuse rather than commit a wrong verdict. Never `delete from rollover_plan` mid-drain |
| **Sunday's manual contingency** | **keep it, unchanged and available.** |

### Why the contingency stays

Three reasons, and none of them is sentiment.

1. **The one number that matters is still unmeasured.** Execution time on
   production data. Everything here is anchored on production's own 6.55 ms
   a match with margin, not on a timing from this instance.
2. **The two are independent.** The sweep sets `engine_state` to null;
   Stage 1 never touches that column. Running the sweep first makes the
   drain faster and changes nothing else.
3. **It costs nothing to keep.** It is a document and a read-only check
   script. Retiring it buys no safety and removes the fallback.

Retire it after one rollover has turned a season on its own — not before.

## What is still not proved

**Execution time on production data.** Every reproduction in an isolated
database has come in 15 to 150 times faster than production's 12,436 ms and
I cannot explain the gap. So every timing above is anchored on production's
own measurement with margin on top, rather than on anything measured here —
which is why the batch is 100 and not 250.

**The test project is Nano and idle; production is Nano and busy.** The
real-API run proves the RPCs, the grants, the plan payload and the 8-second
ceiling all behave — it does not make the test instance's milliseconds
production's. Every timing in this document still comes from production's
own measurement.

**`apply_ageing` is unchanged by this work** and its exactly-once guard is
the same `aged_at` latch it has always been. It is exercised end to end here
— prizes paid, 41,000 / 26,000 / 16,000 to the top three — but nothing in
stage 1 or stage 2 alters it.

### The Market page: missing test data, not a limitation

It was the former. `/api/market` calls `market_pool()`, defined and
redefined across migrations 007, 012, 015 and 032, and the fixture simply
did not run them. It does now — 032 brings `veteran_listings` and
`free_signings` with it — and the page **answers 200 before, during and
after the drain**, with the squad and the listings intact.

**Stage 1 cannot regress it, by construction.** The market route reads
`seasons`, `veteran_listings`, `players`, `clubs`, `managers`, `transfers`
and `league_clubs`. It does not read `matches` at all, and the drain touches
nothing else. Stage 1's changes are `/api/rollover`, `lib/rolloverRun.ts`,
the two archive merges, and `seasons_for_club` — none of which the market
calls.

One thing did come out of running it, and it is a harness fix rather than a
product one: `market_pool`'s return type changes between 007, 012 and 032,
and `create or replace function` refuses to change a return type, so
rebuilding the fixture twice in one run failed. The fixture now drops
functions by name out of the catalogue rather than by signature.
