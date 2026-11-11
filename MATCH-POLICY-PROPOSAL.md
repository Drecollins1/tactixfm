# The minimum side, the walkover, and when it starts

**Status: Release A shipped. Release B complete on its branch, switched
off, not deployed.** `ENFORCE_SHORT_SIDES` is false and `MIN_PLAYERS` is
still 3, so production enforces nothing. Migrations 085 and 086 are applied
to the **bench only**; production has neither. Release B lives on
`walkover-and-short-sides`.

All four build items are done, the displays have been looked at on a real
phone-width screen, and every test is green. So section 6 carries a
**recommendation** rather than a sketch: enforcement at the season 14 → 15
boundary, Sunday 22 November 2026.

Your three decisions — nought coins on an awarded result, a lead of three
goals, and the goalkeeper requirement kept with a warning — are in the code
and in section 6. **Nothing is waiting on you.** The recruitment check came
back clean: `buy_player` bounds only the top, so the recovery path is open,
and production had not drifted from the migrations (section 5).

Ola's decisions from chat 60 are written in as rules, not options.

---

## 1. The rules

### Starting a match

> **Seven to eleven eligible players, exactly one of them a goalkeeper.**
> Only players who can actually take the field are counted.

**Eligible** means in the Starting XI and **not injured** (`injured_for = 0`).

**Low freshness is not ineligibility**, and the two are kept apart
deliberately. A tired man is available; he is simply worth less on the day,
which `onTheDay()` already prices. He counts towards the seven in full. Only
an injury takes a man off the sheet.

This also closes a hole: `playMatch` never filtered injuries, so an injured
man left in the eleven took the field. `cover_injuries()` swaps him out —
but only if the squad holds a fit replacement, which a thin squad does not.

### During a match

> **Seven men on the pitch is the floor. Below it the referee stops the
> match. It is never silently continued.**

Counted in **bodies on the pitch** — the eleven that started, less anyone
sent off. The result carries `abandoned: { minute, side, men }`, and an
abandoned match never resumes: its state is parked at 999 and it carries no
half-time and no full-time whistle, so it can never be mistaken for a played
result.

**The goalkeeper is not part of the running check.** Exactly one keeper is
required to *start*; a keeper sent off mid-match leaves an outfielder in the
gloves, as in football, and must not abandon the fixture.

### Two different things, kept apart

A fixture that never starts and a match stopped at minute 63 are not the
same event and must not be recorded as one.

| | **Pre-match forfeit** | **Abandonment in play** |
|---|---|---|
| When | checked once, at kickoff | checked every minute, as cards fall |
| Trigger | fewer than 7 eligible, or not exactly 1 fit keeper | fewer than 7 **on the pitch** |
| Keeper rule | applies — exactly one, fit | does **not** apply; an outfielder goes in goal |
| Existing score | there is none | **the score when it stopped is the starting point** |
| Awarded result | 3–0, or 0–0 if neither can start | 3–0 to the opponent, **unless they already lead by more, in which case the real score stands** |
| Player statistics | none, for anybody | **kept** — the football up to that minute was played |
| Fatigue | none | **kept** — those minutes were run |
| Injury rolls | none | **kept** for injuries already sustained; none rolled at a full time that never came |
| Rewards | none | none beyond the league points above |
| `matches.forfeit` | `home` / `away` / `both` | the same, plus the minute in `abandoned` |
| Events | no kickoff, no whistles | **everything up to the abandonment is kept**, including a half-time that already happened; nothing after it is written, and there is no full-time whistle |

**Why the score survives an abandonment and not a pre-match forfeit.** In a
pre-match forfeit no football existed, so crediting an appearance would be
inventing one. In an abandonment sixty-three minutes genuinely happened:
goals were scored, legs were run, a man was hurt. Erasing them would punish
the opponent, who did nothing wrong, and would silently delete a goal a
manager watched go in.

**The 3-goal clause** is football's own: a result is awarded to the
non-offending side unless they are already better off than the award, in
which case the real score stands. Without it, a side leading 5–0 when the
opponent collapses would be *reduced* to 3–0.

### The four cases, worked

> These are printed by `sim/abandoned.ts` against the real functions on real
> tables. The numbers below are its output, not a description of it.

In every row **Alpha FC is at home and is the side that could carry on.**
"Played" is what happened on the pitch; "awarded" is what the league table
is given. They are stored in different columns and neither overwrites the
other.

| | played | awarded | Alpha | Beta | Alpha's players | Beta's players |
|---|---|---|---|---|---|---|
| Alpha winning **5–0** | 5–0 | **5–0** — stands | W, 3 pts, GF 5 | L, GA 5 | 5 goals, 5 assists, 11 apps, **1 clean sheet** | 11 apps |
| Alpha winning **2–1** | 2–1 | **3–0** — replaced | W, 3 pts, GF 3 | L, GA 3 | **2** goals, 2 assists, 11 apps | **1** goal, 11 apps |
| Alpha losing **0–2** | 0–2 | **3–0** — replaced | W, 3 pts, GF 3 | L, GA 3 | 11 apps | **2** goals, 11 apps |
| **both** unable | 1–1 | **0–0** — labelled | **F**, 0 pts, GF 0 | **F**, 0 pts, GF 0 | 1 goal, 11 apps | 1 goal, 11 apps |

Four things to read out of that table.

**The score played is never destroyed.** Row 3 is the clearest: Alpha was
*losing* 0–2 and is awarded a 3–0 win, and Beta's two scorers keep their two
goals. The match page still shows the 0–2 that happened.

**An awarded goal belongs to nobody, and that is structural rather than
careful.** Goals and assists are credited by `apply_match_fatigue()` reading
`matches.commentary` — the engine's own events. An awarded goal has no
event, no scorer and no assister, because nobody kicked it. There is nothing
for a credit to attach to. Row 2 is the test that matters: 2–1 played and
3–0 awarded are **both three goals**, so a total-based check would pass while
the goals had in fact moved from one club to the other. The assertion
compares each club's table goals against its own players' goals.

**Row 4 is 0–0 and is not a draw.** Neither club takes a point, a goal or a
`drawn`; both take `played + 1` and `forfeited + 1`. In a form strip both
show **F**, which is a fourth letter beside W, D and L precisely so that no
page can render one without having decided what it means.

**The clean sheet in row 1 is deliberate, and it is withheld in rows 2–4.**
Alpha's keeper really did keep a 5–0, so he is credited. A club that caused
the abandonment is never credited one, whatever the played score — you do
not earn a clean sheet in a match you walked away from.

**Applied once, including after retries.** In each case the whole path is
then run twice more — `save_advance`, `apply_match_fatigue`,
`finish_matches` — and a snapshot of the league table, every player row and
every manager's purse is compared byte for byte before and after. Nothing
moves. `save_advance` refuses both retries (its guard is the engine-state
identity), `apply_match_fatigue` answers `alreadyDone`, and
`finish_matches` returns 0.

