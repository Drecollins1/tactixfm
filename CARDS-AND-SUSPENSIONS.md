# Cards and suspensions

Branch `cards-and-suspensions`, cut from `main` at `5f67b17`. **No production
write, no migration applied to production, nothing merged or deployed, and
Release B's minimum-side enforcement is still OFF.** Migrations 089 to 095 are
on the bench (`zmbyehqbmvbooxrhxhkw`) only.

**Both of the things that were waiting on you are now decided and built**
(12 November): a league-suspended player **may play friendlies** (Part 6),
and a club's next league fixture **waits** while its own earlier match is
unfinished or unsettled (Part 7). Part 8 is where this stands for release.

---

## Two corrections to the record

**The function-drift audit withdrew `apply_ageing`.** An earlier note in
migration 090 said `apply_ageing` was one of the functions where production
and this repository disagree. It is not: that finding was withdrawn. The three
differences the audit left outstanding are **`apply_rollover`,
`cover_injuries` and `announce_change`**. The comment is corrected and the
audit is not reopened.

That correction has a consequence worth stating, because it is the reason
`cover_suspensions` exists as a separate function: `cover_injuries` **is** one
of the three. Changing it on the bench would mean a future production
migration carrying this repository's text over differences nobody has
explained. So suspension cover runs *after* it and corrects its result rather
than reaching into it.

**The overwritten pre-089 recording is lost, and its rollback is
reconstructed.** The exact capture of the bench's definitions before 089 was
written to `.089-bench/before.sql` and then overwritten by the 090 run, which
used the same fixed folder. Saying "nothing lost, the definitions are in the
migrations" was wrong: a reconstruction from the repository is a claim about
what the bench *should* have held, not evidence of what it *did* hold — and if
the bench had drifted, restoring from it would restore the wrong thing. 089's
rollback section now says so in those terms.

Going forward, `sim/apply-bench-migration.ts` writes one folder per migration
**and refuses to overwrite an existing recording**, because a second run of the
same migration would replace a pre-change capture with a post-change one.
`.091-bench/before.sql` is a real pre-change capture, taken before 091 was
applied.

---

## Part 1 — What `main` actually did

Verified against `5f67b17`, not assumed.

**Cards carried a name, not a player.** `MatchEvent.player` is a name. The
type has had an optional `playerId` since chat 59 — added after a squad
replaced mid-match put a goal on the wrong `S. Adjei` — but only goals set it.

**There was no second-yellow rule.** The red was an independent 4% roll nested
inside the yellow branch. A player could be shown two separate yellows and
play on; and because a red could only appear in the same minute as a fresh
booking, a straight red and a second yellow were indistinguishable in the
record.

**A red card removed a man from a count, not from the squad.** The engine did
`players.length - redCards`. No individual was ever marked, which is why a
dismissed player could still be picked — and still be booked a third time or
credited with a goal.

---

## Part 2 — Cards you can see

`lib/bookings.ts` reads cards from the match's own commentary, which is already
on the match row, so a marker survives a refresh, a reopened panel and a
substitution with no new storage. Attribution is **by row**: an old recording
with no id falls back to the name only when exactly one man in the squad
answers to it, and otherwise the card is reported and pinned on nobody.

`red_card` events carry `redKind`: `"straight"` or `"second-yellow"`, recorded
by the engine at the moment it means it, because nothing afterwards can tell
them apart by inspection. **Old records carry no `redKind` and are reported as
`'unknown'` — never inferred, and never backfilled.**

What the approved second-yellow rule cost, measured over 3000 matches either
side, with nothing re-tuned to soften it:

| | before | after |
|---|---|---|
| straight reds per match | 0.064 | 0.066 |
| yellows per match | 1.53 | 1.55 |
| **matches with a dismissal** | **6.2%** | **17.3%** |

Demonstrated on the real bench live-match page at 392×850 (`sim/cards-live-shot.ts`,
screenshots in `.cards-shots/`): the pitch, the bench, the substitution lists,
Positions & Instructions, and every marker still there after a reload.

**A man sent off takes no further part.** Migration **089** adds
`sent_off_in()` and three refusals — `make_sub` refuses both ends,
`set_sub_queue` refuses a plan containing him, `flush_sub_queue` drops such a
change on its own at the whistle while the others go on. **He is never
replaced in the match he was dismissed in**, online or offline.

