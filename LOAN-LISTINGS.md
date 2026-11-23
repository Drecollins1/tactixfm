# Available for loan — a manager may offer his own player  (112)

**Status: draft PR, nothing applied to production, nothing merged, nothing
deployed. Wages remain parked.**

110 and 111 made the *asking* work: a manager can borrow from any club, in
any league or tier, human or computer. Nothing made the *offering* work. A
manager with a reserve he would happily lend had no way to say so, and a
manager looking to borrow had to open clubs one at a time and guess.

This is the shop window.

---

## 1. What a listing is, and what it is not

**It is a willingness to be asked. Nothing more.**

| It is not | because |
|---|---|
| an acceptance | every request is still answered by the owning manager through `answer_loan`, and he may refuse |
| a reservation | he can be sold, picked, bid for and loaned to somebody else while he sits on the list |
| a loan | no player moves and no coin moves because of it |
| **a gate** | an **unlisted** player is exactly as requestable as he was before 112 |

That last row is the one that matters most, and it is enforced by having no
enforcement: **nothing in 112 is read by `propose_loan`, `answer_loan` or
`loan_accept`.** `sim/loan-listings.ts` asserts that against the installed
bodies, because if one of them ever consulted the column, every unlisted
player in the game would quietly stop being requestable.

---

## 2. The manager journey

**Offering** — Squad → tap a player → **Available for loan**.
One tap, saved at once, like training focus. It ends no bid and cancels no
request. His card then reads *Offered for loan*, and the screen says in words
what that means and what it does not.

**Finding** — Loans → the **Available for loan** chip.
Every advertised player in the game, across every league and tier, newest
first, with his club and his fee ceiling. The *Every club* chip is the browse
that has been there since 110, untouched.

**Finding** — Market → At other clubs → the **Loan** chip.
**The same list, and it crosses every league.** The chip does not filter the
league half; it *replaces* it. That half reads one league on purpose and
stays that way — a purchase is tier-bound and `buy_player` keeps
`market_tier = v_club.league_tier` — but a loan is not, so filtering the
league list would have shown a manager the handful of advertised players who
happen to share his division and hidden the rest of the game. Advertised
players in his own league also carry an *Offered for loan* badge and a
second action, **Request loan**, in the ordinary (unfiltered) list.

### One availability judgement, not two

Both screens call **`loan_window()`**, one SQL function, through
`loanWindow()` in `/api/loans` which `/api/market` imports rather than
copies. The badge in the league list and in a club's squad comes from
`loan_listing_states()` — the same `loan_listing_state` in batch form.

That is not a convention; it is the fix for a real defect. The first version
had the market read `players.loan_listed` straight off the row while the
Loans screen filtered on the state, so a man his manager had advertised last
week and has since put in the starting eleven was **offered on one screen and
hidden on the other, on the same afternoon**. `sim/loan-listings-e2e.ts` §5b
moves him into the eleven and reads both screens back.

### Nothing is lost behind a pageful

`loan_window` **filters first and pages second**, and `loan_window_count`
counts over the same filter. The first version read sixty raw adverts and
asked which were eligible afterwards, so sixty-one dormant adverts placed
this morning would have pushed every live one placed last week off the end —
silently, with a short list and nothing to show anything was wrong.

### And nothing is lost when the list moves under a reader

Thirty at a time, **by cursor, not by offset.**

`offset 30` means *"skip the first thirty there are now"*. A manager reads
page one; somebody on it withdraws his advert; the set shrinks by one; every
row below moves up a place; the row that was 31st is now 30th — **the last
one skipped** — and page two begins at what used to be 32nd. An eligible
player, gone from the browse, with nothing on screen to say so. Client-side
de-duplication is no help: it catches the row seen twice, which is the
harmless half of the same drift.

So page two asks for *the rows after this exact man*:

```sql
(coalesce(loan_listed_at,'-infinity')::timestamptz(3), id)
  < (p_after_at::timestamptz(3), p_after_id)
```