**One completion path, not two.** This is the design decision the once-only
guarantee rests on. `save_advance` records the abandonment and sets
`full_time_at = now()`, but does **not** complete the match: the ordinary
ending machinery — `restore_lineups`, `apply_match_fatigue`,
`finish_matches` — picks it up on the next tick exactly as it does a match
that reached ninety minutes. A second, parallel completion path for
abandoned matches is how a squad gets tired twice.

### Below the minimum

| | awarded | points | league table |
|---|---|---|---|
| **One side short** | **3–0** to the opponent | **3** to the opponent, 0 to the defaulter | ordinary **win** and **loss** |
| **Both sides short** | **0–0**, labelled a double forfeit | **0 each** | **neither a win, a draw nor a loss** |

**A double forfeit must never read as a goalless draw.** It increments
neither `drawn` nor the goal columns. A new `league_clubs.forfeited` counter
keeps the row self-consistent:

```
played = won + drawn + lost + forfeited
```

so the table page can rely on that identity instead of inferring a draw from
a gap. `matches.forfeit` holds `home`, `away`, `both` or null, and travels
into `match_archive` so the label survives the rollover.

### What an unplayed fixture does not produce

> **No player statistics, no fatigue, no injury rolls, no match-result
> coins.**

`apps`, `goals`, `assists` and `clean_sheets` are untouched for both clubs —
in particular the opponent's keeper gets no clean sheet for a match that did
not happen. Freshness does not drop. `injured_for` is neither rolled nor
ticked down. No coins are paid. There is no per-match coin reward in the
game, and season prizes come from `season_results` at the rollover, which
the points above already feed, so there is no separate rule to write.

### Sendings-off

> **Approved: each actual sending-off is an additional disadvantage.**

A side keeps `0.70 ^ (11 − men)` of its strength. Ten men is `TEN_MEN`
exactly, so chat 41's calibration is preserved to the bit. A second red now
costs a further 0.70 where the old engine gave it away free.

| men | 11 | 10 | 9 | 8 | 7 |
|---|---|---|---|---|---|
| keeps | 1.000 | 0.700 | 0.490 | 0.343 | 0.240 |

The red card **feeds the man-count** rather than multiplying beside it, so a
sent-off man cannot be charged for twice. That is structural, not a matter
of care.

---

## 2. The tests

All green. None touches production.

### `sim/short-handed.ts` — the engine change

- full strength **1200/1200 bit-identical** to the pre-change engine
- one red card **1162/1162 bit-identical**; only the 38 two-red matches moved
- fewer men has the intended effect: 10 men −0.96 goals (14.9σ) … 7 men −2.18 (32.1σ)

### `sim/below-the-minimum.ts` — the floor

- 300 ordinary matches, **0 abandoned**
- seven men plays; six does not, and the result names the side and the minute
- eleven less four reds is seven and plays on; less five is six and does not
- six against six is recorded as `both`, not whichever was checked first
- an abandoned match does not resume, and has no half-time or full-time
- a keeper sent off does not abandon the match
- injured is ineligible; **freshness 0 is still eligible**

### `sim/forfeit.ts` — the table and once-only processing

Run against the bench in a scratch schema, rolled back.

- one side short: 3–0, three points, ordinary win and loss, no `forfeited` mark
- both short: labelled, **zero points each, `drawn` did not move**, both
  counted as having played, both marked `forfeited`
- `played = won + drawn + lost + forfeited` after every case
- nothing else moved: apps, goals, freshness, an existing injury, coins
- **two real sessions racing**, with an unsafe control:

```
   the UNSAFE version (select, then update)
      sessions that claimed it   2
      points awarded to Beta     6   (3 would be correct)

   migration 085's version (one claiming UPDATE)
      sessions that claimed it   1
      points awarded to Beta     3
```

The control matters. Without it a passing race proves only that the race did
not happen to occur. The guard is the claiming `UPDATE ... WHERE status IN
('scheduled','pending')` itself: at READ COMMITTED it takes the row lock and
re-checks its own WHERE against the committed row, so exactly one caller
matches. A `select` then `update` is the mistake 084 was written to fix, and
the control shows it paying out twice.

### `sim/abandoned.ts` — the abandonment, and once-only after retries

Bench, scratch schema, rolled back. The functions are **read out of the
migration file itself** rather than retyped, so the test cannot pass against
a version of the rule that is not the one being shipped.

- the **four cases** above, each printed with played score, awarded score,
  both league rows and what reached the players
- **192/192** scores agree between `awarded_from()` in SQL and
  `awardedFrom()` in `lib/forfeit.ts` — three sides × 0–7 × 0–7. Two copies
  of one rule drift; this compares them rather than trusting them
- the whole path run **twice more** per case, with the league table, every
  player row and every purse compared before and after: **nothing moves**
- no half-time break is taken on a match that has just been stopped (a
  thirty-second pause in a match nobody will play again would hold the
  fixture, and on a Sunday the rollover behind it)
- **an ordinary 2–1 is completely unaffected** — 3 points, 2 goals, 1
  against, `forfeited` 0, and **1,500 coins still paid**. 086 rewrites
  `finish_matches` and `apply_match_fatigue`, which run on every match in
  the game, so this is the assertion that matters most

### `sim/who-could-not-play.ts` — naming the right side

The expensive mistake is not missing a thin squad, it is **naming the wrong
one**. A 3–0 the wrong way round is worse than leaving the fixture
scheduled, because it is silently wrong and it moves the table.

- **169/169** fixtures from 0 to 12 men a side name the right side, with the
  expected answer derived from the rule rather than from the code
- six against six is `both`, not whichever was looked at first
- eleven names with six fit men cannot play; seven fit and four injured can
- **an injured goalkeeper does not satisfy the one-keeper rule**
- it found a real bug: `sideThatCannotPlay` was handing an already-filtered
  squad to `squadProblem`, which silently reduced *"can field only 5
  eligible players (6 injured)"* to the same sentence with the explanation
  removed — the part that tells a manager **why** he is a man short

### `sim/end-to-end-walkover.ts` — the whole path, on real tables

The bench's **own** tables, with 085 and 086 really applied — not a scratch
schema, because the point is to exercise the real columns, the real triggers
and the real TypeScript.

```
the scheduler's query -> playMatch -> CannotFieldSide -> the route's
  retrying resolver -> resolve_forfeit -> league_clubs -> the page rows
```

- one fixture names `away`, another names `both`
- **both fixtures are back at `scheduled`, not stuck `in_progress`** — which
  is the state `resolve_forfeit` claims on; if `playMatch` left them
  `in_progress` the walkover could never be awarded at all
- three further calls claim nothing; two separate sessions racing one
  fixture → exactly one wins
