# Release 116 — selling the advertising boards

Branch `pitch-presentation`. **The application has not been merged or
deployed.**

> ## Status, 1 December 2026 — the database half is already on PRODUCTION
>
> `116_an_advert_can_carry_artwork_a_link_and_a_board.sql` was run on
> **production (`wsqkmdopnqsipteswngx`)**, intended for the bench. It has not
> been rolled back. The bench did not have it at the time of writing.
>
> **It is inert.** The columns are nullable with no backfill, so every existing
> row is NULL in all four; the code deployed on `main` does not know they exist
> and reads `href`, which is NULL everywhere. No board became a link, no
> artwork appeared, no row changed.
>
> **The ACL survived the drop** — the one real danger. Verified on production:
> `anon` false, `authenticated` false, `service_role` true.
>
> The bench has since had 116 applied too, and the whole journey has been
> walked on it — see the checks below. So the release order is partly done,
> out of order. What remains:
>
> 1. merge and deploy the application
> 2. production needs **no further SQL** — it already has it; re-run
>    `116_VERIFY_APPLIED.sql` there once before relying on it
> 3. add the first real advertiser on `/admin/adverts`
>
> Telling the two projects apart in the SQL editor, since nothing on screen
> says which you are in: `select end_date from public.seasons where is_active`.
> The bench answers `2026-11-15 10:00:00+00`; production answered
> `2026-12-06 23:59:00+00`.

---

## What it is for

The boards round the pitch have been real inventory since migration 047 — a
table, a weight, a run of dates, an impression count — but an advert could only
ever be **words on a colour**. There was nowhere to put an advertiser's
artwork, nowhere to put the address it should send somebody, and no way to say
which board had been sold to whom. Putting anybody on a board meant typing an
INSERT into the SQL editor.

This release adds those three things and a screen to manage them from.

It does **not** add billing, invoicing, advertiser accounts or self-service.
Selling a board is a conversation Ola has; this is where he writes down what
was agreed.

---

## The database change

One migration, three files, in `supabase/migrations/`:

| file | what it does |
| --- | --- |
| `116_an_advert_can_carry_artwork_a_link_and_a_board.sql` | **writes** — the change itself |
| `116_VERIFY_APPLIED.sql` | **reads only** — six checks, run it straight after |
| `116_ROLLBACK.sql` | **writes** — in two steps, see below |

**Ola runs all three, in the Supabase SQL editor.** The bench
(`zmbyehqbmvbooxrhxhkw`) first; production (`wsqkmdopnqsipteswngx`) only after
the bench journey has been seen working, and only in a deploy window.

### What it changes

Four nullable columns on `public.adverts` — `image_url`, `href`, `cta`, `slot`
— four check constraints, one index, and `take_adverts` dropped and recreated
so it can return them. A public-read storage bucket called `adverts`. **No
existing row is changed and nothing is deleted.**

### The one thing to be careful about

`create or replace function` cannot change a return type, so `take_adverts`
has to be **dropped** — and the drop takes its permissions with it. 047 revoked
execute from `public`, `anon` and `authenticated` and granted it to
`service_role` alone. Those two lines are repeated at the bottom of 116. Remove
them, or lose them in an edit, and the function comes back callable by every
signed-in browser on the internet, which would let anyone run up a sponsor's
impression count from a console. **Check 4 of `116_VERIFY_APPLIED.sql` is
exactly this**, and it is the one to read first.

The whole thing is one transaction, so the gap where the function does not
exist is milliseconds. `/api/adverts` already answers with an empty list rather
than an error, so a match opened in that instant shows house boards and nothing
is logged.

---

## The application change

| file | what changed |
| --- | --- |
| `lib/pitchAds.ts` | `Advert.slot`; `boardsFor` honours it; `linkOf` now refuses `http://` as well |
| `app/api/adverts/route.ts` | maps `image_url` → `image`, passes `href`, `cta`, `slot` through |
| `app/match/[id]/page.tsx` | asks for 12 adverts instead of 6 |
| `app/api/admin/adverts/route.ts` | **new** — list, create, change, remove |
| `app/api/admin/adverts/artwork/route.ts` | **new** — upload artwork to the bucket |
| `app/admin/adverts/page.tsx` | **new** — the screen Ola uses |
| `lib/ownerOnly.ts` | **new** — the owner gate, lifted out of `/api/admin` so three routes share one |
| `app/admin/page.tsx` | a link to the new screen |

### How a board gets filled

An advert with a **`slot`** goes on that face and **nothing else goes there**.
A board with one advert sold on it shows that advert; a board with three shows
three taking turns. That exclusivity is the point of selling a board — an
advertiser who has paid for the near touchline should not find a house advert
sharing it.