a row comparison in the same order and direction as the `ORDER BY`, which is
why both keys are `desc`. What changes above the cursor cannot cost anybody
a row; an advert placed while he pages carries `now()` and sorts above him,
so he sees it on the next load rather than wedged into a page he has passed.

**`::timestamptz(3)` is not tidiness.** Postgres keeps microseconds;
JavaScript's `Date` holds milliseconds. A cursor read out and handed back
through anything that parses it as a `Date` comes back microseconds *smaller*
than the row it names — so `row < cursor` is false for that row and every row
sharing its stamp, and the next page is empty. Found on the bench: a walk
that should have returned eighty men returned thirty. Rounding the sort key
makes the value a client can hold the value the database orders by, and the
id breaks ties inside the millisecond.

The fees come back with the row, so drawing a page is one round trip rather
than sixty-one.

### A query that fails is not an empty list

`loanWindow` destructured `{ data }` from three calls and threw the errors
away. A broken query became an empty array and a zero, and the screen said
*"Nobody in the game is offered for loan just now"* — a sentence about the
game when the truth was a sentence about the database. The zero count also
said *no more pages*, so the rest of the window went with it.

Now: the three errors are checked, the detail goes to the server log and a
plain sentence goes to the manager. On the **Market**, where that branch *is*
the window, the request fails and says so. On **Loans**, where the window is
one of five lists, it fails in place — `listedError` is printed where the
list would be and the other four are untouched; the chip reads
**Available for loan (!)** so the fault is visible without dropping anyone
onto an error they did not ask for.

Both screens **keep the rows they already have**, offer **Try again**, and
**do not move the cursor**, so the retry asks for the same page rather than
stepping over it. `useLoans.moreListed` and the market's `loadListed` handle
a rejected fetch, a body that is not JSON, `ok: false`, a server-side
`listedError` and a `listed` that is not an array — each of which used to be
a button that stopped spinning with nothing to show for it.

**Asking** — the same sheet and the same `propose_loan` as before. From the
market, *Request loan* opens the club page's chooser already on its Loan
side (`?ask=loan`), with the cap, the floor and the return date.

**Answering** — unchanged. *Asked of you* → *Let him go* / *Keep him*, the
same notification and the same 24 hours.

---

## 3. "Not for sale" — the conflict, and the choice that is Ola's

### The conflict, stated plainly

**Today a man marked not for sale cannot be loaned either.**

That is not an oversight in 110. `players_not_for_sale_guard` (108) raises on
**any** club-to-club move of a marked player, and a loan out and the journey
home are both club-to-club moves. `propose_loan` and `loan_accept` each raise
`NOT_FOR_SALE` in front of it so the refusal is said politely rather than as
a trigger error. `PLAYER-LOANS.md` §5.1 records it.

So **"keep him, but lend him" cannot be said in the game as it stands** — and
a manager may well want to say it.

### What 112 does about it: nothing

* `set_loan_listed` does not look at `not_for_sale`, does not clear it, and
  is not refused by it. The two flags mean two different things and stay
  independent.
* A marked man may therefore be put on the list, and his advert is
  **dormant**: `loan_listing_state` returns `not_for_sale`, the shop window
  does not show him, and `propose_loan` refuses anyone who asks anyway.
* Take the mark off and the advert is live again, with nothing to redo.
* **His own manager is told, in words.** His card reads
  *Not for sale* · *Offered — not showing*, and underneath:

  > He is on the **loan list**, but nobody can see him at the moment: you
  > have also marked him not for sale, and the game will not let a marked
  > player move between clubs at all. He appears again by himself once that
  > changes.

* On the market, an advertised man who is also marked shows **Not for sale**
  and **no loan button** — because there is nothing to try.

*Why not refuse the listing instead?* Then the flag would mean "willing, and
also happened to be unmarked when I tapped it", and the two flags would have
a history between them. Computing availability live leaves one meaning for
each flag and one place that decides.

