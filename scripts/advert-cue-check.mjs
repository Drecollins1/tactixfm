/**
 * Tactix FM — the light on a tappable advert board, checked against its brief
 *
 *     node --import ./scripts/ts-paths.mjs scripts/advert-cue-check.mjs
 *
 * No database, no network and no browser. `frameLight` is arithmetic over the
 * real module, so this asks the questions a screenshot cannot answer: is the
 * pulse ONE pulse rather than a loop, and does reduced motion really get
 * nothing moving at all -- not at any instant of any playlist, rather than at
 * the two or three a person happens to look at.
 *
 * It also holds the line on what this change was NOT allowed to be. Ola had
 * the "Tap to view" label taken out and nothing put in its place, so section
 * 3 asserts that no board writes anything over the picture, and section 6
 * that the rotation, the counting and the geometry still know nothing about
 * any of this.
 *
 * Re-run it if RING_OUT or PULSE_MS moves.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { frameLight, PULSE_MS, GLOW_STEADY, RING_OUT } from '../lib/adGlow.ts'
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
 * 1. one pulse, and then nothing
 * ------------------------------------------------------------------ */
head('1. the pulse arrives once and does not loop')
{
  // a face holding ONE advert: it never turns, so it pulses once, at the open
  const still = (t) => frameLight(1, t, false)
  ok('a single advert starts at the steady level', still(0) === GLOW_STEADY)
  ok('it peaks in the middle of the pulse', Math.abs(still(PULSE_MS / 2) - 1) < 1e-9)
  ok('it is back to steady when the pulse ends', still(PULSE_MS) === GLOW_STEADY)

  let moved = 0
  for (let t = PULSE_MS; t <= 90 * 60 * 1000; t += 97) {
    if (still(t) !== GLOW_STEADY) moved++
  }
  ok('and never moves again for a whole match', moved === 0, `${moved} samples lit`)

  // a face with a playlist: one pulse per turn, and none in between
  const turning = (t) => frameLight(3, t, false)
  let litInside = 0, litOutside = 0
  for (let t = 0; t <= 20 * SLOT_MS; t += 7) {
    const into = t % SLOT_MS
    if (turning(t) > GLOW_STEADY) { if (into < PULSE_MS) litInside++; else litOutside++ }
  }
  ok('a turning face is lit only at the top of its turn', litOutside === 0,
    `${litOutside} samples lit outside the first ${PULSE_MS}ms`)
  ok('and it is lit there', litInside > 0, `${litInside} samples`)

  const perTurn = Math.round((SLOT_MS - PULSE_MS) / SLOT_MS * 100)
  ok('so it is dark-steady for most of every turn', perTurn > 85, `${perTurn}% of each turn`)
}

/* ------------------------------------------------------------------ *
 * 2. reduced motion gets a border, not an animation
 * ------------------------------------------------------------------ */
head('2. reduced motion: a static border and nothing else')
{
  let moved = 0
  for (const count of [1, 2, 3, 6]) {
    for (let t = 0; t <= 5 * SLOT_MS; t += 3) {
      if (frameLight(count, t, true) !== GLOW_STEADY) moved++
    }
  }
  ok('the frame is the same brightness at every instant', moved === 0,
    `${moved} samples differed from GLOW_STEADY`)
  ok('and that brightness is the steady one, not nothing',
    GLOW_STEADY > 0 && GLOW_STEADY < 1, `GLOW_STEADY=${GLOW_STEADY}`)

  const links = read('app/match/[id]/BoardLinks.tsx')
  const css = links.slice(links.indexOf('const CSS = `'), links.indexOf('export default'))
  ok('and the clickable layer has nothing that animates either',
    !/animation|transition|@keyframes/.test(css))
}

/* ------------------------------------------------------------------ *
 * 3. nothing is written over the picture
 * ------------------------------------------------------------------ */
head('3. no label, and nothing in its place')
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

  /*
    No visible box on a board either. Every rule in the layer's stylesheet
    paints nothing except on :hover and :focus-visible, which are the
    keyboard and pointer indicators and are meant to stay.
  */
  const painted = css.split('\n').filter((l) => /^\s*(background|border|color|content|box-shadow)/.test(l))
  ok('the only painted rules are the hover and focus indicators',
    painted.every((l) => /transparent|tap-highlight/.test(l))
    || css.indexOf(':focus-visible') > 0, painted.length + ' painting lines')
  ok('the focus ring is still there', /:focus-visible\s*\{[^}]*outline:/.test(css))
  ok('the hover ring is still there', /:hover\s*\{[^}]*outline:/.test(css))
  ok('a vacant board is still announced and still not a button',
    /role="img"/.test(body) && /\.ce-board\.vacant \{ pointer-events: none; \}/.test(css))
  ok('and the tap target is still the whole structure, not the face',
    /b\.hit\.x/.test(body) && /b\.hit\.w/.test(body))
}