An advert with **no slot** is dealt round the boards nobody has claimed, best
first: far board, left hoarding, right hoarding, near board, then round again.
If every ordinary board has been sold, unassigned adverts go round all four
anyway — sharing a sold board is a small broken promise, serving a house advert
to nowhere at all is a bigger one.

The **tower** and the **raised screen** are never dealt to by accident. Their
faces are portrait and about thirty-six stage units across; four words at that
size autofit to roughly seven pixels on a phone. They are reached only by
assigning an advert to them deliberately, and the admin screen says so.

### Rotation

Unchanged, and unchanged on purpose. Fifteen seconds an advert, driven by
`lib/adRotation.ts` from **milliseconds the page has actually been visible** —
its only two inputs are the wall clock and the page's visibility, neither of
which the 1×/2×/4× replay control touches. Measured on the real match page:
1× gave 4 moments in 29s with the boards turning 15.0s apart; 4× gave 14
moments in 25s — 4.06× the playback rate — with the boards still turning 15.0s
apart.

---

## Impressions, and what rotation does to them

**The unit has not changed and nothing here redefines it.**

`take_adverts` adds 1 to `impressions` for each advert it hands out, once, when
the boards are served — which happens once per match opened, not on the
two-second poll (that was deliberate in 047; serving them in the match payload
would have counted a sponsor forty-five impressions for one person watching one
half). So:

- An advert that takes its fifteen-second turn **four times** in one viewing is
  **one impression**.
- An advert served to somebody who closes the tab after five seconds is also
  **one impression**.
- It counts adverts **served**, never adverts **looked at**. Nobody can promise
  the second, and that is what the number should be called when it is shown to
  anyone paying for it.

**What did change is how many adverts are served per viewing: up to 12 instead
of up to 6.** There are six faces now and each holds a playlist, so six adverts
cannot fill six boards and still leave anything to take turns with. Twelve is
`take_adverts`'s own hard ceiling, set in 047.

Two consequences worth saying out loud before anyone reads a figure:

1. A given advert will be **credited more often than it used to be**, because
   more adverts are drawn each time. Impression counts from before and after
   this release are not comparable like for like.
2. While there are **twelve or fewer live adverts**, every one of them is
   served every time, so `weight` stops deciding *whether* an advert appears
   and only decides the **order** they come back in — which is still the order
   they are dealt onto boards, so it still decides who gets the far board.
   Weight goes back to deciding whether an advert is served at all as soon as
   there are more than twelve live.

No column was added for counting turns, and none is proposed. Counting airtime
would mean a number reported by a browser, which is a number a browser can lie
about, and it needs a write path from the client that does not exist.

---

## Adding an advert, without touching any code

`/admin/adverts`, signed in as the owner. The screen asks for:

- **Advertiser** — the heading in the panel when somebody taps the board
- **Words** — painted when there is no artwork, shown under it when there is
- **Background / text colour / weight**
- **Board** — Anywhere, or one of the six, each with its real size and what it
  is like to advertise on
- **Artwork** — upload a PNG, JPEG or WebP up to 512KB, or paste an `https://`
  address. Artwork proportions per face are listed next to the choice
- **Where it sends people** — `https://` only; empty means the board is painted
  but is not tappable and goes nowhere
- **Button** — Visit or Shop
- **Starts / ends** — Lagos time; empty means "from now" and "until switched off"
- **On the boards** — the on/off switch

It will not let you edit `impressions`, and deleting an advert warns that the
count goes with it. To stop a campaign and keep its history, switch it off or
give it an end date.

### Where the artwork lives

The game had **no image storage of any kind** before this — no bucket, no
uploads, nothing in `next.config`. Rather than add a second vendor for one
feature, artwork goes in a Supabase Storage bucket in the same project: same
keys, same dashboard, nothing new to pay for.

Public read, because a board on a public match page has to be fetchable by
whoever is looking at it. **No write policy at all** — the only way in is
`/api/admin/adverts/artwork`, which is owner-gated and uses the service key.
Same shape as every other table here: the server is the only writer. Size and
type limits are set twice, on the bucket where they cannot be bypassed and in
the route where they can produce a readable error. The stored filename is a
random UUID; nothing an advertiser sends is used to build a path.

---

## Checks

### Done, on the bench, today

| | |
| --- | --- |
| `npx tsc --noEmit` | clean |
| `npm run build` | exits 0 |
| dealing — assignment, exclusivity, typo'd board names, text-only adverts, empty everything | 25/25 |
| rotation cadence, static playlist, reduced motion, determinism | 23/23 |
| structure geometry and the far board's corners | all pass |
| owner gate on `/api/admin`, `/api/admin/adverts`, `/api/admin/adverts/artwork` | 404 with no header and with a junk token, body `{"ok":false}` |
| artwork upload → bucket → public read | real 240×255 PNG, byte-for-byte on read back, served as `image/png` with no key |
| upload refusals | text file named `.png`, 600KB file, empty file, no file — all refused with a readable reason |
| the stored path | a random UUID; the uploaded filename is not in it |

