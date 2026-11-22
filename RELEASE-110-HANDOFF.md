# Player loans — release handoff

**For approval. Nothing has been applied, merged or deployed.** Wages parked.

`RELEASE-110.md` is the long form — scope, rollback reasoning, what cannot be
undone, blockers. This is the package: what to run, in what order, and what
must be read fresh on the day.

---

## 1. The candidate

| | |
|---|---|
| branch | `player-loans` |
| **candidate — approve this** | **`bf49743`** (`bf49743a80c1b1f00b8ae8c5fff449c598fd6406`) |
| the loan implementation in it | unchanged since **`f8c4b10`**, which is where the suites were first run |
| branch tip | `bf49743` plus documentation-only commits (this file naming its own commit would be a hash that changes every time the file does, which is why the candidate is named instead) |
| PR | [#28](https://github.com/OlayinkaAkingbade/club-empire/pull/28), draft |
| base | `main` |

**Check the tip is only documentation ahead of the candidate** before you
merge. This returns nothing if so, and names any file that is not:

```powershell
git fetch origin player-loans; git diff --name-only bf49743..origin/player-loans -- app lib components supabase
```

**What moved between `f8c4b10` and `bf49743`, and what did not.** Four files
changed: `110_RELEASE_DAY.sql` (the settled-window correction), two markdown
documents, and one new harness, `sim/window-gate-check.ts`. Nothing that
ships changed — provable in one command, and it returns nothing:

```powershell
git diff --stat f8c4b10..bf49743 -- app lib components supabase/migrations/110_a_player_can_be_borrowed.sql supabase/migrations/110_ROLLBACK.sql supabase/migrations/110_ROLLBACK_PRODUCTION.sql supabase/migrations/110_CAPTURE_PRODUCTION.csv
```

So the migration, the rollback, the captured bodies and every application
file are byte-identical to the commit the suites were first green on. The
suites were then **re-run in full at `bf49743`** anyway — the table below is
that run, not the earlier one.

`110_RELEASE_DAY.sql` is release control, not the feature: it writes nothing
and is never applied. It changed because it was wrong, and §3 step 1 says how.

If a later commit touches `app/`, `lib/`, `components/` or the shipped SQL, it
is a new candidate and the checks have to be re-run against it.

### Scope, re-checked at `bf49743`

**53 files** against `origin/main`, of which **30 are `sim/` test harnesses**
and 5 are documentation, `.gitignore` and `.gitattributes`. That leaves
**12 application files and 6 SQL files** — the whole product surface, and of
the six SQL files only one is ever applied:

| what | files |
|---|---|
| the migration | `supabase/migrations/110_a_player_can_be_borrowed.sql` |
| new screen | `app/loans/page.tsx`, `components/LoanBoard.tsx`, `lib/useLoans.ts`, `app/api/loans/route.ts` |
| fixture route (`VERCEL_ENV`-gated) | `app/dev/loans/page.tsx`, `app/dev/loans/DevLoans.tsx` |
| touched | `app/squad/page.tsx`, `app/api/squad/route.ts`, `components/MarketScreen.tsx`, `lib/rolloverRun.ts` |
| error messages only | `app/api/offers/route.ts`, `app/api/market/route.ts`, `app/api/squad/route.ts` |

Database: 2 columns + 1 index on `players`; the `loans` table with 4 indexes,
a trigger, RLS on and `service_role` only; the `players_on_loan_guard`
trigger; **13 new functions**, each revoked from `public`/`anon`/
`authenticated`; and **10 existing functions spliced in 24 places**. No
existing function's permissions change.

### Checks, re-run at `bf49743`

| | |
|---|---|
| `sim/loans.ts` | **241 passed, 0 failed** |
| `sim/rollback-rehearsal.ts` | **87 passed, 0 failed** |
| `sim/capture-verify.ts` | **64 passed, 0 failed** |
| `sim/preflight-check.ts` | **62 passed, 0 failed** |
| `sim/capture-selftest.ts` | **41 passed, 0 failed** |
| `sim/release-day-check.ts` | **25 passed, 0 failed** |
| `sim/window-gate-check.ts` | **14 passed, 0 failed** — the settled window, eight cases, including the between-batches gap |
| `sim/release-verify.ts` | **11 passed, 0 failed** |
| `sim/release-files-run.ts` | **7 passed, 0 failed** |
| `sim/release-day-run.ts` | **7 passed, 0 failed** |
| | **559 assertions, 0 failures** |
| `npm run build` | clean; `/loans`, `/api/loans`, `/dev/loans` in the route table |
| CI on #28 | 2 passing, 0 failing |

All on the bench — but `rollback-rehearsal` runs against **production's own
captured function bodies**, so the code under test there is production's and
only the data is the bench's.

---

## 2. The five files

| file | what it is | run it? |
|---|---|---|
| `supabase/migrations/110_a_player_can_be_borrowed.sql` | **the migration.** 1,393 lines. Splices, never replaces: each of the 24 asserts its anchor appears exactly once and raises otherwise | yes, step 4 |
| `supabase/migrations/110_RELEASE_DAY.sql` | **the fresh readings and the gate.** One read-only statement | yes, step 1 — **on the day** |
| `supabase/migrations/110_ROLLBACK.sql` | **the rollback**: order, and every precondition as a `raise` | only to roll back |
| `supabase/migrations/110_ROLLBACK_PRODUCTION.sql` | **the ten captured bodies.** Generated, 839 lines. Goes at step C1 of the above | only to roll back |
| `supabase/migrations/110_CAPTURE_PRODUCTION.csv` | the untouched capture, md5 `6e897554525bd745a1c769118193f406`. The rollback is generated from it | never — evidence |

`110_PREFLIGHT.sql` has done its job (the capture of 20 Nov 15:05). Re-run it
**only** if the release-day gate says a body has changed.

---

## 3. Release order

Database first, then the app — except the one place where that is reversed,
and the reason is specific.

### Step 1 — fresh readings, on the day

```powershell
# Club Empire SQL editor: paste supabase/migrations/110_RELEASE_DAY.sql
```

Read-only, one grid. It prints **`read at`** in UTC and WAT, so every row
below is dated, and it gives a single **`>>> WINDOW VERDICT`** row.

#### The settled window — all three, not just the first

| row | required |
|---|---|
| `window: live or in_progress` | **0.** `in_progress` is the moment between the kickoff claim and the save, which is just as much men on a pitch |
| `window: overdue unplayed` | **0.** `status='scheduled'` with `match_date` in the past — a fixture that should have kicked off and did not. The scheduler is behind and the round is not over, however quiet it looks |
| `window: next kickoff` | printed explicitly, UTC **and** WAT |
| `window: minutes to next kickoff` | **25 or more** |
| **`>>> WINDOW VERDICT`** | must read **OPEN**. Nothing that writes is pasted otherwise |

**Why all three.** A round plays five matches every six minutes, so *"nothing
live"* is true for a few seconds roughly ten times an hour **with the next
five kickoffs moments away**. A gate that asks only about `live` opens in that
gap — and 110 takes locks on match rows, scheduled ones included, which is
exactly what the next batch's kickoff claim needs. The previous version of
this file asked only about `live`, and nothing had caught it because the bench
happened to be quiet whenever it ran.

25 minutes is what you set for this release. The cards-and-suspensions release
used 45, for a staged activation across two sittings; this is one paste in one
transaction.

**No future fixture is its own reported state, not a blank.** The next-kickoff
row reads `NO FUTURE FIXTURE SCHEDULED`, the minutes row reads
`n/a -- no future fixture`, and the verdict says *OPEN — but NO FUTURE FIXTURE
is scheduled; read that row before treating this as clear air*, because it may
mean the season is played out and a rollover is due rather than that the
coast is clear.

#### The rest of the gate

| row | required |
|---|---|
| `body: <each of ten>` | **`unchanged since the capture`, all ten.** If one has changed, STOP: the captured rollback would restore the wrong body. Re-run `110_PREFLIGHT.sql`, regenerate with `sim/capture-verify.ts --write`, re-run `sim/rollback-rehearsal.ts` |
| `already_applied: 110 markers` | **0** |
| `offers_now_refused` | expect `(none)`. If not, those offers were made under the old rule and will fail under the new one — tell those managers or let the offers settle |

`squads_at_28` is not a gate, it is a list of people to tell. See §5.

**These readings are not reused from the capture, and must not be.** The
capture's own `6 matches live` and `3 squads at 28` were true of a Friday
afternoon; this file re-asks.

**Re-read immediately before each write, and again before merging if time has
passed.** Not once for the sitting: once before the dry run, once before the
apply, once before the merge. The window closes every six minutes.

### Step 2 — dry run — **re-read step 1 first**

```powershell
# Club Empire SQL editor:
#   begin;
#   <the whole of 110_a_player_can_be_borrowed.sql>
#   rollback;
```

Must finish with no error. DDL is transactional, so it exercises all 24 splice
assertions against the real bodies and keeps nothing. Confirmation rather than
discovery now — all 24 anchors have been counted in the captured bodies and
appear exactly once — but the capture is a snapshot and the editor is a place
where hands have edited bodies before.

### Step 3 — apply — **re-read step 1 first**

The dry run takes a minute or two and the window moves in six. Read it again.

```powershell
# Club Empire SQL editor:
#   begin;
#   <the whole of 110_a_player_can_be_borrowed.sql>
#   commit;
```

### Step 4 — verify

Run the queries in `RELEASE-110.md` §2 step 5. 24 markers as whole comments,
`one_def`/`splice_once` gone, the guard attached, both columns present, `loans`
locked to `service_role` with RLS on, the 13 new functions unreachable by
`anon`/`authenticated`, and the ten spliced functions' owner and ACL **equal to
the capture's section 8, row for row**.

### Step 5 — the application — **re-read step 1 if time has passed**

Merge #28 into `main`; Vercel deploys from `main`. A deploy redeploys the app
under whoever is looking at it, so the same window rule applies to the merge
as to the migration — and the squad route refuses saves while a club's match
is on, so the new controls would not work for those managers anyway.

**After the migration, not before.** `/api/loans` answers errors until the
functions exist, and the new screen is the only thing that calls them. Do not
leave a long gap either way: between step 3 and here, `complete_offer` has its
new 28-player ceiling live with no loans to justify it — safe, but a behaviour
change with no visible cause.

---

## 4. Rollback order

The reverse, with one deliberate inversion. Full detail and the reasoning in
`RELEASE-110.md` §3; `110_ROLLBACK.sql` is the file.

| | step | why in this position |
|---|---|---|
| 0 | DB: `revoke execute on propose_loan, answer_loan from service_role` | **this is how new loan requests stop.** They are the only two doors that CREATE a loan. `loan_close`, `return_loan_early` and `return_loans_at_rollover` stay granted, so everyone already out can still come home |
| A | DB: `return_loans_at_rollover()`, then a `raise` unless nobody is owned elsewhere | dropping `owner_club_id` with a loan open does **not** fail — it loses the fact and leaves the player at the borrowing club for nothing |
| B | **App: revert and deploy, confirm `/squad` loads** | `app/api/squad/route.ts` selects `owner_club_id, loan_until`; PostgREST errors on a missing column, so dropping them under the live build breaks **the squad screen** — the one every manager uses daily. This is the inversion, and this is the reason |
| C | DB: the rest, one transaction, between rounds | re-checks A, asserts the ten were pasted at C1, then the guard, the functions, the rename, the columns — and asserts nothing of 110 is left before it commits |

Every precondition is a `do … raise exception`, not a label: a refusal undoes
everything before it. Proved to fire — `sim/release-files-run.ts`, 7/7: an open
loan stops it, a live match stops it, a skipped C1 paste stops it **before any
drop**, and a clean bench is let through.

`create or replace` keeps the owner and the ACL, so the ten come back with
their permissions. Nothing drops a pre-existing function; a drop-and-recreate
would reset them to `EXECUTE TO PUBLIC`.

`loans` is **renamed, not dropped** — it is the only record of who borrowed
whom, and it survives a club deletion because the names are copied onto the
row.

**Fees are not reversible** (approved: no refunds, disclosed before
acceptance), and every one is on the record in `transfers where
transfer_type='loan'`. Transfers rows, `loan_*` notifications, and all
appearances, cards and bans earned on loan are kept, correctly.

---

## 5. Three managers to tell

From the capture. **Re-read on the day** — step 1 re-asks:

| club | squad |
|---|---|
| Da Newbreed FC | 28 |
| Fidel United | 28 |
| Oshogbo Sharks | 28 |

No pending cash offer would be refused. But after 110 these three cannot make
a **straight cash purchase** until they are below 28, with the message *"That
would take a squad past 28 players"*.

**The way down is to sell or release.** Lending somebody out does **not** make
room: `squad_load` counts a lent player at his parent throughout — that is the
reserved return place, and it is what makes a mandatory return safe. A club at
28 that lends is still at 28. A **swap** still completes: the ceiling sits in
the straight-deal branch and one-for-one is net zero.

---

## 6. What is not settled

1. **The bench suites have not been independently executed.** The source has
   had independent review through Codex; the 559 assertions and the bench
   state behind them are my execution and my report. Every harness is in
   `sim/`, each verifies its target before writing, and the rehearsal rolls
   back — so anyone can confirm them. Nobody has.
2. **The rehearsal ran production's bodies on the bench's data** — 20 clubs,
   not 100. Nothing 110 adds is volume-sensitive (every check per-club or
   per-player, every lock per-row), but that sentence is about 20 clubs.
3. **Production is PostgreSQL 17.6, the bench 17.11.** Nothing 110 uses is
   version-sensitive; recorded because a minor-version gap is obvious only
   afterwards.
4. **Three behaviour changes on paths already in use** — `RELEASE-110.md` §10:
   `complete_offer`'s new ceiling, its two conditional debits, `replace_squad`
   refusing while a lender is playing. Plus `respond_offer` now taking the
   match locks, which changes no outcome.
5. **Observations only use can settle**: the ceiling in practice, the fee cap
   against real squad values, one agreement per pair with fifteen managers.
   Computer clubs cannot lend or borrow — `decide_offer_ai` and
   `ai_offers_round` have no source in the repository — and the guard trigger
   covers them regardless.
6. **OUTSTANDING PRODUCTION VERIFICATION: the first natural rollover with
   active loans.** Recorded as an open item, not a passed check. The rollover
   calls `return_loans_at_rollover` BEFORE `apply_rollover`, inside a try, so
   that a loan which cannot be returned stops the rollover rather than letting
   it delete a club out from under a lent player (`lib/rolloverRun.ts`). That
   ordering and that return are **bench evidence only**.

   What has been tested is **not** the same thing, and must not be reported as
   if it were. `sim/release-verify.ts` checks the *date arithmetic* —
   `loan_returns_at()` lands at 22:00 WAT on the season's last Sunday — and
   today's production rollover reading checks the *gate state*: no plan frozen,
   gate opens Sun 22 Nov 22:00 WAT. **Neither exercises the return itself on
   production data.** A correct gate instant says nothing about whether the
   men come home when the season actually turns.

   Production's gate opens ~35 hours after this release, and Ola has chosen to
   release before it rather than wait. So the first natural rollover with loans
   open is the first real test of that path, it happens on production, and it
   is unverified until it has run. Nobody is watching it automatically; no
   watcher has been started.
