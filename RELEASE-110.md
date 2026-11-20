# Release readiness — player loans (migration 110)

Prepared 20 November 2026, against PR
[#28](https://github.com/OlayinkaAkingbade/club-empire/pull/28), still a
draft. **Nothing has been applied to production, merged or deployed.**

`PLAYER-LOANS.md` is the approved rule set and the design. This file is only
about shipping it: what the scope is, how it goes on, how it comes off, and
what is not settled.

---

## 1. Final head, scope and checks

| | |
|---|---|
| branch | `player-loans` |
| head | see the PR; this file was written against `d825e98` plus the release files |
| base | `main` |
| diff | 35 files, +7,750 / −22 — of which **20 files are `sim/`** (test harnesses) |

### The product surface

| area | files |
|---|---|
| migration | `supabase/migrations/110_a_player_can_be_borrowed.sql` (~1,390 lines) |
| new screens | `app/loans/page.tsx`, `components/LoanBoard.tsx`, `lib/useLoans.ts`, `app/api/loans/route.ts` |
| fixture route | `app/dev/loans/page.tsx`, `app/dev/loans/DevLoans.tsx` (`VERCEL_ENV`-gated) |
| touched | `app/squad/page.tsx` (On loan chip), `app/api/squad/route.ts` (two columns), `components/MarketScreen.tsx` (a Loans link), `lib/rolloverRun.ts` (returns before `apply_rollover`) |
| error messages | `app/api/offers/route.ts`, `app/api/market/route.ts`, `app/api/squad/route.ts` — five codes that would otherwise have reached a manager raw |

### What 110 does to the database

- **adds** `players.owner_club_id`, `players.loan_until`, one index on the first
- **adds** the `loans` table, four indexes, the `name_the_loan` trigger, RLS on
  with no policies, granted to `service_role` only
- **adds** the `players_on_loan_guard` trigger
- **adds** 13 functions (`squad_load`, `playable`, `loan_fee_cap`,
  `rollover_gate_at`, `loan_returns_at`, `loan_lock`, `loan_match_in_play`,
  `loan_close`, `propose_loan`, `answer_loan`, `return_loan_early`,
  `return_loans_at_rollover`, `expire_loans`), each revoked from
  `public`/`anon`/`authenticated` and granted to `service_role`
- **splices** 10 existing functions, in 24 separate splices: `complete_offer`, `make_offer`,
  `respond_offer`, `sell_player`, `buy_player`, `offer_for_star`,
  `promote_prospect`, `set_not_for_sale`, `player_state`, `replace_squad`.
  **No existing function's permissions are changed** — the revoke/grant list
  names only the 13 new ones.

### Checks

| | result |
|---|---|
| `npx tsx sim/loans.ts` (bench) | **241 passed, 0 failed** |
| `npx tsx sim/capture-selftest.ts` | **41 passed, 0 failed** |
| `npx tsx sim/capture-selftest.ts --before` | 6 failed, on purpose — the clean-up defects reproduced |
| `npm run build` | clean; `/loans`, `/api/loans`, `/dev/loans` in the route table |
| CI on #28 | 2 passing, 0 failing |
| `npx tsx sim/release-files-run.ts` | preflight runs read-only; all 27 rollback statements run and roll back |
| `npx tsx sim/release-verify.ts` | **11 passed, 0 failed** — step 5's own queries, checked |

Everything above is the **bench** (`zmbyehqbmvbooxrhxhkw`), which after
repair held the nine spliced functions byte-identical to production. The
bench is not production, and section 5 says what that leaves open.

---

## 2. Applying it to production

Five steps. Steps 1 and 2 are not optional: step 2 **is** the rollback.

### Step 1 — preflight (read-only)

Run `supabase/migrations/110_PREFLIGHT.sql` in the Club Empire SQL editor and
keep the output. It answers:

- does anything 110 creates already exist? (decides drop-vs-restore in the
  rollback — every row should read *absent*)
- are all ten spliced functions present exactly once? (an overload makes 110
  raise)
- what owner and ACL those ten carry now
- **is any squad already at 28, and is any pending cash offer now going to be
  refused?** `complete_offer` gains a ceiling it has never had, so this is the
  one place 110 can refuse something a manager has already set in motion.
  Expect no rows; if there are rows, tell those managers rather than letting
  them find out.
- is anything live right now?

### Step 2 — save the rollback

Copy section 5's `rollback_sql` column into
`supabase/migrations/110_ROLLBACK_PRODUCTION.sql` and **commit it**.

Those ten bodies cannot come from this repository. `apply_rollover` differs
from it in two places (migration 105), `sell_player` is 032 plus 033's
substitution, and `set_lineup` and `restore_lineups` match no text here at
all. The repository is not a record of what is running — that is the lesson of
035, and the reason `076_ROLLBACK.sql` exists in the shape it does.

### Step 3 — dry run

In the SQL editor:

```sql
begin;
-- paste the whole of 110_a_player_can_be_borrowed.sql
rollback;
```

DDL is transactional in Postgres, so this exercises every one of the 24 splice
assertions against the real bodies and keeps nothing. Each splice asserts its
anchor appears **exactly once** and raises otherwise, so a dry run that
completes means the apply will not fail partway through a function.

It must finish with no error. If a splice raises, stop: the anchor is not in
production's body and that splice has to be rewritten against what is actually
there (`sim/show-anchor.ts` prints the installed bytes).

### Step 4 — apply

Same paste, `commit` instead of `rollback`:

```sql
begin;
-- the whole of 110_a_player_can_be_borrowed.sql
commit;
```

**Pick the window.** 110 takes locks on `matches` rows, including scheduled
ones, so applying it mid-round makes kickoffs wait on it for the length of the
transaction. Matches run in 6-minute batches; between rounds, with
`status in ('live','in_progress')` returning nothing, is the moment.

The transfer window state does not matter — 110 writes no game row.

### Step 5 — verify

```sql
-- the 24 splices all landed, as whole comments
select p.proname, m.mark
  from (values ('110-1'),('110-2'),('110-3'),('110-4'),('110-5'),('110-6'),
               ('110-7'),('110-8'),('110-8b'),('110-9'),('110-10'),('110-11'),
               ('110-12'),('110-13'),('110-14'),('110-15'),('110-16'),
               ('110-17'),('110-17a'),('110-18'),('110-19'),('110-20'),
               ('110-21'),('110-21a')) as m(mark)
  join pg_proc p on p.pronamespace = 'public'::regnamespace
   and position('/* ' || m.mark || ' */' in p.prosrc) > 0
 order by m.mark;
-- 24 rows. Looking for the bare marker instead of the delimited comment is
-- how the harness once reported 110-17 present while it was absent: "110-17"
-- is inside "110-17a".

-- the migration's own tools are gone
select count(*) as must_be_zero from pg_proc
 where pronamespace='public'::regnamespace and proname in ('one_def','splice_once');

-- the guard is attached, and the columns are there
select tgname from pg_trigger where tgname = 'players_on_loan_guard';
select column_name from information_schema.columns
 where table_schema='public' and table_name='players'
   and column_name in ('owner_club_id','loan_until');

-- the loans table is locked down
select relrowsecurity from pg_class where oid = 'public.loans'::regclass;   -- t
select array_to_string(relacl, E'\n') from pg_class where oid = 'public.loans'::regclass;

-- the new functions are not callable from a browser
select p.proname, coalesce(array_to_string(p.proacl, ', '), 'DEFAULT -- WRONG') as acl
  from pg_proc p
 where p.pronamespace='public'::regnamespace
   and p.proname in ('propose_loan','answer_loan','loan_close','return_loan_early',
                     'return_loans_at_rollover','expire_loans','squad_load',
                     'playable','loan_fee_cap','rollover_gate_at','loan_returns_at',
                     'loan_lock','loan_match_in_play')
 order by p.proname;
-- each should show service_role=X and no anon/authenticated

-- the ten spliced functions kept their owner and ACL: compare with the
-- preflight's section 3 output, row for row
select p.proname, pg_get_userbyid(p.proowner) as owner,
       coalesce(array_to_string(p.proacl, E'\n'), '(default)') as acl
  from pg_proc p
 where p.pronamespace='public'::regnamespace
   and p.proname in ('complete_offer','make_offer','respond_offer','sell_player',
                     'buy_player','offer_for_star','promote_prospect',
                     'set_not_for_sale','player_state','replace_squad')
 order by p.proname;

-- and the return date is 22:00 WAT on a Sunday. NOT "before end_date": that
-- holds on production, where end_date is ~00:59 WAT Monday, and is false on
-- the bench, whose season deliberately ends 10:00Z the same Sunday. The shape
-- is the invariant, not the relation.
select (select end_date from seasons where is_active) as season_ends,
       public.loan_returns_at() as men_come_home,
       to_char(public.loan_returns_at() at time zone 'Africa/Lagos',
               'Dy HH24:MI') as wat;   -- must read 'Sun 22:00'
```

Every query above is run against the bench by `sim/release-verify.ts`
(**11 passed, 0 failed**), so the verification step has itself been checked —
a step with a typo in it passes everything.

Then the application: merge and let Vercel deploy from `main`. The migration
must be applied **before** the deploy, or `/api/loans` answers errors —
`PLAYER-LOANS.md` section 10 lists what changes for managers on paths that
already exist.

**Do not apply the migration and leave the branch unmerged for long.** The
database would then refuse a borrowed man's sale (nothing is borrowed yet, so
this is harmless) and the new 28-player ceiling in `complete_offer` would be
live with no loans to justify it. It is safe, but it is a behaviour change
with no visible cause.