- the league table: 3–0 and three points one way, nothing either way for the
  double forfeit, and `played = won + drawn + lost + forfeited` throughout
- nothing reached a player: no appearances, no tiredness, no injuries
- the stored rows put through the real display functions: **W/L** for the
  walkover, **F/F** for the double forfeit
- the bench is put back, and the undo is registered **before** anything is
  changed. It was not, first time: an assertion threw halfway and the
  finally block ran with a half-empty list, leaving two forfeits and six
  moved league rows behind. A rollback that only works when nothing goes
  wrong is not a rollback.

### `sim/recover-below-the-floor.ts` — managers can recover

**Written 10 November and now in the repository.** It had been named in this
section since chat 60 and did not exist: the numbers below were measured once
and nothing committed could reproduce them.

The bench only, a scratch schema inside one transaction that is always rolled
back, run with `TACTIX_ENFORCE_SHORT_SIDES=1` — because recovery is recovery
from the rule that will be enforced, and `squadProblem()` returns null for
everything while the switch is off.

`buy_player`, `sell_player`, `player_price`, `sell_value` and `age_factor` are
lifted verbatim out of 007 and 032 and rewritten only to live in the scratch
schema, so the rule under test is the shipped rule. Whether the resulting side
is playable is decided by `squadProblem()` imported from `lib/playMatch.ts` —
the same function the scheduler calls before a fixture — not by the test's own
opinion.

The manager it starts from is the hard case: nineteen players, four fit
outfield men, and **both goalkeepers injured**, so there is no fit keeper
anywhere in the squad and no rearrangement that produces a legal side.

```
buy_player    v_size >= 28     caps the TOP only
sell_player   v_size <= 18     holds the floor

a club trimmed to 12:  buy_player succeeded, sell_player -> SQUAD_TOO_SMALL
```

Buying is open all the way down; selling is blocked at eighteen, so a manager
can always *name* eleven however many are hurt.

**What it actually takes, counted from the market log rather than retold.**
He starts with **four** fit outfield men and no fit keeper. He sells one
injured reserve (nineteen to eighteen), then signs **five** players — one
goalkeeper and four outfield — for **164,000 coins** in all. That leaves
eight fit outfield men and one fit keeper: **nine**, which the engine allows,
and the test asserts the arithmetic (`4 + 4 + 1 = 9`) so this paragraph cannot
drift from the run again. An earlier write-up said "a keeper and three
outfield men" and had dropped the centre-back signed in section 3, which made
the totals read as eight against a run that named nine.

Three further protections are asserted, as the other half of "cannot dig
himself deeper":

- a man in the Starting XI cannot be sold out from under it (`IN_XI`)
- a club with two keepers cannot sell one (`NEED_TWO_KEEPERS`) — reached only
  at nineteen, because the size check comes first
- the price must match exactly (`PRICE_CHANGED`), and a manager with no coins
  cannot buy at all (`NOT_ENOUGH_COINS`)

#### Two assumptions, reported rather than assumed away

**Affordability.** Recovery costs coins: **164,000 for the five signings**,
the goalkeeper alone 36,500, against a starting balance of 400,000 in the
test. A manager with no coins cannot recover by buying — `NOT_ENOUGH_COINS`
is asserted. He can sell down to eighteen to raise some, which is the only
reason that floor is a floor and not a wall. The figures are a measurement of
one constructed squad at Bronze prices, not a tariff: what a real recovery
costs depends on who is on the shelf.

**The transfer window, and this is the one that matters.** `buy_player` and
`sell_player` both begin with `if not transfer_window_open() then raise
exception 'WINDOW_CLOSED'`, and that function reads the wall clock: Monday,
Sunday from 09:15, and Thursday 18:00–22:00, Lagos. Sections 2 to 6 stub it
open — otherwise the test would prove nothing on five days in seven — and
**section 7 puts the real function back and asks what today's answer is.** Run
on Wednesday 11 November it answered `false`, and `buy_player` raised
`WINDOW_CLOSED`.

So the sentence this section used to end on — "a manager who loses players can
always rebuild" — is true only while the window is open. **On the other days a
manager whose only goalkeepers are all injured cannot sign one, cannot
rearrange his way to a legal side, and under enforcement would forfeit a
fixture he had no way to avoid.** Selling is shut by the same gate, so he
cannot even raise coins.

Flagged there, and answered in section 6: **“Recovery while transfers are
closed — the comparison”.** Normal windows stand for the observation period;
emergency recruitment is recorded, unapproved and unbuilt.

---

## 3. Two releases, and what is in each

### Release A — warnings only. `squad-readiness-warnings`

**7 files, 723 insertions. No engine file. No migration. No rule changes.**

```
app/api/dashboard/route.ts        the readiness payload
app/dashboard/page.tsx            renders the panel
app/dashboard/ReadinessPanel.tsx  the panel, shared with /dev
app/dev/readiness/page.tsx        every state, closed on production
app/dev/readiness/DevReadiness.tsx
lib/readiness.ts                  what to say -- pure
sim/readiness-note.ts             asserts every case
```

Not one line of match code. `git diff main --name-only` names no file under
`lib/engine/`, `lib/playMatch.ts` or `supabase/`. **This can ship on its own
and alters no match.**

The panel shows who retires, when the season turns, what the squad will be
left with, how short the bench is, and the transfer deadline — in WAT and
the manager's own clock. Inside a day of the deadline it changes from
stating it to *"Last chance to sign anyone"*.

The minimum-side copy sits behind `MIN_PLAYABLE_ANNOUNCED = false`, so no
rule is announced that is not in force.

### Release B — enforcement. `walkover-and-short-sides`

```
THE ENGINE AND THE RULE
  lib/engine/match-engine.ts   shortHanded(), MIN_ON_PITCH, abandonment,
                               ENFORCE_SHORT_SIDES -- the one switch
  lib/engine/types.ts          Abandonment
  lib/playMatch.ts             eligibility, the 7-11 rule, CannotFieldSide,
                               sideThatCannotPlay()
  lib/forfeit.ts               awardedFrom(), standingFor(), forfeitNote()

THE RESOLUTION
  lib/liveMatch.ts             the abandonment write-back, through save_advance
  app/api/simulate-due/route.ts  the walkover path, retries, the alert
  app/api/play/route.ts        "this fixture will be awarded shortly"

THE DATABASE
  supabase/migrations/085_a_fixture_that_cannot_be_played.sql
  supabase/migrations/086_a_match_that_stopped.sql

THE DISPLAYS
  lib/leagueForm.ts            'F', and form following the awarded score
  app/table/page.tsx           the F column and its footnote
  app/api/fixtures/route.ts    played vs awarded, and 'F' never a 'D'
  app/fixtures/page.tsx        the row, and the line that says why
  app/page.tsx                 the front-page tag

THE TESTS
  sim/short-handed.ts  sim/below-the-minimum.ts  sim/switch-off.ts
  sim/forfeit.ts  sim/abandoned.ts  sim/who-could-not-play.ts
  sim/end-to-end-walkover.ts  sim/apply-to-bench.ts
  sim/squads-against-the-rule.ts
```