### The choice, if "lend but not sell" is wanted

Exactly one rule has to change, in exactly one place:

> `players_not_for_sale_guard` would have to let a club-to-club move through
> **when it is a loan or a return**, and stop clearing the mark on those
> moves.

That is a change to the deployed guard that protects every sale in the game.
It needs the loan paths to tell the guard which kind of move they are making
— the mechanism exists (`tactix.loan_move`, which `players_on_loan_guard`
already reads), so it is not hard, but it is a **rule change and not a
feature**, it touches the path every transfer in the game runs through, and
it would want its own migration, its own tests and its own release.

**It is deliberately not attempted here.** 112 ships without it, and the
feature is complete and honest without it: a manager who wants to offer a
player simply does not mark him not for sale.

---

## 4. When a listing clears, and when it only sleeps

### Cleared — the advert is gone and must be placed again

| Event | How |
|---|---|
| a loan is accepted | `club_id` moves to the borrower → trigger `players_loan_listing_clears` |
| he comes home | `club_id` moves back → the same trigger. **He is not re-advertised**: an advert that reappeared by itself months later would be a promise nobody made |
| he is sold, swapped or released | any `club_id` change at all, by any path that exists or ever will — the trigger keys on the column that moves, not on the function that moves it |
| ownership changes | `owner_club_id` changes → the same trigger |
| the club gets a new manager, or loses one | trigger `clubs_manager_clears_listings` on `clubs`. 108 already clears `not_for_sale` on the same event, for the same reason: one manager's decisions must not bind the next |
| the club is deleted | its players go with it, and their adverts with them |

### Dormant — hidden while it cannot be acted on, live again by itself

`loan_listing_state()` is the single place that decides, and both the shop
window and the owner's own screen ask it rather than working it out:

| state | what the owner is told |
|---|---|
| `not_for_sale` | you have also marked him not for sale |
| `in_xi` | he is in your starting eleven — take him out and he appears |
| `away` | he is already out on loan |
| `lend_full` | you already have two players out on loan |
| `squad_too_small` | lending him would leave you fewer than 18 of your own |
| `keepers_needed` | he is your second goalkeeper, and you must keep two |
| `prospect` / `gone` | he is not a senior player / no longer in your squad |

None of these clears the advert, because every one of them undoes itself.

**`in_xi` is worth a note.** `propose_loan` allows a request for a man in the
starting eleven; `loan_accept` is what refuses it — *"He is in their starting
eleven. They must take him out first."* So the window leaves him out: an
advert for him would collect requests his own manager has to refuse. The
club-squad view has disabled him with *in their eleven* since 110, and the
window agrees with it.

### And what does **not** clear a listing

**Taking the advert down does not cancel a request.** The request is a thing
the other manager did; it stands until it is answered, withdrawn or expires.
The screen says so: *"Any request already in still stands."*

**And acceptance re-checks everything on the day.** `loan_accept` re-reads
`ALREADY_GONE`, `ON_LOAN`, `NOT_FOR_SALE`, `IN_XI`, `MATCH_IN_PLAY`,
`BORROW_FULL`, `LEND_FULL`, `SQUAD_FULL`, `SQUAD_TOO_SMALL` and
`KEEPERS_NEEDED` under the lock — unchanged by 112, and proved again in
`sim/loan-listings.ts` §J. **No acceptance has ever depended on a listing.**

---

## 5. Who may change a listing

Only the owning manager, **and the server is what enforces it**.

`set_loan_listed` locks **the club and the player**, then re-checks the
ownership — the order `set_not_for_sale` (108) uses and for the same reason:
if a sale or a loan commits first, the lock waits for it and the comparison
that follows says `NOT_YOURS` rather than leaving an advert on a player who
has gone.

### The manager-change race

The player lock alone left a hole, and it was a real one. `claimed_by` was
read **before** any lock, and a manager change clears every listing at that
club. Interleave them the wrong way —