---

## 3. Rollback

`supabase/migrations/110_ROLLBACK.sql` is the order and the preconditions;
`110_ROLLBACK_PRODUCTION.sql` (from preflight step 2) is the ten bodies. All
27 statements of the first have been run end to end on the bench inside a
transaction that rolled back — `sim/release-files-run.ts`.

**Permissions are preserved by construction.** Every pre-existing function
goes back with `create or replace`, which keeps the owner and the ACL. Nothing
below drops one. A drop-and-recreate would reset them to Postgres's default of
`EXECUTE TO PUBLIC` — which is how a locked-down function quietly becomes
callable from a browser.

The order, and why:

| | step | why there |
|---|---|---|
| A | `select return_loans_at_rollover()` and prove nobody is owned elsewhere | a live loan has the player standing at the **borrowing** club; dropping `owner_club_id` with one open makes that permanent and unrecorded |
| B | prove nothing is live | squads change shape as men go home |
| 1 | the ten bodies, from the capture | before the functions they call are dropped |
| 2 | the guard | it raises `ON_LOAN` on any change to a man on loan, so it is an obstacle if left until later |
| 3 | the 13 new functions, callers before called | |
| 4 | `loans` **renamed**, not dropped | it is the only record of who borrowed whom, for how much, and it survives a club deletion because the names are copied into the row |
| 5 | the two columns, last | |