It carries Release A beneath it, so the ship order is real rather than
asserted. **`ENFORCE_SHORT_SIDES` is `false`**, and `sim/switch-off.ts`
proves seed-by-seed against the engine production is running that merging it
changes no match: 800/800 bit-identical at 11, 10, 9, 8, 7, 5 and 3 men and
at one, two and three red cards, 0 abandonments, and the eligibility filter
does not run.

**That proof exists because the first version of the switch did not hold.**
The flag began in `lib/playMatch.ts`, where it guarded the squad check and
the eligibility filter and nothing else — `shortHanded()` and the
abandonment check ran regardless. Merging with "enforcement off" would have
changed two live behaviours: a short eleven penalised, and a second
sending-off costing 0.49 where today any number of reds costs 0.70 once.
Neither is enforcement. The switch now lives in the engine and gates all
four pieces, and `playMatch` imports it rather than keeping a copy.

---

## 4. The displays, seen

Closed, on a dedicated bench account — never a real manager's.
`sim/bench-test-account.ts` creates an auth user at an address on
`.invalid` (reserved by RFC 2606, so it can never belong to anybody),
claims a club, resolves two fixtures through the real `resolve_forfeit` and
writes one abandonment. `sim/bench-dev.mjs` runs the app against the bench.
Afterwards `teardown` removed the forfeits, the league rows, the claim, the
manager, the auth user and the credentials file. The bench was left with
nought of each.

### What looking at it found

**The F column made an existing overlap much worse, and I would not have
known.** The table's width is a fixed 480px floor, so an extra column does
not widen the table — it packs the others tighter inside the same width.
The club column is sticky and sized to its own content, so it did not
shrink with them. Measured at 375px:

| | P hidden behind the club name |
|---|---|
| today, no F column | 10px of 26 |
| **F between L and GD** | **22px of 26** — unreadable |
| F between L and GD, wider table | 8px, but **Pts pushed off the edge** |
| **F after Pts, wider table** | **8px, and Pts fully visible** |

Trading a hidden P for a hidden Pts is not a fix. So the column went to the
far right, beside Form, in the part of the row that already needs a swipe —
and P, W, D, L, GD and Pts now sit exactly where they sit today. The
finished arrangement is **better than production is today** on the only
number that moved.

**The dashboard called a double forfeit a draw.** Its form strip has its
own outcome derivation — a third copy, after the fixtures API and
`lib/leagueForm.ts`. With two double forfeits in the record the league
table read `W F W F W` and the dashboard read `W D W D W`: the same two
fixtures, a forfeit on one screen and a draw on the next, one tap apart.
Fixed, with an `F` pill that is deliberately not the drawn amber.

**The abandoned row never showed the score actually played.** It read
`3–0  W` with "Awarded to us" underneath, and the 2–1 that was really
played appeared nowhere. It now reads *"Abandoned in the 63rd minute at
2–1: they went below the minimum side. Awarded to us."* The case that makes
it matter: *"Abandoned in the 58th minute at 0–2 … Awarded to us"* — losing
and still awarded the win, said plainly.

### And the thing that nearly went wrong

The first attempt injected the bench keys into a dev server running in the
repository. The browser signed in to the bench, because `NEXT_PUBLIC_*` are
inlined at compile time and took the injected values. **The server kept
reading `.env.local`, which is production.** For a few page loads the app
in front of me had a bench session in the browser and a production
connection on the server. Nothing was written, because none of the pages I
opened writes anything — that is luck, not a safeguard. The only symptom
was a 401 that read exactly like an expired login.

Two things came out of it, and both are worth keeping:

- **`/dev/host`** — 404 on production, gated like `/dev/readiness`. It says
  in one line which database the server reached. No part of any key is
  shown; the project ref is the public half of the URL.
- **`sim/bench-dev.mjs` runs from a worktree** whose `.env.local` holds the
  bench and nothing else, so there is no production credential in that
  directory for any precedence rule to find.

### The league-wide results list — built 10 November

**Ola, 10 November: "league-wide results should identify awarded and
abandoned matches, including archived results. Reuse the existing
club-fixture terminology for forfeits and abandonment, and the stored awarded
scores."**

The gap was real: `app/api/league-results/route.ts` selected `home_score` and
`away_score` and neither `forfeit` nor `abandoned`, from either table, so an
awarded fixture read as an ordinary score while the table showed an `F` and
the manager's own row explained itself one tab away. For an archived season
that list is the only record of the fixture anybody can still look at.

**There are three data paths, not two**, and the third is the one nobody would
think of:

1. the season being played, from `matches`
2. a finished season, from `match_archive`
3. the season being played, from `match_archive` — a rollover drains the old
   season in batches over many cron ticks, so for the length of the drain a
   *current* season has some results in each table and the route reads and
   merges both. A label that worked in each table separately could still be
   lost on the way through that merge.

All three carry `forfeit`, the abandoned minute and the stored award, and
`sim/league-results-labels.ts` asserts all three — the last by planting an
archive row for the current season and watching it come back through the
merge intact. Every bench row it touches is recorded before it is changed and
read back afterwards.

**Two numbers, the way `/api/fixtures` already keeps them.** `homeScore` and
`awayScore` stay the score *played*; `awardedHome` and `awardedAway` carry
what the table was given. A pre-match forfeit has no award column of its own,
so the award falls back to the score. The row shows the award, because that is
the result; the note under it says where the award came from.

**The wording is the club row's wording with the clubs named.**
`forfeitNote()` says "we" and "us" because it sits on one manager's own
fixture; a league-wide list has no "us". `leagueForfeitNote()` reuses the same
sentences — Walkover, Double forfeit, "went below the minimum side", "the
score it stopped at stands" — and names the clubs instead. No new outcome
rule: which club was awarded what is read from the stored award, and whether
the award changed the score is `awardChangedIt()`, which already decides it.

Read off the real page at 375px, signed in against the bench:

> Club 10 **3–0** Club 1
> *Abandoned in the 63rd minute at 2–2: Club 1 went below the minimum side.
> Awarded to Club 10.*

The note needed a line of its own — the row is a flex line of four fixed
things, and a fifth child would have taken its width out of the club names,
which is the mistake the F column nearly made in the table. The first attempt
at that line gave it a basis of 100% *and* a 3.6rem left margin, which is 100%
plus the margin: at 375px it pushed the page 32px wider than the screen. Found
by measuring the rendered row, not by reading the CSS.

## 5. Recruitment: the gap is closed