His `squad_role` is deliberately unchanged: that is what the engine builds its
side from and what Release B's minimum-side counting reads.

`SENT_OFF` had no sentence in the match route's message table, so a manager
trying it was told "Something went wrong: … SENT_OFF". It has one now, and so
does `SUSPENDED`.

---

## Part 3 — The approved policy, and where it bites

Migration **090** holds the policy, **091** the enforcement, and **092** and
**093** the timing of it.

### What is kept

| | |
|---|---|
| `players.yellows_season` | qualifying yellows this season |
| `players.ban_matches` | league matches he must still miss |
| `players.ban_reason` | `straight-red`, `second-yellow` or `five-yellows` |
| `players.ban_since` | the date of the sanction he is currently serving (derived since 092) |
| `players.bans` | the sanctions he still has to serve, one per offence, each with the date it was earned |
| `matches.discipline_applied` | the claim that makes it exactly once |
| `seasons.discipline_cleared_at` | when the rollover wiped it, and the watermark |

### The rules, as approved

- every five qualifying yellows: one match, and the count restarts rather than
  stopping at five
- second-yellow dismissal: one match, with **that match's two yellows excluded**
  and earlier qualifying yellows retained
- straight red: three matches, including a genuine straight red after an
  earlier booking — and that booking still counts
- league matches generate and serve; **friendlies do neither**
- completed league matches and played abandonments serve; **unplayed forfeits
  do not**
- at the rollover, accumulated yellows **and every remaining ban, red-card bans
  included**, are cleared. Nothing carries into the new season, and **every
  card stays in its match's commentary**

A red with **no `redKind`** is counted, reported, and earns no ban. The two
kinds carry different sentences and the alternative to reporting it is
inventing a number of matches.

### Where it bites

| door | how |
|---|---|
| match completion | `apply_due_discipline()`, its own pass on the scheduler after `finish_matches`, **oldest match first** |
| squad selection | `set_lineup` refuses him in the eleven **or on the bench**, with the reason and the count in the message |
| Auto-pick | `bestEleven`/`bestBench` skip him, so the page cannot offer a side the server will refuse |
| pre-kickoff cover | `cover_suspensions()`, beside `cover_injuries` two minutes before kickoff |
| kickoff | the same function again in `playMatch`, before the squads are read |
| substitutions | `make_sub`, `set_sub_queue` and `flush_sub_queue` refuse to bring him on |

**A ban is served and imposed in that order**, so the match a man was sent off
in cannot serve the ban it earned him.

### Overlapping bans, and the two things I got wrong

091 held one `ban_since` per player — the date of the *latest* sanction
imposed on him — and served a ban only from a match played after it. **That is
fixed in 092 and 093, and the behaviour I reported as harmless was not.**

**I said it "can delay a sanction by a match but can never shorten one", as
though erring long were acceptable. It is not approved and it is not
harmless.** With a one-match ban unserved and a three-match ban imposed on top
of it, the single date moved to the later sanction and the fixture that should
have served the earlier one served nothing — so he finished with a match still
outstanding, a suspension stretched by football that was played and paid for.

No scalar fixes it. Holding the *earliest* imposition instead goes wrong the
other way: once the first sanction is served the date is stale, and a fixture
played before the second offence serves it — a ban shortened. Two numbers
cannot answer "which of his sanctions does this match serve", because they do
not know he has more than one.

**092 — he carries his sanctions.** `players.bans` is a list of
`{since, matches, why}`: the date each was earned, how much is left, and what
for. Every qualifying match serves one match of the **oldest sanction already
earned** when that football was played. `ban_matches`, `ban_since` and
`ban_reason` are unchanged in meaning and are now *derived* from the list, so
`is_suspended`, `set_lineup`, `cover_suspensions`, Auto-pick, the squad screen
and every message are untouched.

**093 — a ban is served by a match he MISSED.** Writing the timeline out by
hand and processing the same football in a different order found a second
fault, mine again: 092 still decremented for every player of either club who
had a ban, whether or not he was on the team sheet. Invisible in the ordinary
flow, because a man with a ban is covered out before kickoff. Not invisible
when a completion is late:

> he is sent off in fixture 2 · fixture 2's completion is delayed, so nothing
> has suspended him · he plays fixture 3 and is sent off again · both
> completions are then processed

Under 092, **fixture 3 — which he played, and was sent off in — served a match
of his fixture-2 ban.** A suspension he sat out nothing for. 093 asks whether
he was on that match's team sheet, and the evidence was already on the row:
`matches.lineup_before` holds the eleven and the substitutes each manager had
at kickoff, written by `playMatch`, read by `restore_lineups`, and not cleared
afterwards. A man covered out is in neither list; a man who played is in one.

Two guards now, answering different questions: **`took_part`** — was this a
match he missed? **`since`** — had the sanction been earned when this football
was played? Together they make the served count equal the imposed count in any
processing order, and make each sanction served by matches he actually sat out.

**WITHDRAWN: "a completion delayed past the next kickoff costs him an extra
match, and nothing here can prevent it — the window is one tick".** I wrote
that without reading the completion and kickoff paths. Having read them: a
match is completed only by `finish_matches()`, whose only callers are the two
`finishDueMatches()` calls in `/api/simulate-due`, and each is immediately
followed by a discipline pass over every completed-and-unapplied match, oldest
first, *before* that run kicks anything off. A completion that is merely late
therefore costs him nothing. **Part 7 has the measured ordering, and the four
ways it can still fail.**

A ban with no list behind it — a row from before 092, or one set by hand at the
SQL editor — is treated as one sanction of the length he has left, of unknown
date, which serves normally. That is the one lenient edge, and refusing to
serve on no evidence would make such a suspension permanent.

### The pre-kickoff cover

It does not ask whether the manager is online, because an absent manager is the
case it exists for. It takes suspended men **off the bench as well**, moves the
suspended starter to `Reserve`, and brings in the nearest eligible man — his
own position first, then his own line, then anyone, by rating × freshness,
which is `cover_injuries`' own preference and is what keeps the shape. Never an
injured man, never another suspended one, and **never a generated one**.

If nobody eligible is left he **still comes out** and the shortage is reported.
Fielding him is not an option on any reading of the policy, and Release B is
not switched on to prevent the short side.

The manager is told, once per fixture, who was replaced, by whom, why, how many
matches remain, and what it did to his shape:

> "F. Keita is suspended for 3 more matches (straight red), so S. Toure comes
> in. S. Babatunde is suspended for 1 more match (five yellows), so O. Dlamini
> comes in."

### The season reset

`clear_discipline_at_rollover()` is **its own pass** on `/api/rollover`, not a
line inside `ageIfDue`. A season is aged once under `apply_ageing`'s `aged_at`
claim; if the clear lived inside that call and failed after it, `seasonToAge`
would answer null for ever and the clear would never happen. Found by its own
query, it is simply done on the next tick.

It clears **the most recently closed season and no other.** Every season that
closed before 090 existed also has a null `discipline_cleared_at`, so 091
marks those as cleared — without which the first tick would walk backwards
through them, clearing every live suspension in the game once per tick.

---

## Part 4 — What the real journey proves

`sim/discipline-journey.ts` — **66 checks, all passing**, driven through
`/api/simulate-due` and `/api/rollover` with the bench's own `CRON_SECRET`, and
`/api/squad` and `/api/match` as the manager's own browser does. Nothing in it
calls the discipline functions to *make* something happen; it stages football
and asks the rows afterwards.

| section | what it shows |
|---|---|
| 1 | one tick completes the match and the cards become suspensions unasked: straight red 3, five yellows 1, the count restarted, both with a reason |
| 2 | the match that earned the ban served none of it; and an **older fixture completed afterwards** serves none of it either |
| 3 | two overlapping ticks change nothing; fired together, exactly one caller does the work |
| 4 | **no manager action between fixtures**: both suspended starters are out of the eleven and off the bench, the side is still eleven with one keeper, the banned midfielder is replaced by a midfielder, and the suspension was not cleared to make room |
| 5 | he cannot be put back by hand, named as a substitute, or chosen by Auto-pick — and the eleven Auto-pick *does* choose saves |
| 6 | he cannot come on through the bench or a queued substitution, by direct request, **while a legal substitution of somebody else goes through** |
| 7 | the real rollover route clears every ban and yellow, every card stays in the match record, and a second tick clears nothing again |
| 8 | an old match reprocessed after the rollover brings **no ban back** |
| 9 | all five new functions are executable by `service_role` and by nobody else, and the anon key cannot reach them over HTTP |