Only the names the preflight reported *absent* get dropped. If it reported one
as already existing, that one is restored from the capture instead.

---

## 4. Rollback once real loans and fees exist

This is the part that changes with use, and it is why step A above is not a
formality.

**A live loan must be sent home first.** `players.club_id` is the borrowing
club while a loan is open. Dropping `owner_club_id` does not fail — once the
guard is gone there is nothing to fail against — it simply loses the fact, and
the borrower keeps the player for nothing. `return_loans_at_rollover()` is the
only thing that puts him back, and it must run while it still exists. It
raises `MATCH_IN_PLAY` if either club is playing: wait for full time and run it
again. **Never drop the column with a loan open.**

**Fees are not reversible, by design.** A fee moves coins manager-to-manager
at acceptance, once, with no refund — the approved rule, disclosed to both
managers above the button before they agree. A rollback does not move them
back and `110_ROLLBACK.sql` does not try. Every one is on the record:

```sql
select t.created_at, t.price as fee, t.player_id,
       f.name as from_club, u.name as to_club
  from transfers t
  join clubs f on f.id = t.from_club_id
  join clubs u on u.id = t.to_club_id
 where t.transfer_type = 'loan' and t.price > 0
 order by t.created_at;
```

so reversing them, if that is ever wanted, is a deliberate correction with a
figure attached — decided in the open, not as a side effect.

**What stays, correctly:**