> **Status: verification complete, not outstanding.** Ola ran
> `pg_get_functiondef` on production and pasted both definitions in full.
> I read both in full and diffed them statement by statement against the
> migrations — not grepped, and not sampled. The finding is below.

**`buy_player` bounds only the top**, so a manager who loses players can
always rebuild, and the retirement change is not blocked by it.

| | bound | |
|---|---|---|
| `buy_player` | `v_size >= 28` → `SQUAD_FULL` | the ceiling, and **nothing else** |
| `sell_player` | `v_size <= 18` → `SQUAD_TOO_SMALL` | the floor |

That asymmetry is the whole recovery path: buy all the way down, and you
cannot sell yourself deeper.

### Production matches the repository

Diffed statement by statement rather than grepped.

- **`buy_player`: identical to migration 032**, all 39 statements.
- **`sell_player`: 032 plus one line** — `training_focus = false` in the
  update that releases a player. Migration **033** adds exactly that, by
  rewriting the function's own source, and guards itself against running
  twice. So it is accounted for, not a hand-edit.

Worth recording, because the opposite is the usual danger here: nothing in
production had drifted from the migrations.

### Three things the regex check could never have shown

**1. A keeper safeguard I had not predicted.** `sell_player` carries a
second bound:

```
if v_player.position = 'GK' and v_keepers <= 2 then raise exception 'NEED_TWO_KEEPERS';
```

A manager cannot sell a goalkeeper while he has two or fewer, so **no club
can sell its way below two keepers.** That is a direct support for the
exactly-one-goalkeeper rule, and it means the only route to a club without
one is retirement — which is precisely the route the retirement change
opens, and precisely what the new readiness warning covers.

**2. Buying is confined to your own division.** `buy_player` matches
`market_tier = v_club.league_tier`. Recovery therefore depends on that
tier's pool having somebody in it, which no bound in the function expresses.
Read from production:

```
                free agents    goalkeepers    cheapest    cheapest keeper
   Bronze            37             7           1,500          4,000
   Silver            39             4           4,000          8,000
   Gold              34             2           3,000          3,000
   Platinum          36             5          20,000         35,500
```

**Gold has two goalkeepers on the market.** If three Gold clubs lose a
keeper to retirement in the same season, the third cannot replace him at
any price. That is a thin margin to run a forfeit rule against, and it is
the one number in this section I would watch rather than assume.

**3. Everyone can currently afford it.** Checked club by club against each
tier's cheapest signing:

> managed clubs that could not afford any replacement in their tier: **none**
> clubs that could afford an outfielder but not a goalkeeper: **none**

The poorest manager holds 16,000 coins; the median holds 121,000. Platinum
is the tier to watch — its floor price is 20,000 and its cheapest keeper
35,500 — but no Platinum club is anywhere near that line today.

### The goalkeeper supply: checked, and it does not hold

`sim/goalkeeper-supply.ts` and `sim/goalkeeper-projection.ts`, read-only
against production.

**The free-agent pool is not replenished by position.** `topUpPool()` keeps
each tier at `POOL_SIZE = 30` free agents by shuffling a balanced thirty —
`SELECTION_POOL_SHAPE`, of which exactly **3 are goalkeepers** — and taking
however many are missing. The *count* is held; the *shape* is not. Managers
buy keepers in preference to the rest, so a tier's keeper share drifts down
between refills and is replenished at roughly one keeper in ten, by chance.

That is why the pools look like this:

```
              free agents   keepers   share
   Bronze          37           7      19%
   Silver          39           4      10%
   Gold            34           2       6%    <- a balanced 30 would hold 3
   Platinum        36           5      14%
   Elite           35           5      14%
```

**Today it does not matter, because the rollover generates keepers.** One
line in `lib/ageing.ts` guarantees it:

```ts
while (squad.filter((x) => x.position === 'GK').length < 2) addYouth('GK', 'Reserve')
```

Every managed club currently holds **two or three** keepers, minimum two, in
every tier — that line is why. Removing it is exactly what the retirement
change does.

#### What happens when it goes

Eight seasons, ten thousand runs, the real keepers at their real ages,
through the game's own retirement curve. The **prompt** manager — the one
the readiness warning is designed to produce, who buys the moment he is
down to one:

```
   keeper floor   club-seasons with no keeper   clubs ever stuck   purchases refused
   none (today)              4.74%                    18.2%              32.4
   2                         1.90%                     9.0%              17.8
   3                         0.75%                     4.3%               9.6
   5                         0.04%                     0.3%               1.0
   8                         0.00%                     0.0%               0.0
```

**Nearly one Bronze club in five would be unable to field a side at some
point in eight seasons, and that is with every manager doing the right
thing.** Thirty-two attempted purchases refused per run: the arithmetic is
that nineteen Bronze clubs need about four replacement keepers a season
between them, and the market supplies about **0.4**.

The shortage also inverts what you would expect: with today's market the
*prompt* manager comes out worse than the *late* one, because nineteen
clubs each keeping a spare exhaust the pool. That is not a quirk of the
model — it is the shortage.

#### How big a floor it takes

Bronze, nineteen clubs, the prompt manager, as the floor is raised:

```
   keeper floor   club-seasons with no keeper   clubs ever stuck   refused
   none (today)              4.74%                    18.2%          32.4
   3                         0.75%                     4.3%           9.6
   5                         0.04%                     0.3%           1.0
   8                         0.00%                     0.0%           0.0
```

Five very nearly does it; eight leaves margin for a bad season and for more
managers arriving. It wants scaling with the managed clubs in the tier
rather than a constant, since Bronze carries nineteen of the twenty-six and
the others one or two.

**This is a precondition of the retirement change, not of enforcement.**
Release B's walkover does not touch it. But removing automatic keeper
generation before the market can supply keepers would hand managers a rule
they cannot comply with — and a 3–0 defeat is the first they would hear of
it.

#### The floor is built

`lib/keeperFloor.ts` — a pure function, in `lib/` rather than beside
`topUpPool()` so the market and `sim/goalkeeper-projection.ts` read **one**
rule. The projection is the only evidence the number is right; measuring a
copy would be evidence for a policy the game does not have.

```
   managed clubs in the tier   floor
   0 or 1                        3     a shelf for the first manager to arrive
   19                           10     half the clubs
   40+                          12     a ceiling, so it cannot run away
```

`topUpPool()` now fills the keeper shortfall **deliberately**, with
goalkeepers, and is allowed to push the pool past `POOL_SIZE` to do it.
That last part is the fix, not a side effect: a pool sitting at thirty with
no keeper in it computed `missing = 0`, inserted nothing, and stayed
keeperless for ever however many times anybody opened the market. The
overflow is self-limiting — the next call sees a full pool and a satisfied
floor and adds nothing.