### The journey, walked on the bench after 116 was applied there

All of it against real rows in `public.adverts` and real artwork in the
bucket — no samples, no fixtures in code. Three advertisers were created
through `/api/admin/adverts`, driven on the real match page, and deleted
again; the bench has none of them left.

| | |
| --- | --- |
| **Configure** — artwork uploaded, destination, Shop/Visit, weight, board | saves, and comes back out of `/api/adverts` with `slot`, `image`, `href`, `cta` |
| **Assigned board** | the three sold to `city-left` were the only things on it; the house adverts went to `far` and `city-right`; nothing reached the tower or the screen |
| **Rotation at 1×** | 6 moments in 37s, two board turns, **15.0s apart** |
| **Rotation at 4×** | 11 moments in 18s — 3.8× the playback rate — two board turns, still **15.0s apart** |
| **Tap** | panel reads *Bench Advertiser A*, "A pitch-side hoarding · 1 of 3 taking turns", artwork served from the bucket |
| **Destination** | `Shop example.com` → `https://example.com/a` — that advertiser's own address, not a neighbour's. One anchor in the panel, `target="_blank"`, `rel="noopener noreferrer sponsored"` |
| **Held while the board turned** | 20s later the board behind had moved to Advertiser B; the panel still held A and A's address. Playback advanced 8 moments underneath it |
| **Close** | panel gone, replay carried on from moment 10 to 11, still 1×, six boards still there |
| **Expiry** | an advert whose `ends_at` has passed is **not served at all** |
| **Switched off** | `active = false` is **not served at all** |
| **No artwork** | a text-only advert paints its words on its colour and is **not tappable** — rendered as a `<span>`, no tab stop |
| **Empty playlist** | the tower and the raised screen show their unsold face, announced as "an empty advertising face", with no tap target |

Exactly **one** tappable board on that screen, and it was the right one.

The admin API's refusals were checked the same way, each with the message it
gives: `http://` and `javascript:` destinations, a board name that does not
exist, a button word of its own, a weight of 0, a missing sponsor, and a
campaign that ends before it starts. An attempt to set `impressions` through
the admin API is rejected and the stored figure does not move.

---

## Merge and deploy — the handoff