```
reads claimed_by → the manager changes, the trigger clears → writes true
```

— and the club is left advertising a player on the word of a manager who no
longer runs it. The write is last and the trigger has been and gone.

The club now goes under **`loan_lock`** — the house order, matches then
clubs, stated once and taken the same way by every path that can move a
player; a bare `for update` on `clubs` here would be a second order, and two
orders is how a deadlock is built — and `claimed_by` is re-read under it.

Both orderings are proved in `sim/loan-listings.ts` §N with two connections
through the real function:

| order | result |
|---|---|
| the manager change commits first | the listing blocks on `loan_lock`, wakes, sees a different `claimed_by`, raises `NOT_YOURS`, writes nothing |
| the listing commits first | the manager change blocks, wakes, and its own trigger clears the advert |

**And the test has teeth.** Run against the unlocked body it fails four
ways, the last of them the bug itself — *"AND THE MANAGER CHANGE CLEARED IT
— got true"*.

| who | answer |
|---|---|
| his own manager | yes |
| any other manager | `NOT_YOURS` |
| **the club borrowing him** | `ON_LOAN` — he is in that squad and picked like anyone else, but the advert is the owner's to place |
| the owner, while he is away | `NOT_YOURS` — he is not at that club today |
| an academy boy | `NOT_A_SENIOR` |
| a request with no token | 401 |

Proved through the real HTTP route with real bearer tokens in
`sim/loan-listings-e2e.ts` §3 and §6, not only at the database.

The function is `service_role` only, like every loan function since 110: it
takes the manager's id as an argument, so a copy `authenticated` could
execute would let any signed-in manager pass somebody else's.

---

## 6. What changed

### Database — `112_a_player_can_be_put_on_the_loan_list.sql`

Purely additive. **No deployed function is re-created**, so no owner and no
ACL can be lost, and the rollback is a clean drop.

* `players.loan_listed` (boolean not null default false) and
  `players.loan_listed_at`, plus a partial index
* `loan_listing_state(uuid)` — the one place that decides
* `loan_listing_states(uuid[])` — the same answer for a squad at a time, so
  drawing a list is one round trip
* `loan_window(uuid, int, timestamptz, uuid)` — the shop window itself:
  filtered, **cursor-paged**, with the fees, in one statement, for both
  screens
* `loan_window_count(uuid)` — how many there are over that same filter
* `set_loan_listed(uuid, uuid, boolean)` — lock the club and the player,
  re-check, write
* trigger `players_loan_listing_clears` on `players`
* trigger `clubs_manager_clears_listings` on `clubs`
* grants: `service_role` only

### Application

| file | change |
|---|---|
| `app/api/squad/route.ts` | reads `loan_listed`; returns `listings` (the state per advertised man); new POST action `loanlist` |
| `app/api/loans/route.ts` | exports `loanWindow()`; returns `listed` + `listedTotal`/`listedMore`, paged; the club-squad badge comes from `loan_listing_states` |
| `app/api/market/route.ts` | `?listed=1&page=N` hands to the **same** `loanWindow`; `loanListed` on the league rows now comes from `loan_listing_states`, not the raw flag |
| `app/squad/page.tsx` | the **Available for loan** button, the facts-row label, and the two sentences |
| `components/LoanBoard.tsx` | the two chips, the window section with **Show more**, the badge in a club's squad, and the sheet now carries its own club |
| `components/MarketScreen.tsx` | the badge, the **Request loan** action, and the **Loan** chip, which swaps in the all-leagues list (URL-backed) |
| `app/market/page.tsx` | the window's own fetch and paging |
| `sim/loanJournal.ts` | the restore re-asserts an advert a club change cleared on its way past — see below |
| `components/OfferChoice.tsx` | one line in the loan panel |
| `app/club/[id]/page.tsx` | `?ask=loan` opens the Loan side; the back link carries the filter home |
| `lib/useLoans.ts` | `ListedPlayer`, and `listed` on the hook |
| `app/dev/loans`, `app/dev/market` | fixtures for the new states |