**Stars do not count towards the floor.** A star keeper is a band above his
tier and priced to match, so a floor satisfied by three of them would be
satisfied by players the manager who needs one cannot afford — the same
failure wearing a different hat. Free veterans *do* count: they cost
nothing to sign.

#### Re-run, against the shipped rule

```
              managed clubs   floor   keepers for sale now
   Bronze               19      10                     7
   Silver                2       3                     4
   Gold                  3       3                     2
   Platinum              1       3                     5
   Elite                 1       3                     5

              clubs   club-seasons with no keeper   clubs ever stuck   refused
   Bronze       19                    0.00%               0.0%          0.0
   Silver        2                    0.00%               0.0%          0.0
   Gold          3                    0.00%               0.0%          0.0
   Platinum      1                    0.00%               0.0%          0.0
   Elite         1                    0.00%               0.0%          0.0
```

**Zero in every tier in the simulation**, for the prompt manager and the
late one alike, over eight seasons and ten thousand runs. Bronze goes from
18.2% of clubs stuck at some point, and 32 refused purchases a run, to none
of either.

> **These are simulation outcomes, not a guarantee about production.** The
> model takes the real keepers at their real ages and the game's own
> retirement curve, but everything else in it is an assumption: that a
> manager buys when he is down to one, that the pool refills at the
> moments it does, that nobody hoards keepers, and that the number of
> managed clubs stays roughly where it is. A model that comes out at zero
> is evidence that the floor is big enough for the demand it was shown —
> not that no club will ever be caught short. The only test of that is a
> season of real managers shopping.

`sim/keeper-floor.ts` checks the arithmetic separately: the number at every
league size, the full-pool-no-keepers case the old code could not recover
from, that an ordinary refill is **unchanged** when the floor is already
met, and that all 17,056 combinations of pool size, keeper count and league
size reach the floor in a single call without ever removing anything.

### What this changes

**Nothing blocks Release B**, which never depended on recruitment at all.

For the **retirement** change, one condition is removed and a harder one
takes its place. `buy_player` is clean, so there is no code-level trap. But
the market cannot currently supply the keepers that removing automatic
generation would demand, and that is now a measured figure rather than a
worry: **18% of Bronze clubs stuck at some point in eight seasons, with
every manager behaving perfectly.**

So the order of work changed, and the first two steps are done:

1. ~~Give `topUpPool()` a goalkeeper floor~~ — **built**, `lib/keeperFloor.ts`.
2. ~~Re-run the projection against it~~ — **zero in every tier in the
   simulation**, for the prompt manager and the late one alike. A
   simulation outcome, not a production guarantee.
3. Remove the keeper top-up from `lib/ageing.ts`. **Not approved, not
   done, and not proposed for now.** `lib/ageing.ts` is untouched by any
   of this: human clubs still get their automatic replacements at the
   rollover exactly as they do today, and will until the wider retirement
   policy is approved. When it is, the floor should have run in production
   for a season first — the projection models the market, and a model is
   not a week of real managers shopping.

Doing (3) before (1) would have handed managers a rule they could not
comply with. None of it touches the walkover, which is why it never moved
Release B or the enforcement date.

#### Shipped separately: `market-keeper-floor`

**One commit, six files, one of them production code.** Branched from
`main` (`979e12b`), not from this one, so it can be read, reviewed and
released without any of the enforcement or retirement work coming with it.

```
   app/api/market/route.ts        topUpPool: the keeper shortfall, filled
   lib/keeperFloor.ts             the rule, shared with the projection
   sim/keeper-floor.ts            the arithmetic, no database
   sim/market-refill.ts           the bench, through the real route handler
   sim/goalkeeper-supply.ts       read-only: the shelf and the demand
   sim/goalkeeper-projection.ts   read-only: what the floor is worth
```

Builds green on top of `main` with its own install, not on top of this
branch. It changes **no match, no retirement, no squad and no league
table** — and it does not depend on automatic replacements going. That
line in `lib/ageing.ts` is untouched and stays untouched until the wider
retirement policy is approved.

**What `sim/market-refill.ts` verifies**, calling the real route handler
with a real bearer token rather than reimplementing it:

```
   a full pool with no keeper in it         30 free agents, 0 keepers
   -> the response carries                  39 players, 3 of them keepers
   -> the shelf really holds them           33 free agents, 3 keepers
   a second visit                           33 -> 33, adds nothing
   two managers opening at once             0 -> 6 keepers, floor 3
   two buying the same keeper at once       1 bought, 1 refused NOT_AVAILABLE
```

It deletes the players it generated and leaves the bench with the row
count it found — 76 free players before, 76 after. Getting there took two
corrections: the first version left the pool at 27 rather than 30, so it
was testing an ordinary refill and not the case that matters; and it left
three generated keepers with no tier, which is litter on a database other
tests read.

**Two managers at once produce twice the floor** — six keepers where three
were wanted. Both requests read the same empty shelf before either writes.
The shelf is never left *short*, which is the guarantee that matters, and
the next visit adds nothing, so it self-corrects. Worth saying plainly
rather than hiding: it is over-supply, and the alternative is a lock on a
path that runs on every market page load.

#### Does it need the scheduler? No — and I withdraw the suggestion

I proposed moving the top-up onto the scheduler on the grounds that
`topUpPool()` runs only on a GET of `/api/market`, so a tier nobody opens
is never refilled. Having tested it, that is not a gap anybody can fall
into:

**The refill happens in the request that serves the shelf, before it is
read.** `app/api/market/route.ts` awaits the three top-ups and *then*
reads the pool, so the manager who opens the market is the one who
triggers the refill and he sees the result immediately — not on a reload,
not a minute later. `sim/market-refill.ts` proves exactly this by calling
the real route handler against a full, keeperless shelf: the keepers it
generates are in the body of that same response.

So the only way to reach the market and find it un-refilled is not to
reach the market at all — and a manager who never opens it was never going
to buy a keeper from it either. There is no state where the shelf is stale
*for the person looking at it*.

A scheduler pass would add a job, a tier loop and a reason to generate
players nobody asked for, to fix a case that does not arise. It stays out
until something demonstrates otherwise.

## 6. The plan, and the activation season

Seasons are one week, Sunday to Sunday, turning at 21:00 UTC.

**Release A shipped on 8 November 2026**, commit `979e12b`, deployment
`xk9c4gcjt`. Warnings only; no engine, retirement, selection or
match-resolution file was touched.

### The four build items — now done

1. **the scheduler path** — `/api/simulate-due` catches `CannotFieldSide`
   (a type, not a message), calls `resolve_forfeit` with three attempts,
   treats `claimed: false` as success, alerts you, and counts the fixture
   as attempted so the reply does not read as a stalled backlog. A club
   short at 09:00 and fixed at 09:04 is not a case: the fixture is resolved
   within the minute. Transient failures fall through to `failed[]` and are
   retried next tick — **a database briefly down must never cost anybody a
   3–0.**
