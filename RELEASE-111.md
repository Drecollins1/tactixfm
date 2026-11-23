# Migration 111 — a computer club will lend

**Draft. Not applied, not merged, not deployed.** 110 is live on production
since 22 November; this sits on top of it and changes none of its rules.

---

## 1. Scope

A human manager may ask a **computer club** for a loan, and it answers at
once. Computer clubs do not ask for players and do not borrow — out of scope,
untouched.

And **"Make an offer" now asks Buy or Loan**, so a man can be borrowed from
the screen where you found him instead of only from the Loans tab.

Unchanged, every one of them: the return date, the reserved return place, two
in and two out, one agreement per pair per season, the academy rule, the fee
cap, the 18-man floor, two keepers, the guard trigger, the rollover.

## 2. What it does

| | |
|---|---|
| **who it will lend** | not in its Starting XI, not injured, not marked unavailable — `ai_offers_round`'s own protections, which are already live — plus the cover rule below |
| **the cover it keeps** | it refuses if it would be left with fewer **fit, free players on that man's line** than its own `selected_formation` needs there |
| **what it wants** | **half the fee cap, rounded up to 500, never above the cap** |
| **free** | refused, except for a `no_fee` man and for a man whose cap rounds to 0 — the two cases where zero is the only legal fee |
| **where the fee goes** | the borrower pays; **nobody is credited**, exactly as `complete_offer` already does when a manager buys from a computer club |
| **when** | inside the same request, the shape `make_offer` already uses for a bid |

**Why the line and not the position.** `position_line` has four values and
`CB, LB, RB, LWB, RWB` are all `DEF`, so "one other defender stays" says
nothing about a left-back. But the game does not model a left-back either:
`lib/arrangeXi.ts` is explicit that a man in a slot **on his own line**
*"loses nothing for the distance"* — `fit` 1 at `lineGap` 0, 0.9 one line
away, 0.75 two. **A centre-back plays left-back at full strength.** Losing a
*line* is the only thing the engine penalises, and the club's own shape says
how many each line wants.

**Who counts as cover.** Men available for a league match by the game's own
rules — not injured (`injured_for`), not serving a ban (`ban_matches`, what
`is_suspended` reads), his own (`owner_club_id is null`), a senior
(`academy_club_id is null`). **He is excluded by id, not by subtracting one**:
a man already injured or suspended was never in the count, so lending him
costs the club nothing it had.

**It is not an eighth of his price.** A quarter halved is an eighth only while
the 25,000 ceiling is not biting. From the live functions: rating 40 → 25% of
price, 70 → 12.5%, 90 → **2.5%**.

## 3. The files

| | |
|---|---|
| `supabase/migrations/111_a_computer_club_will_lend.sql` | the migration |
| `supabase/migrations/111_ROLLBACK.sql` | **generated** by `sim/make-111-rollback.ts`, lifting 110's two bodies out character for character |
| `sim/loans-from-ai.ts` | the decision, 49 assertions |
| `sim/line-need.ts` | SQL and TypeScript formation tables agree, 32 |
| `sim/rollback-111-rehearsal.ts` | the rollback rehearsed, 17 |
| `sim/loans.ts` § AB | the races, through `propose_loan` |
| app | `app/api/loans/route.ts`, `lib/useLoans.ts`, `components/LoanBoard.tsx`, `app/club/[id]/page.tsx`, `app/loans/page.tsx`, `app/dev/loans/DevLoans.tsx` |

New in the database: `line_need`, `loan_cover_ok`, `loan_min_fee`,
`loan_accept`, `decide_loan_ai`, and the column `loans.decision_note`.
Replaced: `propose_loan`, `answer_loan`. **Nothing is dropped**, so every
owner and ACL survives.

## 4. Results

**All green on the bench, 15 harnesses:**

