/**
 * READ-ONLY. What the engine wrote around goals and half time.
 */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

const MATCH = process.argv[2] ?? '3eba1a72-cf40-41ff-b7ad-aa8f10145208'

interface Seq {
  possession: string; dead: boolean; ball: { x: number; y: number }
  actions: { kind: string; side: string; from: { x: number; y: number }; to: { x: number; y: number } }[]
}
interface Ev { minute: number; type: string; team: string | null; filler?: boolean; sequence?: Seq }

async function main() {
  const { data: m, error } = await supabaseAdmin
    .from('matches').select('id, round, engine_state, home_club_id, away_club_id').eq('id', MATCH).maybeSingle()
  if (error) throw new Error(error.message)
  if (!m) { console.log('not found'); return }
  const evs = ((m.engine_state as { events?: Ev[] })?.events ?? [])
    .slice().sort((a, b) => a.minute - b.minute)

  const show = (e: Ev, tag = '') => {
    const s = e.sequence
    console.log(`  ${String(e.minute).padStart(2)}'  ${e.filler ? 'background' : e.type.padEnd(10)}` +
      `${e.team ? ' ' + e.team : ''}${tag}`)
    if (!s) { console.log('        (no football)'); return }
    console.log(`        ${s.actions.map((a) => a.kind).join(' ')}`)
    console.log(`        ends ball (${s.ball.x.toFixed(0)},${s.ball.y.toFixed(0)}) ${s.possession}` +
      ` ${s.dead ? 'DEAD' : 'alive'}`)
  }

  console.log('=== AROUND EVERY GOAL ===')
  for (let i = 0; i < evs.length; i++) {
    if (!['goal', 'own_goal', 'penalty_goal'].includes(evs[i].type)) continue
    for (let j = Math.max(0, i - 1); j <= Math.min(evs.length - 1, i + 2); j++) {
      show(evs[j], j === i ? '   <- the goal' : '')
    }
    console.log('')
  }

  console.log('=== AROUND HALF TIME ===')
  const ht = evs.findIndex((e) => e.type === 'half_time')
  if (ht < 0) console.log('  no half_time event')
  else {
    for (let j = Math.max(0, ht - 2); j <= Math.min(evs.length - 1, ht + 3); j++) {
      show(evs[j], j === ht ? '   <- half time' : '')
    }
  }

  console.log('\n=== KICK-OFF ===')
  const ko = evs.findIndex((e) => e.type === 'kickoff')
  if (ko >= 0) for (let j = ko; j <= Math.min(evs.length - 1, ko + 2); j++) show(evs[j])
}
main()
