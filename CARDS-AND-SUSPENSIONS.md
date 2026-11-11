# Cards and suspensions

Branch `cards-and-suspensions`, cut from `main` at `5f67b17`. **No production
write, no migration applied to production, nothing merged or deployed, and
Release B's minimum-side enforcement is still OFF.** Migrations 089, 090 and
091 are on the bench (`zmbyehqbmvbooxrhxhkw`) only.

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

Migration **090** holds the policy; **091** holds the enforcement.

### What is kept

| | |
|---|---|
| `players.yellows_season` | qualifying yellows this season |
| `players.ban_matches` | league matches he must still miss |
| `players.ban_reason` | `straight-red`, `second-yellow` or `five-yellows` |
| `players.ban_since` | the match_date of the match that imposed the ban |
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
in cannot serve the ban it earned him. And `ban_since` closes the harder case:
a completion processed **late** only serves a ban that was earned *before that
match was played*, so a round-1 fixture disciplined after round 2 cannot
consume a suspension round 2 created. Where bans overlap, `ban_since` holds the
latest imposition — which can delay a sanction by a match but can never
shorten one.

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

## Remaining limitations

**A suspended man may not play a friendly either, and that is an
interpretation.** The approved policy says friendlies neither generate nor
serve a ban. It does not say whether a banned man may appear in one. He may
not, here: one rule everywhere is what `set_lineup` can enforce — it is
squad-wide and has no fixture to ask about — and a friendly still cannot
shorten his ban, which is the part that was approved. Say if you want the other
reading.

**A covered player is not put back automatically when his ban ends.** The
cover moves him to `Reserve`; when the ban expires he is eligible again but his
manager has to pick him. Restoring him on his own would mean overwriting a side
the manager may have chosen since, which is a decision rather than a
correction.

**`cover_suspensions` runs after `cover_injuries` rather than inside it**, for
the drift reason above. If `cover_injuries` sends on a suspended substitute, he
is taken straight back off and somebody eligible goes in his place — two swaps
where one would do, and the resulting side is the same.

**Legacy reds without `redKind` remain unresolved**, by design. They are
counted and reported and earn nothing. No guess at a length, no backfill.

**Three drift differences and six production-only functions** remain recorded
as follow-up items from the 11 November audit. None is started, and none is
touched by this work.

---

## The harnesses

| file | |
|---|---|
| `sim/cards-identity.ts` | 24 checks on attribution. No database. Two men named `S. Adjei` throughout. |
| `sim/second-yellow.ts` | 9 checks over 400 real matches per section. |
| `sim/sent-off-e2e.ts` | 12 checks against bench through the real functions. Records and restores. |
| `sim/cards-live-shot.ts` | 10 checks on the real live page at 392×850, with screenshots. |
| `sim/discipline-e2e.ts` | 21 checks on the policy itself, called directly. Records and restores. |
| `sim/discipline-journey.ts` | 66 checks through the real routes: completion, ordering, retries, cover, selection, substitution, rollover, permissions. Records and restores. |
| `sim/apply-bench-migration.ts` | puts a named migration on the bench, recording the previous definitions to `.<nnn>-bench/before.sql` first and refusing to overwrite one. |

All five bench suites were re-run after 091: 24, 9, 12, 21 and 66, all
passing. `npx next build` is clean.