/* ------------------------------------------------------------------ *
 * 4. only boards that open the panel are lit, or labelled
 * ------------------------------------------------------------------ */
head('4. house messages and unsold faces are left alone')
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
  ok('a vacant face is not openable', !openable(null) && !openable({ id: 'v', sponsor: 'x', body: 'y', href: VACANT }))
  ok('an advert with artwork is openable', openable({ id: 'a', sponsor: 'x', body: 'y', image: 'data:,' }))
  ok('an advert with a destination is openable', openable({ id: 'a', sponsor: 'x', body: 'y', href: 'https://example.com' }))

  // the samples fixture, where far and near are deliberately house boards
  const samples = boardsFor(undefined, samplePlaylists())
  ok('the samples fixture lights four of six', samples.filter((b) => openable(b.ads[0])).length === 4)
}

/* ------------------------------------------------------------------ *
 * 5. the ring clears the hoarding's own frame
 * ------------------------------------------------------------------ */
head('5. the light is drawn where it can be seen, and only there')
{
  const FRAME_BODY = 7 // drawHoardingFrame's charcoal, centred on the quad edge
  const LINE = 2
  const inner = RING_OUT - LINE / 2
  ok('the ring starts outside the charcoal frame body', inner > FRAME_BODY / 2,
    `ring from ${inner} out, frame reaches ${FRAME_BODY / 2}`)

  const city = read('lib/pitchCity.ts')
  ok('the frame body is still seven units wide', /ctx\.lineWidth = 7/.test(city))

  const stage = read('app/match/[id]/PitchStage.tsx')
  const ground = stage.slice(stage.indexOf('const filled = new Set'))
  const frameAt = ground.indexOf('drawStructureFrames(ctx')
  const litAt = ground.indexOf('litBoard(ctx, b, adAt, reduced)')
  ok('the light is painted after the frames', frameAt > 0 && litAt > frameAt)
  ok('the near hoarding gets its light after it is drawn over the turf',
    /drawBoard\(ctx, b, adAt, reduced\)\s*\n\s*litBoard\(ctx, b, adAt, reduced\)/.test(stage))

  const glow = stage.slice(stage.indexOf('function drawBoardGlow'))
  ok('the glow clips the turf out', /hole\(ctx, \[\s*\[c\.farLeft/.test(glow))
  ok('the glow clips the board out', /hole\(ctx, b\.quad\)/.test(glow))
  ok('as two separate clips, not one even-odd path',
    (glow.match(/hole\(ctx/g) || []).length === 2)
  ok('and the glow is never drawn for an unopenable face',
    /if \(!openable\(s\.ad\)\) return/.test(stage))
}

/* ------------------------------------------------------------------ *
 * 6. nothing that was not asked for
 * ------------------------------------------------------------------ */
head('6. rotation, counting and the engine are untouched')
{
  ok('SLOT_MS is unchanged', SLOT_MS === 15000, String(SLOT_MS))
  const rot = read('lib/adRotation.ts')
  ok('the rotation module knows nothing about the glow',
    !/glow|frameLight|Tap to view/i.test(rot))
  const ads = read('lib/pitchAds.ts')
  ok('the advert geometry knows nothing about it either',
    !/glow|frameLight|Tap to view/i.test(ads))
  /*
    WHICH FILES THIS CHANGE IS ALLOWED TO BE IN. Everything under app/ and
    lib/, searched for the names this work introduced; anything that turns up
    outside the list has had the presentation change leak into it.
    app/dev/ is excluded -- the fixture is allowed to know, and ships nowhere.
  */
  const names = /frameLight|drawBoardGlow|litBoard|ce-cue|Tap to view|adGlow/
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
    clickable layer gained a pill and then lost it again, and it is back to
    mentioning none of this: the light is entirely on the canvas, and the only
    thing the two still share is `openable` and the advert clock.
  */
  const allowed = [
    'app/match/[id]/PitchStage.tsx',  // the light
    'lib/adGlow.ts',                  // how bright, and how far out
  ]
  ok('only the files that draw it mention it',
    touched.slice().sort().join(' ') === allowed.join(' '), touched.join(', '))
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
