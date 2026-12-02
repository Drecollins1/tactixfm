/**
 * Tactix FM — an advert board lit like a screen, checked against its brief
 *
 *     node --import ./scripts/ts-paths.mjs scripts/advert-cue-check.mjs
 *
 * No database, no network and no browser. `faceLight` is arithmetic over the
 * real module, so this asks the questions a screenshot cannot answer: does
 * the brightening ONLY EVER GO UP and then stay up -- "not a flash or
 * continuous pulse" -- and does reduced motion really get the lit state at
 * every instant of every playlist, rather than at the two or three a person
 * happens to look at.
 *
 * It also holds the line on what this change was not allowed to be. Ola had
 * the "Tap to view" label taken out and nothing put in its place, so section
 * 3 asserts that nothing is written over the picture; section 5 asserts that
 * the light cannot reach the playing surface, the artwork or another
 * advertiser's face; and section 6 that the rotation, the counting and the
 * geometry still know nothing about any of this.
 *
 * Re-run it if anything in lib/adGlow.ts moves.
 */
import { readFileSync, readdirSync } from 'node:fs'
import {
  faceLight, ARRIVE_MS, ARRIVE_FROM, FACE_LIFT, FACE_SHEEN,
  SPILL_OUT, SPILL_PASSES, SPILL_ALPHA,
} from '../lib/adGlow.ts'
import { SLOT_MS } from '../lib/adRotation.ts'
import { boardsFor, openable, VACANT } from '../lib/pitchAds.ts'
import { samplePlaylists, tolzPlaylists } from '../lib/devSampleAds.ts'

let pass = 0, fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  ok   ' + name + (detail ? '   ' + detail : '')) }
  else { fail++; console.log('  FAIL ' + name + (detail ? '   ' + detail : '')) }
}
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const head = (s) => console.log('\n' + s)

/* ------------------------------------------------------------------ *
 * 1. it brightens, and then it stays lit
 * ------------------------------------------------------------------ */
head('1. a gentle brightening, and then a steady lit state')
{
  // a face holding ONE advert: it never turns, so it brightens once, at the open
  const still = (t) => faceLight(1, t, false)
  ok('it starts part-lit, not dark', still(0) === ARRIVE_FROM && ARRIVE_FROM > 0.4,
    `ARRIVE_FROM=${ARRIVE_FROM}`)
  ok('it is fully lit when the brightening ends', still(ARRIVE_MS) === 1)

  let backwards = 0, over = 0
  let last = -1
  for (let t = 0; t <= ARRIVE_MS; t += 1) {
    const v = still(t)
    if (v < last - 1e-12) backwards++
    if (v > 1) over++
    last = v
  }
  ok('and it only ever goes up on the way there', backwards === 0, `${backwards} steps down`)
  ok('it never overshoots the lit state', over === 0, `${over} samples above 1`)

  let moved = 0
  for (let t = ARRIVE_MS; t <= 90 * 60 * 1000; t += 97) if (still(t) !== 1) moved++
  ok('a static face then stays lit for a whole match', moved === 0, `${moved} samples off 1`)

  // a face with a playlist: it brightens as each advert arrives, and not in between
  const turning = (t) => faceLight(3, t, false)
  let dimInside = 0, dimOutside = 0
  for (let t = 0; t <= 20 * SLOT_MS; t += 7) {
    if (turning(t) < 1) { if (t % SLOT_MS < ARRIVE_MS) dimInside++; else dimOutside++ }
  }
  ok('a turning face brightens only as an advert arrives', dimOutside === 0,
    `${dimOutside} samples below full outside the first ${ARRIVE_MS}ms`)
  ok('and it does brighten there', dimInside > 0, `${dimInside} samples`)

  const perTurn = Math.round((SLOT_MS - ARRIVE_MS) / SLOT_MS * 100)
  ok('so it is fully lit for most of every turn', perTurn > 90, `${perTurn}% of each turn`)
}

/* ------------------------------------------------------------------ *
 * 2. reduced motion is the same light, arrived at without an animation
 * ------------------------------------------------------------------ */
head('2. reduced motion: lit, and nothing moving')
{
  let moved = 0
  for (const count of [1, 2, 3, 6]) {
    for (let t = 0; t <= 5 * SLOT_MS; t += 3) if (faceLight(count, t, true) !== 1) moved++
  }
  ok('the face is at the same brightness at every instant', moved === 0,
    `${moved} samples differed`)
  ok('and that brightness is the full lit state, not a dimmer one',
    faceLight(1, 0, true) === 1 && faceLight(6, 7777, true) === 1)

  const links = read('app/match/[id]/BoardLinks.tsx')
  const css = links.slice(links.indexOf('const CSS = `'), links.indexOf('export default'))
  ok('and the clickable layer has nothing that animates either',
    !/animation|transition|@keyframes/.test(css))
}

