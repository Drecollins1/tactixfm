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
> So the release order below is partly done, out of order. What remains:
>
> 1. run 116 on the **bench** and walk the eight journey checks there
> 2. merge and deploy the application
> 3. production needs **no further SQL** — it already has it; re-run
>    `116_VERIFY_APPLIED.sql` there once before relying on it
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

### Waiting on 116 being applied to the bench

These need the columns and cannot be faked:

1. Configure an advert on `/admin/adverts` with artwork, a destination, a
   Shop button, dates and a board → it saves.
2. Open a match → it is on the board it was assigned to, and nothing else is.
3. Three on one board → they take turns at fifteen seconds, on real time, at
   1× and at 4×.
4. Tap it → the panel shows that advertiser, that artwork, and Shop → the right
   address, in a new tab, with the match still running.
5. **Expiry** — an end date in the past → not served at all.
6. **Switched off** — `active` false → not served at all.
7. **No artwork** — a text-only advert on a board → words on its colour, and
   not tappable.
8. **Empty playlist** — a board with nothing on it → "ADVERTISE HERE" on the
   four boards, the unsold face on the two structures, no tap target either way.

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