2. **writing an abandonment back** — through `save_advance`, not beside it,
   so the engine-state guard that already stops two browsers and the
   scheduler writing the same minute also makes it impossible to record an
   abandonment twice or to record one for a caller whose minutes were
   discarded.
3. **the displays** — fixtures row, league table **F** column and footnote,
   form strip **F**, front-page tag, `/api/play` saying "this fixture will
   be awarded shortly" instead of an error about goalkeepers. The archive
   carries `forfeit`, `abandoned_minute` and the awarded score, so the
   label survives the rollover.
4. **the end-to-end test** — `sim/end-to-end-walkover.ts`, on the bench's
   own tables with 085 and 086 really applied: the scheduler's query →
   `playMatch` → `CannotFieldSide` → the route's retrying resolver →
   `resolve_forfeit` → `league_clubs` read back → the rows the pages draw
   from, put through the real display functions. Includes three retries and
   **two separate sessions racing the same fixture** (exactly one wins).
   Green, and it puts the bench back.

#### Decided, and now in the code

- **Coins on an awarded result: nought, for both clubs.** As agreed. The
  club that turned up takes its three points and no money, because the
  result was awarded rather than earned.
- **The boundary is the lead, not a tie-break.** The played score stands
  when the non-offending side leads by three or more; otherwise 3–0. So
  4–1 and 5–2 stand, and 3–1 does not. All three are cases in
  `sim/abandoned.ts` now.

  Worth recording that this was a **restatement, not a change**. The code
  compared `row(goal difference, goals scored)` against `row(3, 3)`, which
  read as a tie-break and invited the question of what happens at a
  difference of three with fewer than three scored. It cannot arise — a
  lead of three with a non-negative goals-against means at least three were
  scored — so the second clause never decided anything. The test compares
  both forms across every score from 0–0 to 7–7 before relying on that:
  192 of 192 identical.
- **The exactly-one-goalkeeper requirement stands, with a warning.** A club
  with eleven fit men but no goalkeeper in the XI, or two, still cannot
  start — and the readiness panel now says so in advance, scoped to the
  **selection** rather than the squad:

  > **There is no goalkeeper in your eleven.**
  > A match cannot be played without one. Put a fit goalkeeper in your side
  > on the Squad page.

  A manager with three keepers and none of them picked must not be told he
  has none; he must be told to pick one, and where. Two keepers gets its
  own sentence. Injured men in the eleven are counted too, because an
  injured keeper does not keep goal and an injured man does not count
  towards the minimum.

  That last case found a real gap: with a full eleven named, a full bench
  and nobody retiring, the panel returned **nothing at all** — so a manager
  who would take the field with nine saw no warning, and the injury line
  could never be reached. It has a headline of its own now.

#### Would anyone forfeit today?

`sim/squads-against-the-rule.ts`, read-only against production, paged:

```
clubs: 100   human: 26   players read: 2,611

wrong number of fit goalkeepers in the XI    0
fewer than seven fit men in the XI           0
more than eleven fit men in the XI           0
```

**Nothing would be forfeited if this were switched on today.** All 100 clubs
field between seven and eleven fit men with exactly one fit goalkeeper.

That is also a correction worth recording: the first version of that script
did not page, PostgREST capped it at 1,000 of 2,611 player rows, and it
reported **77** clubs unable to field a side — including your own, and
including clubs whose matches had played that morning. The missing pages
were not the game.

#### A hard deploy-order precondition

**085 and 086 must be applied before B's code is deployed, not after.** The
table page, the fixtures API and the front page now select `forfeit`,
`forfeited`, `awarded_home` and `awarded_away`. Against a database without
those columns PostgREST returns an error, not a null — so deploying the code
first would break the league table and the fixtures list for every manager
at once. Both files applied cleanly to a production-shaped schema on the
bench; 085 had a mangled dollar-quote (`as \$` for `as $$`) from a heredoc
that only applying it caught.

### The recommendation, now that B is complete

B is built and green, so this is no longer a sketch. **The earliest safe
boundary is the season 14 → 15 rollover, on Sunday 22 November 2026 at
22:00 WAT**, and it depends on nothing but your approval of the three
decisions above.

| Season | Dates | What happens |
|---|---|---|
| **13** | 9–15 Nov | **Release A, shipped.** Warnings only. Enforcement switch off. |
| **14** | 16–22 Nov | **Apply 085 and 086, then merge B with the switch off.** In that order — the precondition above. A whole season running the new `finish_matches` and `apply_match_fatigue` on ordinary matches, with nothing enforced, before anything can be forfeited. Close the two avoidable forfeits on the squad page. Tell the managers. |
| **15** | 23–29 Nov | **Enforcement on** at the boundary, never mid-season. `MIN_PLAYABLE_ANNOUNCED` on with it, so the readiness panel states a rule that is now true. **Retirement replacements still automatic.** |
| **16** | 30 Nov–6 Dec | The full season of notice: the rule live, visible and being obeyed, with the safety net still under it. |
| **17** | 7 Dec | **Retirement replacements removed.** |

**Why 15 and not 14.** Season 14 is not a waiting period, it is the one
thing the tests cannot give me: a week of real matches played through the
rewritten `finish_matches` and `apply_match_fatigue` with nothing at stake.
Those two functions run on **every match in the game**, and no amount of
bench work substitutes for 380 real fixtures going through them.

**Why 17 and not 16 for the retirement change.** Your instruction was a full
season's notice after the rule is live and visible. Live at the start of 15
means the season of notice is 16, and the earliest honest removal is the
boundary into 17.

**Two conditions on all of it.** If the squad page cannot be fixed in season
14, enforcement waits — a forfeit must never be the first time a manager
learns his XI was illegal.

And the **retirement change at season 17 now has a precondition of its
own**, measured in section 5: the transfer market must be able to supply
goalkeepers before the rollover stops generating them. As it stands it
cannot, and 17 is not a date to hold to until `topUpPool()` has a keeper
floor and the projection has been re-run against it. That work is
independent of everything else here, so it does not move the enforcement
date — only the removal that follows it.

### The switch

`ENFORCE_SHORT_SIDES` in `lib/engine/match-engine.ts` is the single switch.
`lib/playMatch.ts` imports it rather than keeping a copy, so it cannot be
half-thrown. Production sets nothing, so it is false there and in every
preview; the sim harnesses set `TACTIX_ENFORCE_SHORT_SIDES=1` to exercise
the enforced path. **Activation will be a committed change to that line** —
a rule that decides fixtures should be readable in a diff, not set quietly
in a dashboard.

### What stays automatic, permanently

- **initial onboarding squads** — a new manager still receives twenty-five
  players
- **AI club squad maintenance** — a youth for each retirement, then the side
  re-picked for its own shape