/* ------------------------------------------------------------------ *
 * 3. nothing is written over the picture
 * ------------------------------------------------------------------ */
head('3. no label, no badge, nothing in their place')
{
  const links = read('app/match/[id]/BoardLinks.tsx')
  const css = links.slice(links.indexOf('const CSS = `'), links.indexOf('export default'))
  const body = links.slice(links.indexOf('export default'))

  ok('no "Tap to view" anywhere in the app',
    !/Tap to view/i.test(links + read('app/match/[id]/PitchStage.tsx') + read('lib/adGlow.ts')))

  /*
    THE WHOLE OF WHAT A BUTTON CONTAINS. One child, and it is the screen
    reader's. Anything else inside the control -- a pill, a dot, a corner
    fold, an SVG -- would be a thing painted over the picture, which is what
    was taken out, so the count is the check.
  */
  const inside = body.slice(body.indexOf('<button'), body.indexOf('</button>'))
  ok('a lit board contains exactly one element, the screen-reader label',
    (inside.match(/<span/g) || []).length === 1 && /className="ce-sr"/.test(inside))
  ok('and nothing is drawn into it',
    !/<svg|<img|::before|::after|background-image/.test(inside))
  ok('the focus ring is still there', /:focus-visible\s*\{[^}]*outline:/.test(css))
  ok('the hover ring is still there', /:hover\s*\{[^}]*outline:/.test(css))
  ok('a vacant board is still announced and still not a button',
    /role="img"/.test(body) && /\.ce-board\.vacant \{ pointer-events: none; \}/.test(css))
  ok('and the tap target is still the whole structure, not the face',
    /b\.hit\.x/.test(body) && /b\.hit\.w/.test(body))
}

/* ------------------------------------------------------------------ *
 * 4. only boards that open the panel are lit
 * ------------------------------------------------------------------ */
head('4. house messages and unsold faces are left dark')
{
  const live = boardsFor(undefined, tolzPlaylists())
  const open = live.filter((b) => openable(b.ads[0]))
  ok('the live booking has exactly one board that opens', open.length === 1,
    open.map((b) => b.slot).join(', '))
  ok('and it is the one with the advertiser on it',
    open[0]?.slot === 'city-left' && open[0].ads[0].sponsor === 'Tolz Kitchen')

  const shut = live.filter((b) => !openable(b.ads[0]))
  ok('the other five are house copy or empty', shut.length === 5)
  ok('none of them has artwork or a destination',
    shut.every((b) => b.ads.every((a) => !a.image && !a.href)))

  // the predicate itself, since the light and the button both hang off it
  ok('a house message is not openable', !openable({ id: 'h', sponsor: 'Tactix FM', body: 'X' }))
  ok('a vacant face is not openable',
    !openable(null) && !openable({ id: 'v', sponsor: 'x', body: 'y', href: VACANT }))
  ok('an advert with artwork is openable', openable({ id: 'a', sponsor: 'x', body: 'y', image: 'data:,' }))
  ok('an advert with a destination is openable',
    openable({ id: 'a', sponsor: 'x', body: 'y', href: 'https://example.com' }))

  const samples = boardsFor(undefined, samplePlaylists())
  ok('the samples fixture lights four of six', samples.filter((b) => openable(b.ads[0])).length === 4)
}

/* ------------------------------------------------------------------ *
 * 5. where the light may go, and the three places it may not
 * ------------------------------------------------------------------ */