| | |
|---|---|
| `sim/loans.ts` | **253 / 0** — the 241 that guarded 110, plus § AB |
| `sim/loans-from-ai.ts` | **49 / 0** |
| `sim/line-need.ts` | **32 / 0** |
| `sim/rollback-111-rehearsal.ts` | **17 / 0** |
| the other eleven | **346 / 0** unchanged |
| `npm run build`, `tsc --noEmit` | clean |

**Human-to-human loans are the regression suite, not new work.** The 241
assertions written for 110 run against the refactored `answer_loan`. Five
changed, and all five were assertions about *where* the code lives — the
lock, the conditional debit — which moved into `loan_accept` with the accept
half. One behaviour assertion was turned round on purpose: `a computer club
does not lend` was 110's blanket refusal and is now `a computer club no
longer refuses out of hand`.

**Two bugs the tests caught before anyone saw them:**

1. **A `no_fee` man was refused for offering the only fee he is allowed.**
   `decide_loan_ai` compared 0 against the minimum without exempting him.
2. **The rollback's own proof matched `loan_accept` inside `loan_accepted`** —
   the `110-17` inside `110-17a` mistake again. It refused its own rehearsal.

**The races, staged through `propose_loan`** — the entry point the application
calls, never `decide_loan_ai` or `loan_accept`, because a test that starts
past the entry point starts past the cycle:

- two managers asking the same computer club for the same man: the second
  **waits**, and when let through finds him gone. One loan, one transfer row,
  one owner.
- a request while that club is playing: `MATCH_IN_PLAY`.
- **the takeover**, decided *after* `loan_lock` holds both club rows: a club
  that has just gained a manager is left **pending for him**.

**The lock order.** 110's `propose_loan` locked the player and nothing else.
Now that it can accept, it would have held players and wanted matches and
clubs while `answer_loan` held matches and clubs and wanted players — a
cycle. So for a computer club it reads the player **unlocked** to learn whose
he is, takes `loan_lock`, then re-reads him `for update`. A request to a
managed club takes no club locks at all, exactly as before.

## 5. The release package

| step | file | what it is |
|---|---|---|
| 1 | `supabase/migrations/111_RELEASE_DAY.sql` | **read-only.** The settled window, and the baseline: `propose_loan` and `answer_loan` must still be 110's own bodies |
| 2 | the migration, `begin; … rollback;` | the dry run |
| 3 | the migration, `begin; … commit;` | the apply |
| 4 | `supabase/migrations/111_VERIFY_APPLIED.sql` | **read-only, one grid.** Seven bodies by fingerprint, the column, the grants, the arithmetic, 110 still intact |
| 5 | merge #29 | the app, **after** the migration |
| — | `supabase/migrations/111_ROLLBACK.sql` | generated from 110's text; refuses while any request is waiting |

**Both release files have been seen to refuse** — `sim/release-111-run.ts`,
**28 / 0**: 111_RELEASE_DAY reads `unchanged since 110` when 110's bodies are
put back, `ALREADY 111` on this bench, and `CHANGED SINCE 110 -- STOP` on a
hand-edited one; 111_VERIFY_APPLIED catches a rewritten body, a dropped
column, a function opened to `authenticated`, and a `propose_loan` without
its locked-club check. A **dropped** function makes it refuse to run rather
than print a verdict — it calls `line_need`, `loan_min_fee` and
`loan_fee_cap`, and Postgres resolves every function when it parses the
statement, so no `CASE` can decline to use one. Both shapes stop a release.

## 6. Release requirements

1. **110 must be applied first.** It is, since 22 November.
2. **Fresh readings on the day: `111_RELEASE_DAY.sql`, not 110's.** The window
   rule is the same three conditions — zero live or in-progress, zero overdue
   unplayed, 25+ minutes to the next kickoff — but the baseline is not.
   110_RELEASE_DAY checks the ten spliced bodies against the November capture,
   which says nothing about the two functions 111 replaces, and its
   `already_applied` rows would read 10 markers and a present `owner_club_id`
   and look like a refusal when they are the opposite. Use **111**'s.
   If `window: next kickoff` reads `NO FUTURE FIXTURE SCHEDULED`, settle the
   rollover question before anything else — a rollover running or about to
   run is not clear air.
3. **Check the baseline first.** Production's `propose_loan` and `answer_loan`
   must still be 110's own text before 111 replaces them — if a body has been
   hand-edited in the SQL editor, the rollback would put back something that
   was never running. `sim/make-111-rollback.ts` prints both md5s.
4. **Dry run, then apply**, `begin … rollback;` then `begin … commit;`.
5. **The application after the migration**, as with 110: `/api/loans` asks for
   `loan_min_fee`, which does not exist until 111 lands.
6. **Rollback — the order, which is the reverse of the release.**

### Rollback order

**The application first, the database second.** This is the same reversal 110
needed and for the same reason: the deployed app is the thing that would
break, not the database.

1. **Put the 110 application back and let it deploy.** Revert #29's
   application files on `main` and wait for Vercel to finish. While the 111
   app is live, `/api/loans?club=` asks for **`loan_min_fee`** on every man in
   a squad and `app/club/[id]` asks for the same payload — drop those
   functions underneath it and the Loans screen and the whole Buy-or-Loan
   chooser answer errors for every manager. The 110 app never calls them, so
   once it is live the database is free to lose them.
2. **Check nothing is waiting.** `111_ROLLBACK.sql` **refuses outright while
   any loan request is still pending and unexpired** — a request made under
   one set of rules and answered under another is the kind of thing nobody
   can explain afterwards. Let them settle or have them withdrawn; do not
   work around the refusal.
3. **Then the database**, `111_ROLLBACK.sql`, one transaction, every
   precondition a `raise`. It restores `propose_loan` and `answer_loan` to
   110's own bodies, drops the five functions 111 added and the
   `decision_note` column, and asserts afterwards that none of 111 is left.
4. **Do not touch 110.** Nothing in that file drops anything 110 installed.
   `create or replace` keeps each owner and ACL; a drop-and-recreate would
   reset them to `EXECUTE TO PUBLIC`.

**Already-agreed loans keep running, and that is the point.** A player
borrowed from a computer club stays where he is, keeps his `owner_club_id`,
his `loan_until` and his `transfers` row — all of them 110's — and goes home
on the Sunday by the same path as any other: `loan_close`,
`return_loan_early` and `return_loans_at_rollover` never ask whether an owner
has a manager. **Rehearsed, not assumed** (`sim/rollback-111-rehearsal.ts`,
17/0, including `return_loans_at_rollover` bringing one home after the
rollback). What stops is *new* requests to a computer club: `propose_loan`
goes back to raising `NOT_MANAGED`.

## 7. What is not settled

1. **Nothing is verified on production.** Bench only, as everything here
   always is until it ships.
2. **The screens have been driven, with scripted answers, not with real
   data.** The Market row, the chooser, both load failures, the submission and
   the existing Buy/swap path were all clicked through at 375×812 on the real
   pages, with `lib/devMock.ts` swapping the transport and failing closed on
   anything unscripted. What that does not cover is the shape of production's
   own answers: every payload in those runs was written by me.
3. **The shortlist return link loses its half.** Coming back from a club
   reached through the shortlist lands on plain `/market`, not
   `/market?half=list`: 076's back link whitelists `half=clubs` and `pos` and
   nothing else. Pre-existing, unrelated to loans, and deliberately left
   alone — recorded so it is not rediscovered as new.
4. **The first natural rollover with active loans is still outstanding** —
   Sunday 29 November, 22:00 WAT, recorded in `RELEASE-110-HANDOFF.md` §6.
   111 does not change that path, and now there is a second way for a loan to
   exist when it arrives.
5. **The economy.** Fees paid to a computer club leave the game. Bounded —
   25,000 cap, two loans in at a time, one agreement per club per season — but
   it is a new sink and only use will show its size.
