# Cards and suspensions

Branch `cards-and-suspensions`, cut from `main` at `5f67b17`. No production
write, no migration applied to production, nothing merged or deployed.

**Cross-match suspension persistence is not implemented**, and will not be
until the four choices in Part 4 are settled. Everything below that line is
either done and demonstrated, or recorded as a requirement waiting on them.

---

## Part 1 — What `main` actually did

Verified against `5f67b17`, not assumed.

**Cards carried a name, not a player.** `MatchEvent.player` is a name.
The type has had an optional `playerId` since chat 59 — added after a squad
replaced mid-match put a goal on the wrong `S. Adjei` — but only goals set
it.

**There was no second-yellow rule.** The red was an independent 4% roll
nested inside the yellow branch. A player could be shown two separate
yellows and play on; and because a red could only appear in the same minute
as a fresh booking, a straight red and a second yellow were indistinguishable
in the record.

**A red card removed a man from a count, not from the squad.** The engine did
`players.length - redCards`; the screen counted reds per side to thin the
drawn shape. No individual was ever marked, which is why a dismissed player
could still be picked — and, as it turned out, still be booked a third time
or credited with a goal, because he remained in `team.players`.

---

## Part 2 — Done and demonstrated

### Identity

Card events carry `playerId`, as goals do. `lib/bookings.ts` reads cards from
the match's own commentary — already on the match row, so a marker survives a
refresh, a reopened panel and a substitution with no new storage.

Attribution is **by row**. An old recording with no id falls back to the name
**only when exactly one man in the squad answers to it**; where the name is
shared, unknown or missing, the card is reported and pinned on nobody.

### The two kinds of red, and how they are told apart

`red_card` events now carry `redKind`: `"straight"` or `"second-yellow"`.
**The engine records which it meant at the moment it meant it**, because
nothing afterwards can tell them apart by inspection.

Old records carry no `redKind` and are reported as `'unknown'` — never
inferred. In the old engine every red appeared beside a fresh booking, so
that pattern describes all of them and distinguishes none; reading them as
second yellows would turn three-match bans into one-match bans on no
evidence.

### What the approved rule cost, measured

The straight-red roll is unchanged: still 4%, still taken on every booking.
Over 3000 matches either side:

| | before | after |
|---|---|---|
| straight reds per match | 0.064 | 0.066 |
| yellows per match | 1.53 | 1.55 |
| **matches with a dismissal** | **6.2%** | **17.3%** |

**Dismissals are 2.95× more frequent.** Nothing was re-tuned to soften that.

**One labelling choice is flagged, not settled.** Where a man already on a
booking commits a foul that *also* rolls the straight red, the engine
currently records `"straight"` — three matches rather than one. The
alternative is that a second booking is always a second-yellow dismissal
whatever the roll. It affects roughly 4% of second-yellow dismissals. Say
which you want.

### A man sent off takes no further part

`stillOn()` removes him from the engine's pickers, so he cannot be booked
again or credited with anything after walking. **Team strength is untouched**
— still the full squad with the `TEN_MEN` multiplier, which is the
calibration the engine was fitted to.

Server-side, migration **089 (bench only)** adds `sent_off_in()`, which reads
the match's own commentary, and three refusals: `make_sub` refuses both ends,
`set_sub_queue` refuses a plan containing him, and `flush_sub_queue` drops
such a change on its own at the whistle while the others go on.

**His `squad_role` is deliberately not changed.** That is what the engine
builds its side from and what Release B's minimum-side counting reads.
**Release B's enforcement is OFF and stays off.**

### Demonstrated on the real bench live-match page

`sim/cards-live-shot.ts`, signed in as the bench test manager at 392×850,
against a staged live match on `rollover-bench`. Screenshots in
`.cards-shots/`. Ten checks, all passing:

| surface | shown |
|---|---|
| Team Management — pitch | `C. Toure` two yellows (count badge), `V. Toure` one, `C. Okonkwo` yellow + red + **SENT OFF** |
| Team Management — bench | `I. Chukwu` booked, still selectable |
| the substitution lists | the same pitch and bench lists, which is where a manager picks off and on |
| Positions & Instructions | all three marked; the sent-off man greyed, his slot dropdown and arrows disabled |
| reload, controls reopened | every marker still there |

`sim/sent-off-e2e.ts` — bench only, records every row it will touch and puts
them back in a `finally`, then reads the status back. Twelve checks through
the real database functions, not the screen: he cannot be replaced, cannot be
brought on from the bench, cannot be queued at either end, and a queued
change for him is dropped at the whistle **while a legal one in the same
queue goes through**. A booked man can still be substituted; a booked
substitute can still be brought on.

---

## Part 3 — Not yet started

**Automatic pre-kickoff cover for suspended players**, confirmed as a
requirement. It depends on suspensions existing, so it waits on Part 4.

Recorded so it is not lost:

- a suspended player left in the starting XI is replaced from the existing
  squad before kickoff, **without the manager being online** and without
  depending on detecting whether he is
- reuse the existing pre-kickoff cover path where it fits; preserve valid
  manager selections and the chosen formation where eligible players allow
- suspended players are unavailable as substitutes too
- **never generate a player, never silently clear a suspension**
- tell the manager which suspended player was replaced and by whom, and
  explain any resulting formation change