---

## 7. Evidence

| run | result |
|---|---|
| `sim/loan-listings.ts` | **125 passed, 0 failed** — applies 112 inside a transaction that rolls back, then every rule above, the cursor under a shrinking list, and the manager-change race on two connections |
| `sim/rollback-112-rehearsal.ts` | **38 passed, 0 failed** — applies 112, stages a running loan and a waiting request, rolls it back, proves every other function is byte for byte unchanged |
| `sim/loan-listings-e2e.ts` | **63 passed, 0 failed** — the real HTTP routes with real bearer tokens, two leagues, cross-league discovery, both screens agreeing, the cursor on both routes, and a deliberately broken window |
| `sim/loans.ts` | **260 passed, 0 failed** — the whole 110/111 suite, **with 112 applied to the bench**, and the bench restored column by column |
| `sim/release-112-run.ts` | **55 passed, 0 failed** — both release-day files, in both states, fifteen deliberate faults each caught, and the rows-agree-with-the-verdict invariant checked on all of them |
| `sim/loans-from-ai.ts` | **49 passed, 0 failed**, with 112 applied |
| `sim/line-need.ts` | **32 passed, 0 failed**, with 112 applied |
| `tsc --noEmit` | clean |
| `eslint` | no new problem; the six in the touched files are all pre-existing |
| `next build` | **clean**, exit 0 — run because a green `tsc --noEmit` can lean on packages `package.json` never declared, and Vercel runs this |

**And the journey walked in a browser, signed in, at phone width**, against
the bench with two staged managers in two tiers:

1. owner → Squad → **Available for loan** → *"Z. Afolabi is on the loan list.
   Other managers can find him now."*
2. and off again → *"...is off the loan list. Any request already in still
   stands."*
3. marked not for sale as well → *Not for sale* · *Offered — not showing*,
   with the reason underneath
4. borrower (Elite) → Loans → **Available for loan (1)** → Z. Afolabi at
   Club 10 (Bronze), **across the tiers** → the sheet → 5,000 coins → asked
5. owner → Loans → *Asked of you* → **Let him go** → his coins went
   **250,000 → 255,000**, and *Out on loan · at Club 15 · they paid 5,000*
### And the Market journey, for real, across two leagues

The bench ships with one league holding all twenty clubs, so the harness now
stages a second and moves the owner's club into it. Then, signed in as the
borrower (Club 15, Elite, *Bronze League 1*) at phone width:

1. Market → **At other clubs** → 408 players, all from his own league;
   Club 10 is not among them
2. the **Loan** chip → the list is replaced by the window:
   *"Every club in the game, in every league and tier, whose manager has
   offered a player for loan."* — **Z. Afolabi · Club 10 · Loan Test
   League**, a club in another league, *Up to 19,000 coins*
3. **Request loan** → the club page opens on the Loan side with the cap, the
   return date, the 24 hours and the coins → 7,500 → **Asked**
4. back to the market: the same row now reads **Asked for · waiting on them**
   — the back link kept `?half=clubs&loan=1`
5. owner → Loans → *Asked of you* → **Let him go** → his coins went
   **250,000 → 257,500**, and *Out on loan · at Club 15 · they paid 7,500*

### And the two browsing faults, proved against the fault

- **The cursor.** Page one is loaded, a man **on it** withdraws, page two is
  loaded. The man who was 31st is named, and the test asserts the cursor
  returns him *and that the offset it replaced would have skipped him* — so
  the test is known to be showing the bug it was written for. Then the whole
  walk, to prove every advert still standing is reachable. Run in-database
  and through **both routes**. A new advert arriving between pages is checked
  too: it sorts above the cursor, appears in the count, and displaces
  nothing below.
