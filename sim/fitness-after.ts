import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

/**
 * PostgREST returns at most 1000 rows. The first version of this read
 * `players` straight and reported 2181 -> 1000, "all 16 injuries cleared"
 * and three stamina failures -- every one of them an artefact of the cap,
 * computed over an arbitrary thousand players. Counts come from count
 * queries and the mean is paginated.
 */
const BEFORE = { players: 2181, belowFull: 950, injured: 16, min: 30, max: 93, mean: 56.7 }

async function n(build: () => PromiseLike<{ count: number | null }>) {
  return (await build()).count ?? 0
}

async function main() {
  const players = await n(() => db.from('players').select('id', { count: 'exact', head: true }))
  const belowFull = await n(() => db.from('players').select('id', { count: 'exact', head: true }).lt('freshness', 100))
  const injured = await n(() => db.from('players').select('id', { count: 'exact', head: true }).gt('injured_for', 0))

  const { data: lo } = await db.from('players').select('stamina').order('stamina', { ascending: true }).limit(1)
  const { data: hi } = await db.from('players').select('stamina').order('stamina', { ascending: false }).limit(1)

  // the mean needs every row, so page through them
  let sum = 0, seen = 0, from = 0
  for (;;) {
    const { data } = await db.from('players').select('stamina')
      .order('id', { ascending: true }).range(from, from + 999)
    if (!data || data.length === 0) break
    for (const p of data) { sum += Number(p.stamina ?? 0); seen++ }
    if (data.length < 1000) break
    from += 1000
  }

  const mean = sum / Math.max(1, seen)
  let bad = 0
  const say = (w: string, ok: boolean, d = '') => { if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${w}${d ? '  ->  ' + d : ''}`) }

  console.log('=== LEGS, INJURIES AND ABILITY  (before -> after) ===')
  console.log(`  players             ${BEFORE.players}  ->  ${players}   (rows summed: ${seen})`)
  console.log(`  freshness below 100 ${BEFORE.belowFull}  ->  ${belowFull}`)
  console.log(`  injured             ${BEFORE.injured}  ->  ${injured}`)
  console.log(`  stamina min         ${BEFORE.min}  ->  ${lo?.[0]?.stamina}`)
  console.log(`  stamina max         ${BEFORE.max}  ->  ${hi?.[0]?.stamina}`)
  console.log(`  stamina mean        ${BEFORE.mean}  ->  ${mean.toFixed(2)}\n`)

  say('every player is fully fresh', belowFull === 0, `${belowFull} short`)
  say('the injured are still injured', injured === BEFORE.injured, `${injured}`)
  say('stamina min untouched', Number(lo?.[0]?.stamina) === BEFORE.min)
  say('stamina max untouched', Number(hi?.[0]?.stamina) === BEFORE.max)
  say('stamina mean untouched', Math.abs(mean - BEFORE.mean) < 0.05, mean.toFixed(2))
  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
}
main()