Every row it touches is recorded first — the club, its players, the opponents'
players, the fixtures, the league table rows those fixtures move, the manager's
coins, the closed season's watermark and the notices raised — and put back in a
`finally`, with the restoration **read back field by field**: `restored: true`,
0 of 93 players off.

Two things the harness itself had to be told, both worth recording:

- the bench's newest closed season has never been aged, and `/api/rollover`
  calls `ageIfDue` beside the discipline clear. Left alone, one GET would have
  aged every player in the game. The run **borrows** `aged_at` and puts it
  back, so the bench's pending ageing is suppressed for the length of the run
  and unchanged afterwards.
- the late-retry protection reads the watermark of **the match's own season**.
  The first run asserted it against a fixture in the *active* season while the
  rollover had cleared the closed one, and the ban duly came back. That is the
  function behaving correctly; the staging did not describe the case. The
  fixture is now moved into the season that was cleared, which is where this
  case actually lives.

---

## Part 5 — The evidence for the two checks you asked after

### Concurrent and repeated discipline processing

`sim/discipline-journey.ts` section 3, through the real routes and then
tighter:

- **two overlapping scheduler ticks** (`Promise.all([tick(), tick()])` against
  `/api/simulate-due`): the ban was unchanged at 3, and **both ticks reported
  `disciplined: 0`** — neither re-processed a match the other had finished.
- **two `apply_match_discipline` calls fired together** on the same match,
  with its claim deliberately lifted first so there was real work for exactly
  one of them: **exactly one returned `already: true`**, and the ban rose by 3
  and not by 6. Two HTTP ticks cannot be made to collide inside the claiming
  UPDATE on demand; two rpc calls can, which is why this one is direct.
- **a late retry after the rollover** (section 8): the claim is lifted on a
  match whose season has been cleared, the scheduler processes it, and the
  answer is `{"skipped":"SEASON_CLEARED"}` with no ban, and no yellow, coming
  back.

The guarantee underneath all three is one statement:
`update matches set discipline_applied = true where id = $1 and
discipline_applied = false`. At READ COMMITTED the loser of a race re-checks
its own WHERE against the committed row, matches nothing, and is told it was
already done.

### Execute permissions on the new functions

Measured on the bench with `has_function_privilege`, every function 090 to 093
added:

| function | anon | authenticated | PUBLIC | service_role |
|---|---|---|---|---|
| `apply_match_discipline(uuid)` | false | false | false | **true** |
| `apply_due_discipline(integer)` | false | false | false | **true** |
| `clear_discipline_at_rollover(uuid)` | false | false | false | **true** |
| `cover_suspensions(uuid)` | false | false | false | **true** |
| `is_suspended(uuid)` | false | false | false | **true** |
| `ban_summary(jsonb)` | false | false | false | **true** |
| `took_part(jsonb, text, uuid)` | false | false | false | **true** |

The raw ACL is `{postgres=X/postgres,service_role=X/postgres}` — the same shape
as the five functions PR #10 revoked, which is what that PR established as
correct. And over HTTP with the anon key, `POST /rest/v1/rpc/apply_due_discipline`
answers **404**: PostgREST will not expose a function it cannot execute.

These seven assertions are in the journey, section 9, so they are checked on
every run rather than measured once.

---

## Part 6 — Friendlies: a league ban is a league ban

**Approved by you on 12 November, and built.** A league-suspended player may
play in a friendly. Friendlies still neither generate nor serve a suspension,
and a man dismissed in a friendly still takes no further part in it.

**What was mine and is now reversed.** 091 refused to let him be picked at
all, in any match, and I reported that as following from the approved policy.
It did not follow: the policy said nothing about whether he may appear in a
friendly. **Migration 095** moves every refusal to the fixture, which is the
only thing that knows which kind of match it is.