- **The failures.** `loan_window` is renamed away on the bench and both
  routes are called: the market returns `ok: false` with a readable
  sentence and no list; Loans returns `ok: true` with its other lists
  intact, `listedError` set, and `listedMore`/`listedCursor` *not* claiming
  the window is simply finished. Neither message mentions the schema. The
  function is put back in a `finally`, and the window reads again.

### What is NOT covered

* **Nobody has used this on production.** Every rule above is bench
  evidence.
* **Concurrency on the listing itself** is the manager-change race above,
  and that is the only ordering 112 adds: `set_loan_listed` writes one row
  and takes its locks through `loan_lock`. The races that matter for a loan
  are in `propose_loan` and `loan_accept`, unchanged and still covered by
  `sim/loans.ts` §AB and §AC.

### One thing 112 changed in the harness, and why

`sim/loans.ts` restores the bench by writing every captured column back, and
that write moves the player to the club he started at — which fires
`players_loan_listing_clears` and clears the advert the restore was trying to
put back. The run then reported, correctly, that the bench was not restored.

**The trigger is right and was not touched.** A club change really should
clear an advert; the restore is simply a club change the database cannot tell
from a transfer. So `restoreFromCapture` re-asserts the flag in a second
write that leaves `club_id` alone, which neither trigger's `WHEN` matches.
`not_for_sale` has had the same problem since 108 and is deliberately left
alone — re-asserting it would fire `shortlist_news` and write notices nobody
sent, and no harness reaches it today.

---

## 8. The release package

The 110/111 process, unchanged, and **one SQL file per message** with who
runs it, which project, and whether it reads or writes stated *above* the
block.

| step | file | writes? |
|---|---|---|
| 1 | `112_RELEASE_DAY.sql` | **no** — read it, then decide |
| 2 | the same migration wrapped in `begin … rollback;` | no, it undoes itself |
| 3 | `112_a_player_can_be_put_on_the_loan_list.sql` | **YES** — the apply |
| 4 | `112_VERIFY_APPLIED.sql` | **no** |
| 5 | merge, and confirm the Vercel deployment | — |

### What the release-day file asks

**112 replaces nothing**, which is the whole argument for releasing it the
cheap way — so unlike 111 there is **no `base:` row**. 111 needed one
because its rollback restores 110's bodies character for character and a
body hand-edited since would have been restored to something that was never
running. 112's rollback is a list of drops.

- **`>>> WINDOW VERDICT` must read OPEN** — zero live or in-progress, zero
  overdue unplayed, 25+ minutes to the next kickoff.
- **`already_applied` all zero**, and every name free: the two columns, the
  five functions, the two triggers, the index.
- **111 is intact** — its seven bodies by fingerprint, 110's ten markers,
  `loans.decision_note` — and so is everything 112 is built on
  (`loan_fee_cap`, `loan_min_fee`, `playable`, `loan_lock`, `position_line`).
- **Everything `loan_window` reads** exists: `league_clubs`, `leagues.name`,
  `clubs.selected_formation`, and the five `players` columns.
- **Loans in flight are printed and are NOT a blocker**, unlike 111: 112
  touches no loan, no request and no coin.

### What the verification asks

Seven bodies by fingerprint; the two columns; both triggers **enabled, on
the right table, calling the right function, with the right timing and
events (`tgtype` 19 = ROW+BEFORE+UPDATE, 17 = ROW+AFTER+UPDATE) and the
right `WHEN`**; the index **with its expression**; **effective** execute
privileges — anon no, authenticated no, **PUBLIC no**, service_role **yes**
on the five the routes call; the lock order inside `set_loan_listed`; that
no loan function reads `loan_listed`; that `loan_window`,
`loan_window_count` and `loan_listing_states` actually *run*; 110's ten
markers; 111's seven bodies; and that no advert exists yet.

If a function is missing the file **refuses to run** rather than printing a
verdict — the rows call those functions, and Postgres resolves every
function when it parses the statement. Two shapes of failure, both stopping
the release.