head('5. the light is drawn where it can be seen, and only there')
{
  const stage = read('app/match/[id]/PitchStage.tsx')

  /*
    THE FACE IS ADDED TO ITSELF, which is the whole reason the artwork
    survives being lit: `lighter` cannot shift a colour towards white the way
    a wash of white does. If this ever becomes a plain fill over the picture,
    the advertiser's orange goes pale and this assertion is what says so.
  */
  const faceFn = stage.slice(stage.indexOf('function paintFace'), stage.indexOf('function drawBoard'))
  ok('the face is brightened by painting the advert over itself',
    /globalCompositeOperation = 'lighter'/.test(faceFn) && /face\(\)/.test(faceFn))
  ok('and by nothing else: no white wash over the artwork',
    !/fillStyle = `rgba\(\$\{LIGHT\}/.test(faceFn))
  ok('the brightening is bounded well short of doubling the picture',
    FACE_LIFT > 0 && FACE_LIFT < 0.35, `FACE_LIFT=${FACE_LIFT}`)
  ok('the sheen uses screen, which cannot darken or clip',
    /globalCompositeOperation = 'screen'/.test(stage) && FACE_SHEEN > 0 && FACE_SHEEN < 0.2)

  const FRAME_BODY = 7 // drawHoardingFrame's charcoal, centred on the quad edge
  ok('the spill reaches past the charcoal frame body', SPILL_OUT > FRAME_BODY,
    `${SPILL_OUT} units out, frame reaches ${FRAME_BODY / 2}`)
  const city = read('lib/pitchCity.ts')
  ok('the frame body is still seven units wide', /ctx\.lineWidth = 7/.test(city))

  const ground = stage.slice(stage.indexOf('const filled = new Set'))
  const frameAt = ground.indexOf('drawStructureFrames(ctx')
  const spillAt = ground.indexOf('drawSpill(ctx, b, boards')
  ok('the spill is painted after the frames', frameAt > 0 && spillAt > frameAt)
  ok('the near hoarding gets its spill after it is drawn over the turf',
    /drawBoard\(ctx, b, adAt, reduced\)\s*\n\s*drawSpill\(ctx, b, boards/.test(stage))

  const spill = stage.slice(stage.indexOf('function drawSpill'), stage.indexOf('function litness'))
  ok('the spill clips the playing surface out', /hole\(ctx, \[\s*\[c\.farLeft/.test(spill))
  ok('the spill clips the board it comes from out', /hole\(ctx, b\.quad\)/.test(spill))
  ok('the spill clips every other advert out',
    /for \(const o of all\) if \(o\.slot !== b\.slot\) hole\(ctx, o\.quad\)/.test(spill))
  ok('as separate clips, never one even-odd path',
    (spill.match(/hole\(ctx/g) || []).length === 3)
  ok('its reach is in stage units on every device, not device pixels',
    /getTransform\(\)\.a/.test(spill) && /SPILL_OUT \* k/.test(spill))
  ok('it is stacked in several passes, so it falls off instead of stopping',
    SPILL_PASSES >= 3 && SPILL_ALPHA > 0)
  ok('and nothing is lit that does not open the panel',
    /if \(!openable\(s\.ad\)\) return 0/.test(stage))
}

/* ------------------------------------------------------------------ *
 * 6. nothing that was not asked for
 * ------------------------------------------------------------------ */
head('6. rotation, counting and the engine are untouched')
{
  ok('SLOT_MS is unchanged', SLOT_MS === 15000, String(SLOT_MS))
  const rot = read('lib/adRotation.ts')
  ok('the rotation module knows nothing about the light',
    !/glow|faceLight|spill|Tap to view/i.test(rot))
  const ads = read('lib/pitchAds.ts')
  ok('the advert geometry knows nothing about it either',
    !/glow|faceLight|spill|Tap to view/i.test(ads))
  /*
    WHICH FILES THIS CHANGE IS ALLOWED TO BE IN. Everything under app/ and
    lib/, searched for the names this work introduced; anything that turns up
    outside the list has had the presentation change leak into it.
    app/dev/ is excluded -- the fixture is allowed to know, and ships nowhere.
  */
  const names = /faceLight|drawSpill|liftFace|litness|ce-cue|Tap to view|adGlow/
  const touched = []
  const walk = (dir) => {
    for (const e of readdirSync(new URL('../' + dir, import.meta.url), { withFileTypes: true })) {
      const p = dir + '/' + e.name
      if (e.isDirectory()) { if (p !== 'app/dev') walk(p); continue }
      if (!/\.tsx?$/.test(e.name)) continue
      if (names.test(read(p))) touched.push(p)
    }
  }
  walk('app'); walk('lib')
  /*
    BoardLinks is NOT in this list, and that is the point of the list. The
    clickable layer gained a pill, then lost it, and never knew about either
    light: the button, its label and its focus ring are what they were before
    any of this, and the only thing the two still share is `openable` and the
    advert clock.
  */
  const allowed = [
    'app/match/[id]/PitchStage.tsx',  // the light
    'lib/adGlow.ts',                  // how bright, how warm, how far
  ]
  ok('only the files that draw it mention it',
    touched.slice().sort().join(' ') === allowed.join(' '), touched.join(', '))
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
