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
| head | `a176269` |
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
| `npx tsx sim/preflight-check.ts` | **62 passed, 0 failed** — one statement, read-only, all ten definitions present and whole |
| `npx tsx sim/release-files-run.ts` | **7 passed, 0 failed** — the preconditions REFUSE (open loan, live match, skipped C1 paste), and the structural statements run. **Not a complete rollback test** — see section 3 |
| `npx tsx sim/release-verify.ts` | **11 passed, 0 failed** — step 5's own queries, checked |

Everything above is the **bench** (`zmbyehqbmvbooxrhxhkw`), which after
repair held the nine spliced functions byte-identical to production. The
bench is not production, and section 5 says what that leaves open.

---

## 2. Applying it to production

Five steps. Steps 1 and 2 are not optional: step 2 **is** the rollback.

### Step 1 — preflight (read-only) — **this is the only step open now**

Run `supabase/migrations/110_PREFLIGHT.sql` in the Club Empire SQL editor,
**download the one result as CSV, and send the file back.**

It is a **single statement** returning a single grid, which is the whole
point: the first version was eight statements, and the editor shows only the
last one's result — so "download the result" would have fetched the count of
outstanding offers and left the ten function definitions, which are the entire
rollback, on the floor. 62 assertions in `sim/preflight-check.ts` hold it to
one statement, to read-only, and to carrying all ten definitions whole with
their signatures, both fingerprints, owners and permissions.

It answers:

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

### Step 2 — save the rollback, then rehearse it

From the CSV, take section **8**'s `definition` column — ten complete
`create or replace function` statements — and anything in section **9b**, and
save them as `supabase/migrations/110_ROLLBACK_PRODUCTION.sql`. **Commit it.**

Then section 6 of this document: install that baseline on the bench, apply 110
on top, and rehearse the *complete* rollback with the ten definitions in it,
asserting rather than printing. Until that has been done, the rollback has
never been tested where it matters.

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
`110_ROLLBACK_PRODUCTION.sql` (from the preflight export) is the ten bodies.

**Every precondition is a refusal, not a label.** The first version asked
them as SELECTs called `must_be_zero` and `should_be_zero` and then carried
straight on into `drop trigger`, `drop function` and `alter table … drop
column`. A select stops nothing: pasted in one go — which is how a file like
this is actually run — it would have dropped `owner_club_id` with a loan open
and nobody the wiser until a manager noticed he owned somebody else's player.
They are `do … raise exception` blocks now, inside one transaction, so a
refusal undoes everything before it.

It also **asserts that the ten captured definitions were pasted**. Skipping
step C1 would have dropped the loan functions and left `complete_offer`,
`make_offer` and the rest still calling `loan_lock` and `squad_load` — every
sale and every takeover broken, by a rollback that reported success.

**What has and has not been rehearsed.** The structural statements have run on
the bench inside a transaction that rolled back — the drops, the rename, the
column removal, in order, bench untouched afterwards (`sim/release-files-run.ts`).
That is **not a complete rollback test** and must not be called one: step C1
is a comment, so the rehearsal never restored a single one of the ten. It
proved the drops parse and run, and nothing about the part that matters most.

The complete rehearsal needs the export, and is section 6 below.

**Permissions are preserved by construction.** Every pre-existing function
goes back with `create or replace`, which keeps the owner and the ACL. Nothing
below drops one. A drop-and-recreate would reset them to Postgres's default of
`EXECUTE TO PUBLIC` — which is how a locked-down function quietly becomes
callable from a browser.

### The order, and how new loans are stopped while it happens

Withdrawal takes minutes and the game is live throughout, so the order is
fixed and the reason is specific — not "it does not matter much".

| | what | why here |
|---|---|---|
| **0** | DB, on its own: `revoke execute on propose_loan and answer_loan from service_role` | **this is how new loan requests are prevented.** Those two are the only doors that CREATE a loan, and `/api/loans` reaches them through the service key — so a proposal or an acceptance fails immediately. `loan_close`, `return_loan_early` and `return_loans_at_rollover` are deliberately left alone, so everyone already out can still come home. Nobody can start something in the window. |
| **A** | DB: `return_loans_at_rollover()`, then a DO block that **raises** unless no player is owned elsewhere | dropping `owner_club_id` with a loan open does not fail — it loses the fact and leaves the player at the borrowing club for nothing. Raises `MATCH_IN_PLAY` if either club of any loan is playing; wait for full time and run it again, it is idempotent. |
| **B** | **App: revert the branch, deploy, confirm `/squad` loads** | `app/api/squad/route.ts` selects `owner_club_id, loan_until`. PostgREST errors on a column that is not there, so dropping them with the loan-aware build still live breaks **the squad screen** — the one every manager uses daily, not the loan screen. That is the whole argument for this direction. |
| **C** | DB: the rest, in one transaction, between rounds | re-checks A's conditions (the game has been running since), asserts the ten were pasted, then the guard, the new functions, the rename, the columns — and asserts nothing of 110 is left before it commits. |