- `transfers` rows of type `loan` and `loan_return`. Nothing pre-110 filters on
  `transfer_type` beyond displaying it, so they remain in a club's history as
  what they were.
- `loan_*` notifications. `app/inbox/page.tsx`'s `shelfOf()` files an
  unrecognised kind under **League** and renders the row's own title and body,
  so they read correctly and appear on the wrong shelf. Delete them only if you
  want them gone.
- **appearances, cards, bans and `senior_apps_total` earned while on loan.**
  Written by the ordinary match and discipline paths, which 110 does not touch.
  They are his and they are correct.

**The longer loans have been live, the more a rollback costs** — not in risk,
but in truth destroyed: the `loans` table is the only place the arrangements
are recorded, which is why it is renamed rather than dropped.

---

## 5. Blockers, and observations that must wait for real use

### Blockers — these must be closed before applying

1. **The production capture has not been taken.** There is no production
   connection string on the machine this was built on, deliberately
   (`production-keys-live-only-in-the-main-checkout`), so I cannot run the
   preflight or produce `110_ROLLBACK_PRODUCTION.sql`. **Until that file
   exists there is no rollback for the ten spliced functions.** Ola has to run
   steps 1 and 2.
2. **The dry run (step 3) has not been done against production's bodies.**
   Every splice anchor was verified against the *bench*, which after repair
   matched production byte-for-byte for the nine functions measured on 19
   November — but `respond_offer`, spliced only yesterday, was never part of
   that fingerprint comparison. Its anchor is a single line
   (`select * into v_o from offers where id = p_offer for update;`) and single
   lines are CRLF-proof, but *measured* beats *argued*. The dry run settles it
   in one paste.
3. **Nothing here has been reviewed by anyone but me.** Four rounds of review
   found a transaction-local guard, a lock cycle on the real entry path, an
   unscoped capture trigger that destroyed another session's work, and a
   put-back that could not put a row back. That rate does not suggest the
   fifth round would find nothing.

### Observations that can only come from production use

Not blockers. Nothing to do but watch.

- **The 28-player ceiling on `complete_offer`.** Preflight 4a and 4b say
  whether it bites on day one. Over a season it may refuse a purchase a
  manager expected to go through; the message now says why.
- **The fee cap against real player values.** `loan_fee_cap` is a quarter of
  `player_price`, floored to 500, capped at 25,000. The numbers were worked by
  hand and tested, but whether 25,000 is the right ceiling for the squads
  people actually have is a judgement only use will inform.
- **One agreement per pair per season.** Enforced by a partial unique index.
  Whether it feels right with 15 managers, or whether it is too tight, is a
  product question for after.
- **`loan_until` across a real rollover.** Tested against `lib/rolloverGate.ts`
  and on the bench, including the sweep running before `apply_rollover`. The
  first real rollover with a loan open is the one that counts.
- **Computer clubs cannot lend or borrow.** `decide_offer_ai` and
  `ai_offers_round` have no source in this repository, so the feature is
  human-only by necessity, not by design. The `players_on_loan_guard` trigger
  covers them anyway: a borrowed man cannot be moved by any path, with source
  or without.
- **`set_lineup` and `restore_lineups`** are untouched and still match no text
  in this repository. They select by `club_id`, which a loan keeps truthful.
  Recorded as a known unknown; if anything later needs to change them, capture
  their bodies first.
- **Wages remain parked** until loans are finished, as agreed.

### One standing limitation, recorded rather than closed

The browser journey of 20 November — signed in, through the real screens and
`/api/loans` — was staged by capturing **every write by the app's roles** on
the shared bench. That is not isolation: for the length of a staged journey,
another session's `service_role` write would have been captured and undone
with the test's. The mode has been withdrawn (`beginCapture` refuses a role
allow-list; `loan-journey-stage.ts --up` refuses outright) and must not be
re-run there.

The evidence it produced stands, with that limit stated: accepting a loan
through the real screen, proposing one, the On loan chip on the real squad
screen, early return with no refund, `PAIR_USED`, and 375×812 with no
overflow. Repeating it properly would need a genuinely separate database or
capture scoped to one HTTP request. Neither exists, and neither is worth
building to repeat checks already recorded.
