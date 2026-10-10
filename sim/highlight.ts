/**
 * Tactix FM — does the highlight ball move like a football?
 *
 * The slide version was measured over twelve real matches and came out at a
 * median journey of 35 metres, with 29% of journeys travelling faster than a
 * struck ball. That is the number to beat, and it is beaten by showing less:
 * the last few seconds before each moment rather than the whole minute.
 *
 * Measured off a Football Manager recording, its clock runs at twice real
 * time during the action -- eight match-seconds every four real ones -- and a
 * pass covers ten to twenty metres. So that is the target: hops of a pass's
 * length, at a pass's speed, and nothing above a struck ball.
 *
 * Run: npx tsx sim/highlight.ts
 */

import './env'
import { spot, chainAt, ballAt, W, type Moment } from '../lib/pitchMotion'

const fs = require('fs') as typeof import('fs')
const { createClient } = require('@supabase/supabase-js')
const v = new Map<string, string>()
for (const l of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const a = l.indexOf('=')
  if (a < 1 || l.trim().startsWith('#')) continue
  if (!v.has(l.slice(0, a).trim())) {
    v.set(l.slice(0, a).trim(), l.slice(a + 1).trim().replace(/^["']|["']$/g, ''))
  }
}
const db = createClient(v.get('NEXT_PUBLIC_SUPABASE_URL')!, v.get('SUPABASE_SECRET_KEY')!)

const GAP = 4000 // ms per moment
const FPS = 60
const M_PER_PX = 105 / W

type Hop = { metres: number; seconds: number }

/** every continuous travel the ball makes, and how long each took */
function hops(
  how: 'slide' | 'highlight',
  prev: Moment | null,
  next: Moment | null,
): Hop[] {
  const out: Hop[] = []
  let last: { x: number; y: number } | null = null
  let run = 0
  let secs = 0

  for (let ms = 0; ms <= GAP; ms += 1000 / FPS) {
    const b =
      how === 'highlight'
        ? chainAt(prev, next, 0, GAP, ms, 0, false)
        : ballAt(prev, next, 0, GAP, ms, 0, false)
    if (last) {
      const d = Math.hypot(b.x - last.x, b.y - last.y)
      if (d > 0.4) {
        run += d
        secs += 1 / FPS
      } else if (run > 0) {
        // a cut is one frame long and is not a journey: it is the broadcast
        // changing camera, which is the whole point of the highlight model
        if (secs > 3 / FPS) out.push({ metres: run * M_PER_PX, seconds: secs })
        run = 0
        secs = 0
      }
    }
    last = { x: b.x, y: b.y }
  }
  if (run > 3 / FPS) out.push({ metres: run * M_PER_PX, seconds: secs })
  return out
}

;(async () => {
  const { data } = await db
    .from('matches')
    .select('commentary')
    .eq('status', 'completed')
    .order('match_date', { ascending: false })
    .limit(12)

  const pairs: [Moment | null, Moment][] = []
  for (const m of data ?? []) {
    const ev = (Array.isArray(m.commentary) ? m.commentary : []) as Moment[]
    for (let i = 0; i + 1 < ev.length; i++) pairs.push([ev[i], ev[i + 1]])
  }

  console.log(`${pairs.length} moments from 12 real matches\n`)
  console.log('                     hops   median hop   longest hop   median speed   over 25 m/s')

  for (const how of ['slide', 'highlight'] as const) {
    const all: Hop[] = []
    for (const [a, b] of pairs) all.push(...hops(how, a, b))
    const m = all.map((h) => h.metres).sort((x, y) => x - y)
    const sp = all.map((h) => h.metres / h.seconds).sort((x, y) => x - y)
    const fast = sp.filter((s) => s > 25).length
    const med = (arr: number[]) => arr[Math.floor(arr.length / 2)]
    console.log(
      `  ${how.padEnd(18)} ${String(all.length).padStart(5)}   ` +
        `${med(m).toFixed(0).padStart(7)} m   ${m[m.length - 1].toFixed(0).padStart(9)} m   ` +
        `${med(sp).toFixed(0).padStart(10)} m/s   ${((100 * fast) / sp.length).toFixed(0).padStart(9)}%`,
    )
  }

  console.log('\n  a firm pass is 10-20 m at about 15 m/s; a struck ball about 25')
})()