| door | before | now |
|---|---|---|
| `set_lineup` | refused any side containing him | **no refusal at all** — it is squad-wide and has no fixture to ask about |
| Auto-pick (`bestEleven`/`bestBench`) | left him out entirely | picks him **last**: never while eleven eligible men remain, and on the bench behind the fit and ahead of the injured |
| `make_sub` | refused | refuses in a **league** match; allows him on in a friendly |
| `set_sub_queue` | refused the plan | the same, when the plan is confirmed |
| `flush_sub_queue` | dropped that change | the same, at the whistle |
| the kickoff cover | ran for every fixture | runs for **league** fixtures only |
| `coverInjuriesSoon` | covered per club | covers per club's **next fixture**, and suspensions only if it is a league one |
| the squad badge | "Suspended — 2 more matches" | "Suspended — 2 more **league** matches" |
| `apply_match_discipline` | already skipped a friendly | unchanged |
| `sent_off_in` (089) | dismissal removes him from that match | unchanged, friendly included |

**The cost, which is real and was the argument for the other reading.** His
chosen eleven may now contain a suspended man, and on league day the cover
takes that man out and sends somebody eligible on — a side he did not pick,
announced by the existing notice. The badge is what stops that looking like a
bug. Keeping the selection refusal *and* allowing friendly appearances would
need a per-fixture team sheet, which the game does not have: one
`squad_role` per player is the whole model.

**Auto-pick is a judgment call inside the approval, and here it is.** It has
a squad and a shape, not a fixture, so it cannot know which kind of match is
next. League matches are nearly all of the football, so reaching for a
suspended man would hand managers a side that gets corrected every week;
leaving him out of a friendly costs one man in a match the manager can fix by
hand, which is exactly what the policy now allows. So: eligible men first,
every time, and him only where nobody else can fill the place.

*Evidence: `sim/friendly-eligibility.ts`, 25 checks, each door asked BOTH
ways — the same request on a league fixture and on a friendly — because "it
is allowed now" is only half the statement. And `sim/kickoff-hold.ts`
section 4 plays a real friendly through `/api/play` with a suspended man in
the eleven: he is on the team sheet it writes, nobody covers him out, and his
ban is untouched by it.*

---

## Part 7 — Two fixtures, one player; and what the next kickoff waits for

### What serializes two different fixtures updating the same player

Four separate things, and one of them was missing.

**1. The same fixture, twice.** `apply_match_discipline` locks the match row
and then claims it with `update matches set discipline_applied = true where
id = $1 and discipline_applied = false`, so the loser of a race re-checks its
own WHERE and is told `already`. That is the claim I reported before, and it
answers only this question.

**2. Two overlapping catch-up passes.** Each `apply_due_discipline` call is
**one transaction** over the same completed-and-unapplied list in date order,
so the second one blocks on the FIRST match they share — at the match row,
before it has taken a single player row — until the first has finished
everything it claimed. They do not interleave at all. *Evidence: ban-timeline
E4 — with one caller's transaction held open, the second waited the full 1.5
seconds, was then told `already: true`, and the dismissal was imposed once.*

**3. Two different fixtures of one club, on `players.bans`.** Every read of
that column that is followed by a write of it is taken `for update` — the
serving loop with `order by id ... for update`, the imposing loop with its
own select — so the second writer waits, re-reads the committed row at READ
COMMITTED, and applies its change on top. *Evidence: E2, the same two fixtures
fired together three times, both sanctions imposed each time; and E3, two
matches he missed fired together, one match served each and nothing left in
the list.*

**4. What had no protection at all: `yellows_season`.** On the second-yellow
path the `+ r.yellows` update is skipped, so the row has not been taken when
the function reaches

```sql
select yellows_season into v_more from players where id = r.pid;
while v_more >= 5 loop ... end loop;
update players set yellows_season = v_more where id = r.pid;
```

An unlocked read, arithmetic, and a blind write of the result. A yellow
committed by another fixture in that gap is overwritten — not a sanction lost,
a **fifth yellow** lost, and so a five-yellow ban that never arrives. The
serving and imposing loops could also take rows in different orders and
deadlock; a deadlock loses nothing, because the claim rolls back with the
transaction and the next tick redoes the work, but it costs an alert and a
late suspension for no reason.