**PR [#39](https://github.com/OlayinkaAkingbade/club-empire/pull/39), head
`6582e92`, base `main`.** Local and `origin/pitch-presentation` are the same
commit. CI: **2 passing, 0 failing, 0 pending**, mergeable **CLEAN**. Still a
draft; auto-merge off, auto-fix off.

### No SQL on the day

**116 is already applied to both databases.** Nothing in this release runs SQL
at deploy time. Do not re-apply it: the columns exist, and a second run would
drop and recreate `take_adverts` for no reason.

### The window still applies, for a different reason

110 and 113 needed a window because they took **locks** on `matches`. This one
takes no locks at all — the remaining action is a push to `main`, which the
Vercel project is wired to, so it ships to real managers and **restarts the
functions that serve live matches and run the scheduler**. That is the reason
here, and it is a weaker one than a lock: a deployment swap is brief and the
match page retries its poll. It is still not worth doing while a kickoff is
being claimed.

Same three conditions, same gate, read-only, run it on **production**:

```sql
with w as (
  select
    (select count(*) from matches
      where status in ('live','in_progress'))::int as live_now,
    (select count(*) from matches
      where status = 'scheduled' and match_date < now())::int as overdue,
    (select min(match_date) from matches
      where status = 'scheduled' and match_date > now()) as next_off
),
wv as (
  select w.*,
    case when w.next_off is null then null
         else floor(extract(epoch from (w.next_off - now())) / 60)::int
    end as mins
    from w
)
select '>>> WINDOW VERDICT' as row_kind,
       case when live_now = 0 and overdue = 0 and coalesce(mins, 999) >= 25
            then 'OPEN' else 'HOLD' end as item,
       'live ' || live_now || ', overdue ' || overdue
         || ', next kickoff in ' || coalesce(mins::text, 'none') || ' min' as detail
  from wv;
```

Must read **OPEN**. Re-read it if time has passed before you merge.

### The steps

1. Window verdict on production reads **OPEN**.
2. Take PR #39 out of draft and merge it to `main`.
3. Vercel deploys from the push. Wait for it to finish.
4. Open a match on `www.tactixfm.com` on a phone. **It should look visibly
   different**, because this ships the approved pitch release. Expected:

   | | |
   | --- | --- |
   | the ground | deep green and charcoal with one gold kerb line round the surface — not the old flat surround |
   | either side | an advertising tower on the left, a raised screen on the right, each with a visible side, supports and a shadow |
   | the two structures' faces | **unsold** — dark panel, gold frame, no words. Nothing is booked on them |
   | the far board | running corner flag to corner flag, ending exactly at them |
   | the four boards | **house messages** — "TACTIX FM · MANAGE YOUR CLUB", "ADVERTISE HERE" and the rest, taking turns at fifteen seconds |
   | goals | nets |
   | weather | sunny or rain, the same every time for a given fixture |
   | tapping a board | **nothing happens**, and that is correct: no advert has artwork or a destination yet |

   House messages and unsold faces are the **expected** state of an unsold
   ground, not a sign the release did not land. The thing that would be wrong
   is the old appearance. Opening a match counts impressions, which is normal
   traffic.
5. Go to `/admin/adverts` and add the first real advertiser. If `/admin`
   already shows you the numbers, this screen will work the same way; if it
   404s, `ALERT_MANAGER_ID` is not set on production and that is the fix.

### Rollback

1. **Revert the merge and redeploy.** This is the whole rollback for anything
   the boards do wrong. The old code ignores the four columns entirely, so the
   data can stay.
2. Only if the database itself misbehaves: **step 1 of `116_ROLLBACK.sql`** —
   the function alone, back to its 047 body with 047's grants.
3. Only if the columns must go: step 2, which is commented out so it cannot be
   run by accident. **Export first**; the SELECT is in the file. The bucket is
   never dropped.

### What merging actually ships

Nine commits, not just the advertising work. The visual release you approved
goes with it: the Tactix palette and precinct, the advertising structures,
goal nets, fixture-by-fixture weather, the rotation, the advert panel and the
far board's alignment. Plus `/dev/pitch`, which stays reachable and unlisted
as it already is.

**No test advertisers and no bench settings are in it.** Checked rather than
assumed: no bench account id, no `ALERT_MANAGER_ID` value and no test advert
anywhere in the tracked tree; `.env.local` is untracked; the four bench test
adverts were deleted and the bench has none left. The only "Bench Advertiser"
string in the repository is the sentence above describing the test.

---

## Release order

Either half can go first — this is deliberate, and it is why there is no
coordinated window.

- **Old application against the new schema**: it receives three columns it does
  not read and ignores them.
- **New application against the old schema**: `image_url`, `href`, `cta` and
  `slot` come back undefined, every advert is treated as text-only and
  unassigned, and the boards behave exactly as they do today.

The recommended order is still **database first**, so that the moment the
application arrives the admin screen works:

1. Run `116_an_advert_can_carry_artwork_a_link_and_a_board.sql` on the bench.
2. Run `116_VERIFY_APPLIED.sql`. Every row should say `ok`. Read check 4 first.
3. Walk the eight checks above on the bench.
4. Merge and deploy the application.
5. Run 116 on production, in a deploy window, then `116_VERIFY_APPLIED.sql`
   again.
6. Add the first real advertiser on `/admin/adverts`.

## Rollback order

The reverse, and **step 1 is usually the whole of it**:

1. **Revert the application deploy.** On its own this fixes anything the
   boards are doing wrong. The old code ignores the new columns, so the data
   can stay where it is.
2. **If the database itself is misbehaving**, run **step 1 of
   `116_ROLLBACK.sql`** — the function only. It puts `take_adverts` back to its
   047 body and signature, with 047's grants repeated.
3. **Only if the columns themselves must go**, run step 2, which is commented
   out in the file so it cannot be run by accident. **Export first** — the
   SELECT to run is in the file. Dropping the columns throws away every artwork
   address, destination and board assignment; sponsors, words, colours, weights,
   dates and impressions are untouched.

**The bucket is never dropped.** Deleting it would delete the artwork itself,
which is the one thing here that cannot be typed back in. An unused bucket
costs nothing.

---

## Not in this release

No billing, no invoicing, no advertiser login, no self-service booking, no
basket. No change to how impressions are defined or counted. No click tracking
— the Visit button is a plain anchor with `rel="noopener noreferrer sponsored"`
and nothing watches it. No change to row level security. The match engine, wage
activation and Release B are untouched.

**The sample advertisers are not in this.** They live in `lib/devSampleAds.ts`,
reachable only from `/dev/pitch` and a `?sampleads=1` branch guarded by
`process.env.NODE_ENV`, which the bundler folds to a constant and drops. Checked
against the production build, not assumed: the only chunk that mentions a sample
advertiser belongs to `/dev/pitch`, and the match route's bundle references
neither the samples nor the branch.