### What goes at activation

In `lib/ageing.ts`, confined to AI clubs: the XI backfill, the top-up to
eighteen, **and the goalkeeper generation**. Per your instruction the keeper
floor goes too, which means a human club can lose its last keeper — and the
walkover is the only thing that then catches it. That is exactly why it is
last in the order.

### Recovery while transfers are closed — the comparison

The question the recovery test left open in section 2, written down rather
than left in a chat. **This is a record of a comparison, not a change.**
Nothing here is built; emergency recruitment is unapproved and unimplemented,
and the recommendation below applies to the observation period only.

#### What is at risk, and what the production reading does not say

`sim/squads-against-the-rule.ts`, read-only against production on 11 November:
100 clubs, 2,613 players, 27 of them managed, and **no club with the wrong
number of fit goalkeepers or with fewer than seven fit men**.

**That is a count of clubs failing the rule today, and it is not a count of
clubs close to failing it.** The two are different questions and only the
first has been asked. The check reports failures and nothing else — there is
no margin in its output, so a club one injury above the floor and a club five
above it are equally invisible. It reads the **named eleven**, not the squad
that `cover_injuries()` draws a replacement from two minutes before kickoff,
which is the pool that actually decides whether a fixture can be played. And
it is one snapshot on one afternoon, not a matchday. **Zero failures today is
perfectly consistent with a dozen clubs sitting one injury above the line**,
and nothing measured so far tells those two worlds apart. Measuring the margin
is an observation-period item, not a claim this section is entitled to make.

#### What a manager has now, stated at its real strength

- **The readiness panel** names an urgent squad problem, and when the window
  is shut it adds the next opening.
- **The injury-cover notice** (shipped with #6) reports **a replacement that
  was made**. `cover_injuries()` returns the changes it made and the notice is
  written only when that list is non-empty, only for a human club, only for a
  fixture within two minutes of kickoff, and at most twenty clubs a tick. **It
  is not an injury alarm**: a man hurt on Monday generates nothing until his
  club next plays, and **an injury the squad cannot cover produces no notice
  at all**, because nothing was changed to report — which is precisely the
  case this policy is about. **Delivery is best-effort by design**: the insert
  is wrapped so a failed notice cannot stop a match kicking off, and a failure
  is logged, not retried.
- **Retirement** is flagged a season ahead, **the market goalkeeper floor**
  means a manager told to buy a keeper can find one, and **the squad floors**
  — eighteen players, two keepers — stop him selling himself into the hole.

**These are opportunities, not guarantees.** A manager who first reads the
panel on a Wednesday cannot act until Thursday evening however diligent he is,
and every one of them depends on him opening the game at all.

#### Two things that sound alike and are not

**"Cannot recruit at that moment"** is a fact about the clock. The window is
shut; it is knowable in advance, the same for everybody, and it is true on
roughly five days in seven.

**"Could not have prevented the shortage"** is a claim about one manager and
one week, and it needs evidence: what he was shown and when, whether an open
window fell between the warning and the fixture, and whether the market held
what he needed at a price he could pay. **Nothing in the game records any of
that today.** So the honest position is that when a forfeit first happens
**we will not know which of the two it was**, unless the observation period is
instrumented to tell us. This section therefore assumes neither: not that a
forfeiting manager was warned, and not that he declined a remedy that existed.

#### Option 1 — keep the normal window, apply the agreed forfeit rules

**The manager's experience.** The panel names the problem and the next
opening. If a fixture falls before that opening he forfeits 3–0, and under
this release nothing tells him afterwards that it happened — the inbox notice
for a forfeiting manager is still outside the work. The grievance is real;
whether it is answerable depends on the evidence above, which does not exist
yet.

**The smallest implementation: none.** It is this branch as it stands. The
only thing that changes at activation is `ENFORCE_SHORT_SIDES`, and
`MIN_PLAYABLE_ANNOUNCED` with it.

#### Option 2 — narrowly restricted emergency recruitment

**The manager's experience.** A club that cannot field a legal side finds the
market open to it, for the men it is missing, at full price. No forfeit it
could have avoided. The cost is a second recruitment rule to explain and a
permanent "why could he sign on a Wednesday" question from everybody else.

**The smallest implementation: one migration, roughly sixty lines** —
`emergency_signing()`, which is `buy_player` with the window check replaced by
a gate. What it would have to settle, stated so the shape is on record:

- **Eligibility** — computed server-side from the squad, never claimed by the
  caller: the club's **fit squad** is below seven, or it holds no fit
  goalkeeper. Squad, not the named eleven, so benching men qualifies nobody.
- **Availability** — the existing market pool at the club's own tier. **No
  generated players, no free agents, no automatic replacement**: if the shelf
  is empty the club is not rescued, and the goalkeeper floor in section 5 is
  what makes an empty shelf unlikely rather than impossible.
- **Cost** — full `player_price`, paid from coins. `NOT_ENOUGH_COINS` still
  bites, so a club that is both short and broke is not saved by this.
- **The squad cap** — `SQUAD_FULL` at 28 stands, and the signing is capped at
  what reaches the minimum: one keeper if none is fit, plus up to
  `7 − fit outfield`. Never a rebuild.
- **Deliberate weakening** — largely structural already. A manager cannot
  manufacture the condition while the window is shut, because **selling is
  shut by the same gate** and floored at eighteen players and two keepers. The
  residue is selling thin during an open window and waiting, which gains him
  nothing: the pool and the price are the same either way. Belt and braces
  would be one emergency signing per fixture, logged as its own `market_log`
  action, with an owner alert.

#### The decision recorded

**Normal transfer windows are the recommended approach for the observation
period.** The exposure the exception would cover has not been measured yet —
only the count of clubs failing today, which as set out above does not answer
the question — and building a second recruitment path now means carrying a
migration, a policy surface and an abuse question permanently, against a case
that has not yet been shown to occur. The observation period is what produces
that evidence, and it is cheap: it changes nothing a manager can see.

**Emergency recruitment is unapproved and unbuilt.** It stays on the table for
the end of the observation period, to be decided against what that period
actually records — in particular whether any club reached the floor, whether
the window was shut when it did, and what warning and opportunity it had.

**Enforcement activation remains a separate decision**, unapproved, with no
date. Nothing in this section advances it.

### Held at your instruction

- **the automatic bench repair.** Eleven of 26 clubs carry four to six
  substitutes; under this policy that is theirs to fix, and the panel now
  tells them.
- **the transfer window.** Unchanged, and now compared rather than merely
  noted — see “Recovery while transfers are closed” above. Worth noting for the record that it
  shuts Monday 23:00 UTC while matchday one kicks off Monday 09:00, so a
  club losing players at a Sunday rollover has only the overnight hours
  before it plays. Not changing it is a decision, not an oversight.
