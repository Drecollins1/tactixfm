/**
 * Tactix FM — the formation you pick against the formation you get
 *
 *   npx --yes tsx sim/formation-truth.ts
 *
 * READ-ONLY. Two selects and pure functions. Nothing written, no match
 * touched, no change made to any club.
 *
 * Ola, from his own recording: "I selected 4-5-1 during a match, but Squad &
 * Tactics still showed 4-3-3."
 *
 * There are two separate things behind that sentence and only one of them is
 * a bug.
 *
 *   THE SQUAD PAGE IS RIGHT. A formation picked during a match is written to
 *   `matches.home_formation`, deliberately, so a reaction in the 70th minute
 *   does not become the club's permanent shape (chat 41, Ola's own decision).
 *   Squad & Tactics shows the club's standing choice, which genuinely is
 *   still 4-3-3. Nothing is out of sync; nothing says which is which.
 *
 *   THE LIVE MATCH SCREEN MAY NOT BE. The engine does not play the label. It
 *   plays `shapeFor(xi, chosen)`, which returns the chosen formation ONLY if
 *   the men on the pitch already count to it, and otherwise substitutes the
 *   nearest shape to the eleven actually out there. The screen, meanwhile,
 *   reads `m.home_formation` and prints it. So the two can disagree, and
 *   when they disagree the screen is the one that is wrong.
 *
 * This runs every formation a manager can pick against a real Starting XI
 * and prints both answers side by side.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { shapeFor, LINE_OF } from '../lib/lineup'

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }

/** The seven a manager can choose on the Live Match screen. */
const CHOOSABLE = ['4-4-2', '4-3-3', '3-5-2', '5-3-2', '4-2-3-1', '4-5-1', '5-4-1']

const lines = (xi: { position: string; plays?: string | null }[]) => {
  let def = 0, mid = 0, fwd = 0, gk = 0
  for (const p of xi) {
    const l = LINE_OF[String(p.plays ?? p.position)] ?? 'MID'
    if (l === 'DEF') def++
    else if (l === 'MID') mid++
    else if (l === 'FWD') fwd++
    else gk++
  }
  return { gk, def, mid, fwd }
}