Reverting the app *first* would have taken `lib/rolloverRun.ts`'s call to
`return_loans_at_rollover` with it, so a rollover landing in the window would
reach `apply_rollover` with a loan open and fail its club deletion. Step A
having already emptied the loans is what makes B safe.

Between step 0 and step B, `/loans` is still on screen and a proposal fails
with a permission error. That is the cost of doing this while the game is
live, and it is the smaller cost: refused, not half-done.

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
   exists there is no rollback for the ten spliced functions.** Ola runs
   step 1 and sends the CSV back; everything else in this blocker list is
   downstream of it.
2. **The complete rollback has never been rehearsed** — section 3 and section
   6. The structural statements run; step C1, the ten definitions, is a
   comment, so no test has ever restored one. The rehearsal needs the export.
3. **The dry run (step 3) has not been done against production's bodies.**
   Every splice anchor was verified against the *bench*, which after repair
   matched production byte-for-byte for the nine functions measured on 19
   November — but `respond_offer`, spliced only yesterday, was never part of
   that fingerprint comparison. Its anchor is a single line
   (`select * into v_o from offers where id = p_offer for update;`) and single
   lines are CRLF-proof, but *measured* beats *argued*. The dry run settles it
   in one paste.
4. **Nothing here has been reviewed by anyone but me.** Four rounds of review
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

---

## 6. The complete rollback rehearsal — waiting on the export

Section 3 says plainly what has and has not been rehearsed: the structural
statements run, step C1 is a comment, so **not one of the ten definitions has
ever been restored in a test.** This is what closes that, and it cannot start
until the preflight export comes back.

### What it needs from the export

`110_ROLLBACK_PRODUCTION.sql` — the ten `create or replace function`
statements from section 8's `definition` column, plus anything in 9b.

### What the rehearsal does, on the bench

1. **Install the captured baseline.** Run the ten captured statements on the
   bench, so it is running production's pre-110 bodies rather than its own.
   Record `md5(replace(prosrc, chr(13), ''))`, the signature, the owner and
   the ACL of each — that is the baseline to come back to.
2. **Apply 110** on top of it, exactly as production will: `begin;` the whole
   migration `commit;`.
3. **Run the complete rollback**, step 0 through C7, with C1 filled in from
   the capture.
4. **Assert, not print.** Every one of these fails the run if it does not
   hold:

| assertion | how |
|---|---|
| all ten bodies are back, byte for byte | `md5_lf` equals the step-1 baseline for each of the ten |
| all ten kept their permissions | `proacl` and `proowner` equal the baseline, string for string |
| none still mentions a loan object | no `/* 110-`, no `loan_lock`, `squad_load`, `playable(`, `owner_club_id` |
| no outstanding loan ownership | no `players.owner_club_id` column, and before it was dropped, no row with one set |
| history preserved | `loans_before_rollback_110` still holds every row the rehearsal created, with its player and club **names**; the `loan`/`loan_return` transfers rows still there; the `loan_*` notifications still there |
| appearances and discipline untouched | a borrowed player's `apps`, `senior_apps_total`, `yellows_season`, `bans`, `ban_matches` equal what they were before the loan |
| **a purchase still works** | `make_offer` → `respond_offer 'accept'` → the man changes club, the coins move once, both ways round |
| **a counter-payment still works** | `make_offer` → `respond_offer 'counter'` → `respond_offer 'pay'` |
| **a swap still works** | a one-for-one swap completes |
| **a takeover still works** | `replace_squad` on a club with a picked squad |
| **the refusals are back to pre-110** | a purchase that would take a squad past 28 **completes again**, because the ceiling was 110's and the rollback removed it. That is the sharpest proof the right body went back: it is a behaviour only the pre-110 code has. |
| the preconditions refuse | with a loan deliberately left open, step A and step C0 **raise** and change nothing; with C1 deliberately skipped, C2 raises and the drops do not run |

5. **And the bench goes back to its own state afterwards**, through the same
   capture mechanism everything else uses (`sim/loanJournal.ts`), with every
   column compared — plus the ten bodies put back to the bench's own, since
   step 1 overwrote them with production's.

The last two rows of that table are the ones worth the trouble. Everything
else checks that the rollback did what it said; those two check that it did
something only a correct rollback could do.

### Why it is not done yet

It needs production's bodies, and there is no production connection string on
this machine. The export is the blocker, and it is the first item in section 5.