**Migration 094** is one statement at the top of the work: every player of
both clubs, locked in id order, before any of them is read. One global order,
so two callers sharing a club queue instead of racing; and before the reads,
so each statement that follows sees what the caller ahead committed. The body
is otherwise 093's, and E0 asserts that character for character.

*Evidence that the test is not vacuous: E1 runs the same interleaving against
093's own definition and then 094's. A yellow is committed beside the
dismissal while it is being processed.* **093 ends on four yellows and a ban
of one — the yellow is gone. 094 ends on nought and a ban of two**, the
dismissal having carried the fifth yellow as well.

### What the next kickoff actually waits for

**Also withdrawn: "the window is one tick".** The measured paths:

- `finish_matches()` is the only thing in the game that completes a match. Its
  only callers are `finishDueMatches()` at step 1 of `/api/simulate-due` and
  again on its backlog path, and **each is immediately followed by
  `applyDueDiscipline()`**.
- The order inside one run: play on the live matches → put back each manager's
  pre-kickoff XI → **finish** → **discipline** → repair any computer side →
  cover injuries and suspensions → give squads to new managers → **kick off**.
  So every kickoff in a run is preceded, in that run, by a pass over every
  completed-and-unapplied match, oldest first — the whole backlog, not only
  what this run finished.
- Measured on the bench schedule: a round's ten fixtures kick off **six
  minutes apart**, rounds are **two hours apart**, and a match stays live
  **7.00 minutes** (90-odd minutes at four real seconds each). A club plays
  once a round, so its previous match is completed and disciplined about an
  hour and fifty minutes before its next kickoff.

So the ordering is guaranteed for the ordinary case. **Four ways it could
still fail — and all four are now held, approved by you on 12 November.**

### The gate: `lib/kickoffGate.ts`

One check, called inside `playMatch` **before the fixture is claimed**, so
neither kickoff route can get past it and a third caller added later inherits
it. It holds a league fixture while either club has:

- a league match of its own **still being played** (`live`, or
  `in_progress` — the moment between a claim and a save); or
- an earlier league match **completed but not yet disciplined**.

That second condition is the 50-match cap, the swallowed error and the Play
button all at once, because it asks the **database** what is outstanding
rather than trusting the pass that was supposed to clear it. It cannot be
fooled by a cap or an error, and it is true of both routes.

**What it does not do.** It does not impose discipline early and it reveals
nothing: the reason names the club and says an earlier match is still being
played, or still being settled — never a card, a score or a player. It never
touches a friendly, which has nothing to wait for. And it holds **one
fixture**: every other club in the round plays on.

**A held fixture is left scheduled**, because the check runs before the
claim. Nothing is half-started, the next tick finds it as it was, and when
the blocker clears it kicks off once — the claim that follows is still
`status = 'scheduled'` guarded.

| where | what the manager or the log sees |
|---|---|
| the Play button | **409**, `waiting: true`, and the sentence: *"Club 1's earlier match is still being played. This fixture will kick off as soon as that one has finished."* |
| the scheduler's reply | `waiting`, and `waitingDetail` with the fixture, the code and the same sentence |
| after 20 minutes | an owner alert, `kickoff-held` — a hold is normal for a minute or two, and is a stuck reveal or a failing pass after twenty |

### And one thing the first run of the test found

The run that **loses a kickoff race** used to report "That match is already
being played" as a *failed* match — so two overlapping ticks, which is
ordinary and is most likely exactly when a held fixture is recovering, put a
fixture in the failures and alerted you about the scheduler working. It is
now a hold of its own, `ANOTHER_RUN_HAS_IT`, with no alert. The fixture
still starts exactly once; the claim is still what decides.

*Evidence: `sim/kickoff-hold.ts`, 27 checks. The hold through the real
scheduler with another club's fixture kicking off in the same tick; the same
answer from the Play button; the discipline-outstanding hold; a friendly not
held; and recovery under two concurrent ticks — the earlier result disciplined
once, the fixture started once, and the loser reporting a hold rather than a
fault.*

### What is left

**A club's season stops while the hold lasts.** That is the approved
trade-off — a fixture waiting is better than a side with a sent-off man in it
— and the twenty-minute alert is what keeps it from being quiet. Nothing
clears a genuinely stuck live match by itself.

**The fixtures page still offers Play on a held fixture.** The button is
honest when pressed — it answers with the reason — but the list does not say
"waiting" before he presses it. One screen's worth of work, not done here.