;(async () => {
  say(`FORMATION: PICKED vs PLAYED   ${new Date().toISOString()}   (read-only)`)

  const { data: club } = await db.from('clubs')
    .select('id, name, selected_formation, selected_tactic')
    .ilike('name', '%Newbreed%').maybeSingle()
  if (!club) throw new Error('No club matching Newbreed.')

  const { data: xi } = await db.from('players')
    .select('name, position, plays').eq('club_id', club.id).eq('squad_role', 'Starting XI')
  const men = (xi ?? []) as { name: string; position: string; plays?: string | null }[]

  rule(`1. ${club.name}, as the eleven actually stands`)
  say(`   squad page says        ${club.selected_formation}`)
  const l = lines(men)
  say(`   men on the pitch       ${l.gk} GK, ${l.def} DEF, ${l.mid} MID, ${l.fwd} FWD`)
  say(`   which reads as         ${l.def}-${l.mid}-${l.fwd}`)
  for (const p of men) {
    const slot = p.plays ?? p.position
    say(`      ${String(p.name).padEnd(18)}${String(p.position).padEnd(5)}`
      + `${p.plays ? `plays ${p.plays}` : ''}`.padEnd(12)
      + `${LINE_OF[String(slot)] ?? 'MID'}`)
  }

  rule('2. PICK EACH FORMATION MID-MATCH. WHAT DOES EACH SIDE BELIEVE?')
  say('   "screen" is what the Live Match header prints, straight from')
  say('   matches.home_formation. "engine" is shapeFor(), which is what the')
  say('   match is actually played with.')
  say()
  say(`   ${'picked'.padEnd(10)}${'screen says'.padEnd(14)}${'engine plays'.padEnd(14)}`)
  let lies = 0
  for (const pick of CHOOSABLE) {
    const screen = pick
    const engine = shapeFor(men, pick)
    const agree = screen === engine
    if (!agree) lies++
    say(`   ${pick.padEnd(10)}${screen.padEnd(14)}${engine.padEnd(14)}`
      + `${agree ? 'agree' : '<-- THE SCREEN IS WRONG'}`)
  }
  say()
  say(`   ${lies} of ${CHOOSABLE.length} choices put a formation on screen that is not being played.`)

  rule('3. THE SAME, FOR EVERY HUMAN CLUB')
  const { data: humans } = await db.from('clubs')
    .select('id, name, selected_formation').not('claimed_by', 'is', null)
  let totalLies = 0, totalPicks = 0
  for (const c of humans ?? []) {
    const { data: squad } = await db.from('players')
      .select('name, position, plays').eq('club_id', c.id).eq('squad_role', 'Starting XI')
    const s = (squad ?? []) as { name: string; position: string; plays?: string | null }[]
    const bad = CHOOSABLE.filter((p) => shapeFor(s, p) !== p)
    totalLies += bad.length
    totalPicks += CHOOSABLE.length
    const ll = lines(s)
    say(`   ${String(c.name).padEnd(20)}on the pitch ${ll.def}-${ll.mid}-${ll.fwd}   `
      + `${bad.length} of ${CHOOSABLE.length} picks silently ignored`
      + (bad.length ? `: ${bad.join(', ')}` : ''))
  }
  say()
  say(`   ${totalLies} of ${totalPicks} possible mid-match formation changes across all human`)
  say('   clubs would show the manager a shape his team is not playing.')

  rule('4. 4-5-1 AND 4-2-3-1 ARE THE SAME SHAPE TO THE ENGINE')
  say('   Both are (4 DEF, 5 MID, 1 FWD) in lib/lineup.ts. shapeFor keeps the')
  say('   chosen label only on an exact match; otherwise it scans the list in')
  say('   order and 4-2-3-1 is listed first. So an eleven that counts 4-5-1')
  say('   but was not explicitly set to it resolves to 4-2-3-1, never 4-5-1.')
  const fourFiveOne = [
    ...Array(1).fill({ position: 'GK' }), ...Array(4).fill({ position: 'CB' }),
    ...Array(5).fill({ position: 'CM' }), ...Array(1).fill({ position: 'ST' }),
  ] as { position: string }[]
  say()
  say(`   an exact 4-5-1 eleven, chosen 4-5-1    -> ${shapeFor(fourFiveOne, '4-5-1')}`)
  say(`   the same eleven, chosen 4-3-3          -> ${shapeFor(fourFiveOne, '4-3-3')}`)
  say(`   the same eleven, chosen nothing        -> ${shapeFor(fourFiveOne, null)}`)

  rule('5. WHAT WOULD HAVE TO MOVE')
  say('   For a pick to be honoured, the LINES have to count to it. Nothing')
  say('   in the formation change moves anybody: there is no step between')
  say('   picking a shape and the men standing in it. The manager must then')
  say('   move each player by hand through the orders control, one at a time,')
  say('   and until he has, the engine keeps playing the old shape while the')
  say('   screen shows the new one.')
  say()
  for (const pick of ['4-5-1', '5-3-2', '3-5-2']) {
    const want = { '4-5-1': [4,5,1], '5-3-2': [5,3,2], '3-5-2': [3,5,2] }[pick] as number[]
    // Each man who moves leaves one line and joins another, so he shows up
    // twice in the absolute differences. Halving them counts MEN, not counts.
    const moves = (Math.abs(want[0] - l.def) + Math.abs(want[1] - l.mid)
      + Math.abs(want[2] - l.fwd)) / 2
    say(`   ${pick}: needs ${want[0]} DEF, ${want[1]} MID, ${want[2]} FWD`
      + `  -- from ${l.def}/${l.mid}/${l.fwd} that is ${moves} man/men moved`)
  }

  say()
  say('Nothing was changed.')
})().catch((e) => { console.error(e); process.exit(1) })