### The rows and the verdict read the same checks

That is the shape of the file, not a detail. The first version worked each
answer out twice and the two drifted apart three ways:

- the trigger **rows** checked the `WHEN` clause while the **verdict** only
  counted how many triggers had the right *name* — so one pointing at the
  wrong table, calling the wrong function, firing AFTER instead of BEFORE,
  or **disabled outright** printed a STOP mid-grid and PASSED at the bottom;
- the index row could say `WRONG OR MISSING -- STOP` while the verdict
  never looked at the index at all;
- the permission test matched ACL **strings** for `anon=` and
  `authenticated=`, which walks straight past an explicit grant to PUBLIC
  (it renders as `=X/owner`, with no role name to match) and never once
  asked whether **service_role** — the role every route runs as — could
  execute them.

Every answer is computed once, in the CTEs, and both the row and the verdict
read it. `has_function_privilege` replaced the string matching, because it
follows PUBLIC grants, role membership and the default ACL, none of which a
`like` can see.

**And the harness asserts the invariant itself on every fault: a row that
says STOP may never sit above a verdict that says PASSED.** It found one
immediately — three rows printed a bare count (`110 markers still there 9`)
with nothing to catch the eye while the verdict failed for exactly that
reason. They carry the STOP now.

**Both files are rehearsed, and both are proved to say no.**
`sim/release-112-run.ts` (**55 / 0**) runs them on the bench inside a
rolled-back transaction: the release-day file against a database with 112
*and* without it, the verification refusing to run with 112 off and passing
with it on, and then **fifteen deliberate faults** — a changed body, a
changed 111 body, a missing trigger, a trigger with the wrong condition, on
the wrong table, with the wrong timing, and disabled; a missing index and an
index with the wrong expression; an open grant, an explicit PUBLIC grant on
a route function and on a trigger function, service_role losing EXECUTE; a
loan function taught to read the column; an advert already standing; and the
lock order removed. Every one is caught, and on every one the rows and the
verdict agree.

### Rollback order

**THE APPLICATION FIRST, AND THAT ORDER IS NOT OPTIONAL.** Three routes read
`players.loan_listed` and call these functions — `/api/squad`, `/api/loans`
and `/api/market`. Drop them while the deployed code still asks for them and
**`/squad`, `/loans` and the market's other-clubs half all fail to load**,
which is a worse outage than the feature.

| order | step | check before going on |
|---|---|---|
| 1 | revert 112's app commits on `main` | the Vercel deploy is green |
| 2 | open the live site | `/squad`, `/loans` and `/market?half=clubs` all render |
| 3 | run `112_ROLLBACK.sql` on production | its own proof block raises if anything of 108/110/111 moved |

**There is no precondition to wait for.** Unlike 111's rollback, this one
does not refuse while loan requests are open, and that is deliberate: it
removes nothing a request depends on.

**What is lost: the adverts, and only the adverts.** Every manager who had
advertised a player must advertise him again. No loan is cancelled, no
pending request is affected, no coin moves, no player moves, and
`not_for_sale` is untouched. The file prints how many adverts it is about to
lose **before** it drops anything, and `sim/rollback-112-rehearsal.ts`
(38 / 0) proves each of those claims with a running loan and a waiting
request staged first.

**If it has to go back on afterwards**, the migration is idempotent — every
object is `if not exists` or `create or replace` — so re-applying is the
same step 3 of the release, and the adverts stay lost.

**What is lost: the adverts, and only the adverts.** Every manager who had
advertised a player must advertise him again. No loan is cancelled, no
pending request is affected, no coin moves, no player moves, and
`not_for_sale` is untouched. The file prints how many adverts it is about to
lose *before* it drops anything, and the rehearsal proves every one of those
claims.

Unlike 111's rollback, this one does **not** refuse while requests are open,
and that is deliberate: it removes nothing a request depends on.