**None of this loses a sanction.** 092 keeps the count and 093 keeps each
served match to one he missed, so whenever the discipline arrives he serves
exactly what he was given. What the hold protects is the opposite case:
a match he should have missed, played.

## Part 8 — Release readiness

**The procedure, the order and the rollback are in
[RELEASE-CARDS-AND-SUSPENSIONS.md](RELEASE-CARDS-AND-SUSPENSIONS.md).**
Nothing has been applied to production, merged or deployed; Release B's
minimum-side enforcement is still off.

### What would be released

| | |
|---|---|
| migrations | 089 to **098**, in that order, then two calls with the deployment between them: `select public.activate_discipline();` before it, `select public.confirm_app_live();` after |
| new columns | `players.yellows_season`, `ban_matches`, `ban_since`, `ban_reason`, `bans`; `matches.discipline_applied`; `seasons.discipline_cleared_at` |
| new tables | `discipline_activation` — one row, the boundary and its count |
| new functions | `sent_off_in`, `is_suspended`, `apply_match_discipline`, `apply_due_discipline`, `clear_discipline_at_rollover`, `cover_suspensions`, `ban_summary`, `took_part`, `activate_discipline`, `exclude_old_engine_match`, `confirm_app_live` — all `service_role` only |
| rewritten functions | `set_lineup`, `make_sub`, `set_sub_queue`, `flush_sub_queue` |
| app | the scheduler's discipline pass and hold, `lib/kickoffGate.ts`, `/api/play`, the squad screen's badges and Auto-pick |

### THE DECISION, TAKEN: it starts here

**Approved 12 November 2026: suspensions start prospectively at
activation.** Nothing is imposed, and no yellow accumulated, from a match
completed before the boundary.

It had to be decided, because `matches.discipline_applied` arrives `false`
on every row — including every match already played. Left alone, the first
tick after the release would have walked the season's history fifty
matches at a time, handing out a suspension for every red card and every
fifth yellow that had already happened, weeks after the event.

**Migration 096** is the answer, and it is deliberately two things:

- `discipline_activation`, one row, and `activate_discipline()`, which are
  **schema and do nothing on their own**;
- the **call**, which is a separate, reviewed step of the release — so the
  boundary is a decision somebody takes at a known moment, with its
  timestamp and its row count written down, rather than a side effect of
  applying a file.

What the call does: marks every match that is not still to be played as
already through discipline; **refuses while any match is live or
in_progress**, so no match falls between the old rules and the new; never
touches a scheduled fixture, including one already past its kickoff time —
that is the first football the policy applies to; writes nothing but
`matches.discipline_applied` and its own record, so commentary, statistics,
scores and the archive are untouched; and answers `already`, with the
first call's own numbers, if it is ever run twice.

**And nothing can impose a historical ban between the migrations landing
and the boundary being drawn, however long that is**, because the only
caller of the discipline pass is the route *in this branch*. Production's
deployed scheduler has never heard of it. That is why the deploy is the
last step and not the first.

**And the gap itself is closed rather than watched.** The old scheduler
can still start a fixture after the boundary, and the first tick of the
new code would discipline that match within the minute — faster than
anyone could exclude it by hand, and excluding it afterwards is no answer
because by then real players are suspended. So **098** makes the
discipline pass inert while a boundary exists and the application has not
been confirmed live: deploy, look at what started in the gap, exclude each
one by name with **097**, and only then `confirm_app_live()`. Nothing has
to be fast and nothing is reversed. The window guards, the per-stage stop
conditions and the rollback are in
[RELEASE-CARDS-AND-SUSPENSIONS.md](RELEASE-CARDS-AND-SUSPENSIONS.md).

*Evidence: `sim/prospective-start.ts`, 37 checks — the refusal while a
match is live, the exclusion and its recorded count, no ban and no yellow
imposed by it, commentary and statistics identical field for field, a
second call changing nothing, and a match completed after the boundary
still earning its three.*

### Before the day