- if no eligible replacement exists, report the shortage and follow the
  match-readiness policy — **do not field him, do not switch on Release B**
- it applies to the NEXT match. A man sent off during the current match is
  not replaced, online or offline

Its bench test is specified and unwritten: the manager takes no action
between matches; the suspension is applied; pre-kickoff cover picks an
eligible replacement; and the suspended man cannot enter through the bench or
a queued substitution.

---

## Part 4 — The four choices, plainly

**None of these is decided, and nothing I have said before should be read as
approval.** Each is stated as options with what follows from them.

The approved thresholds are fixed and not in question: **five accumulated
yellows → one match; second-yellow dismissal → one match; straight red →
three matches.**

### 1. League versus friendly: accumulation and ban service

| option | what follows |
|---|---|
| **A** cards accumulate and bans are served in **league matches only** | A friendly cannot shorten a ban. Friendlies already add no appearances, goals, assists or clean sheets — `054` gives them `league_id` null and `fatigue_applied` already true — so this matches how the record already treats them. A red in a friendly still ends that match for the player. |
| **B** cards accumulate **everywhere**, bans served in **league only** | A booking in a friendly can push a player to a league ban. Friendlies become a risk to arrange. |
| **C** cards accumulate and bans are served **everywhere** | A ban can be served in a match that costs nothing, so a friendly arranged between league fixtures can absorb it. |

Mechanically all three are available: `matches.is_friendly` and the null
`league_id` already distinguish them.

### 2. Yellow reset and unserved bans at the rollover

| option | what follows |
|---|---|
| **A** yellows reset, **unserved bans carry** | A player sent off on the last day of a season still misses football. |
| **B** yellows reset, **unserved bans are wiped** | A sanction imposed late in a season may never be served. |
| **C** nothing resets | A five-yellow count accumulates across seasons, so the threshold is reached progressively more often over a player's career. |

Whichever is chosen, the reset belongs inside `apply_ageing`'s existing
once-only claim (`aged_at`), so a retried rollover cannot apply it twice or
skip it.

### 3. Does accumulation trigger every five yellows, and how do dismissal-related yellows count?

Two separate questions.

**(a) Every five, or only the first five?**

| option | what follows |
|---|---|
| **A** every five — a ban at 5, 10, 15 | A persistently booked player keeps being suspended. |
| **B** only the first five in a season | One ban per season from accumulation, however many bookings follow. |

**(b) Do the yellows that produce a dismissal also count toward the five?**

| option | what follows |
|---|---|
| **A** they count | A sending-off can also push him through the accumulation threshold. Whether he then serves both bans or the longer of the two is a further choice. |
| **B** they do not count | A sending-off removes those bookings from his season total, so a dismissal can leave his accumulation record better than a booking would have. |

If (a) is **A** and (b) is **A**, you also need to say whether reaching five
resets the count to zero or whether the next threshold is ten.

### 4. Forfeits and abandonments

| option | what follows |
|---|---|
| **A** an unplayed forfeit **serves** a ban | A fixture that was never played counts against the sanction. |
| **B** an unplayed forfeit does **not** serve | The ban applies to the next fixture that is actually played. |
| **C** a played abandonment **serves** | Football was played and he took no part in it. |
| **D** a played abandonment does **not** serve | The sanction attaches only to completed matches. |

A and C can be chosen independently of each other.

Worth weighing rather than assumed: a forfeited fixture is one a club has
some influence over, so **A** places part of the sanction's length within
reach of the club serving it. Against that, under **B** a suspended player's
ban is unaffected by fixtures his club did not fulfil, which may read as the
club being penalised twice. I am not arguing for either.

**A caution on both:** Release B's forfeit and abandonment paths exist but
their **enforcement is OFF**, and nothing here asks for it to be switched on.
If it stays off, these rows cover a case that does not currently arise.

---

## What happens once Part 4 is settled

Not started, listed so the shape is visible:

- a migration recording accumulation and bans, applied to bench first
- server-side refusal in squad selection, Auto-pick, injury cover, kickoff
  and substitution execution — the same five places, so a ban cannot be
  routed around by using a different screen
- the reason shown to the manager, with matches remaining
- sanctions applied and bans decremented **exactly once** under retries and
  reloads, following the `fatigue_applied` / `aged_at` claim-once pattern
- pre-kickoff cover as specified in Part 3
- bench tests for accumulation, selection rejection and ban completion, with
  two players sharing a name, reloads and repeated processing

---

## The harnesses

| file | |
|---|---|
| `sim/cards-identity.ts` | 24 checks on attribution. No database. Two men named `S. Adjei` throughout. |
| `sim/second-yellow.ts` | 9 checks over 400 real matches per section: the rule, no-row squads, no later events by a dismissed man, bookings across a resume. |
| `sim/sent-off-e2e.ts` | 12 checks against bench through the real functions. Records and restores. `--stage-only` leaves a fixture live; `restore` puts it back. |
| `sim/cards-live-shot.ts` | 10 checks on the real live page at 392×850, with screenshots. |
| `sim/apply-089-bench.ts` | puts 089 on bench, recording the previous definitions to `.089-bench/before.sql` first. |