**The capture comes first, and it is the rollback.** `sim/capture-definitions.ts`
reads production's own definitions and grants for everything the release
replaces, in a session the server itself holds read-only, and writes them to
`.release/`. The repository's text is **not** the rollback: it is what the
repository believes production holds, which is the exact thing the audit of
**11 November 2026 — yesterday** — found to be untrue of three functions.
The four this release rewrites (`set_lineup`, `make_sub`, `set_sub_queue`,
`flush_sub_queue`) were not among them, and the check still takes ten
minutes.

**The window** is the quiet hour and a half after a round has finished:
ten fixtures six minutes apart, each live about seven minutes, two hours
between rounds.

**Still untouched and still outstanding**: the three drifted functions and
the six production-only ones from the 11 November 2026 audit; Release B;
legacy reds without `redKind`, which are counted, reported, and earn
nothing.

---

## Remaining limitations

**A covered player is not put back automatically when his ban ends.** The
cover moves him to `Reserve`; when the ban expires he is eligible again but
his manager picks him. Restoring him on his own would overwrite a side the
manager may have chosen since, which is a decision rather than a correction —
and you have now said so explicitly.

**A fixture that is waiting does not play until its blocker clears.** The
hold approved on 12 November is the remedy for a sent-off man taking the
field, and its cost is that a club with a stuck live match sits still while
the rest of the league plays. It is alerted after twenty minutes and the
fixture stays scheduled; nothing here unsticks a live match by itself.

**`cover_suspensions` runs after `cover_injuries` rather than inside it**, for
the drift reason above. If `cover_injuries` sends on a suspended substitute, he
is taken straight back off and somebody eligible goes in his place — two swaps
where one would do, and the resulting side is the same.

**Legacy reds without `redKind` remain unresolved**, by design. They are
counted and reported and earn nothing. No guess at a length, no backfill.

**Three drift differences and six production-only functions** remain recorded
as follow-up items from the 11 November 2026 audit. None is started, and none is
touched by this work.

## The harnesses

| file | |
|---|---|
| `sim/cards-identity.ts` | 24 checks on attribution. No database. Two men named `S. Adjei` throughout. |
| `sim/second-yellow.ts` | 9 checks over 400 real matches per section. |
| `sim/sent-off-e2e.ts` | 12 checks against bench through the real functions. Records and restores. |
| `sim/cards-live-shot.ts` | 10 checks on the real live page at 392×850, with screenshots. |
| `sim/discipline-e2e.ts` | 21 checks on the policy itself, called directly. Records and restores. |
| `sim/discipline-journey.ts` | 68 checks through the real routes: completion, ordering, retries, cover, selection, substitution, rollover, permissions. Records and restores. |
| `sim/ban-timeline.ts` | 56 checks: which match serves which sanction, against a timeline written out by hand, with the same football processed in three orders; and section E, two fixtures of one club at the same time, run against 093's definition and 094's. Records and restores. |
| `sim/kickoff-hold.ts` | 27 checks on the hold, through the real scheduler and the real Play button: the reason, the fixture left scheduled, other clubs playing on, a friendly not held, and recovery under two concurrent ticks. Records and restores. |
| `sim/friendly-eligibility.ts` | 25 checks on a league ban being a league ban: Auto-pick with no database, then every door asked both ways against the bench's own functions. Records and restores. |
| `sim/prospective-start.ts` | 37 checks on the release's own boundary step: the refusal while a match is played, the exclusion and its count, nothing imposed by it, the record intact, a safe retry, football after the line still earning a ban, the pass inert until the application is confirmed live, and a match the old engine played in the gap excluded by name before it. Records and restores. |
| `sim/capture-definitions.ts` | reads a project's current definitions, grants and columns in a server-held read-only session, writes the rollback to `.release/`, and says which of them differ from the repository's last pre-089 text. |
| `sim/badge-shot.ts` | 3 checks on what the squad screen actually says, signed in at 392x850, read out of the rendered page. Read-only. |
| `sim/apply-bench-migration.ts` | puts a named migration on the bench, recording the previous definitions to `.<nnn>-bench/before.sql` first and refusing to overwrite one. |

Every suite was re-run after 095: 24, 9, 12, 21, 56, 69, 27, 25 and 3, all
passing, and 096 added `prospective-start` at 16, each with its restoration read back field by field, plus
`sim/queue-e2e.ts` for the three substitution functions 095 rewrites.
`npx next build` is clean.
