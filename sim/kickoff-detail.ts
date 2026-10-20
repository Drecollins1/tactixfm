import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
interface A { kind: string; side: string; from: {x:number;y:number}; to: {x:number;y:number}; seconds: number }
interface Ev { minute: number; type: string; filler?: boolean; sequence?: { actions: A[]; ball: {x:number;y:number}; possession: string; dead: boolean } }
async function main() {
  const { data: m } = await supabaseAdmin
    .from('matches').select('engine_state').eq('id', '673c867a-9db1-4f8a-bc0c-82852adf0578').maybeSingle()
  const evs = ((m!.engine_state as { events?: Ev[] })?.events ?? []).slice().sort((a,b)=>a.minute-b.minute)
  const ht = evs.findIndex((e) => e.type === 'half_time')
  const ko = evs.slice(ht + 1).find((e) => e.sequence)
  console.log('the first passage after half time:')
  console.log(`  minute ${ko!.minute}  ${ko!.filler ? 'background' : ko!.type}`)
  for (const a of ko!.sequence!.actions) {
    console.log(`    ${a.kind.padEnd(8)} ${a.side}  (${a.from.x.toFixed(1)},${a.from.y.toFixed(1)})` +
      ` -> (${a.to.x.toFixed(1)},${a.to.y.toFixed(1)})  ${a.seconds.toFixed(1)}s`)
  }
  console.log('\nand the passage BEFORE the break, for comparison:')
  const prev = evs.slice(0, ht).reverse().find((e) => e.sequence)
  console.log(`  minute ${prev!.minute}  ${prev!.type}  ends ball (${prev!.sequence!.ball.x.toFixed(0)},${prev!.sequence!.ball.y.toFixed(0)})`)

  // and the goal
  console.log('\n=== the 38th minute goal and what follows ===')
  const gi = evs.findIndex((e) => ['goal','own_goal','penalty_goal'].includes(e.type))
  for (let j = gi; j <= Math.min(evs.length-1, gi+1); j++) {
    const e = evs[j]
    console.log(`  ${e.minute}'  ${e.filler ? 'background' : e.type}`)
    for (const a of e.sequence?.actions ?? []) {
      console.log(`    ${a.kind.padEnd(8)} ${a.side}  (${a.from.x.toFixed(1)},${a.from.y.toFixed(1)})` +
        ` -> (${a.to.x.toFixed(1)},${a.to.y.toFixed(1)})  ${a.seconds.toFixed(1)}s`)
    }
  }
}
main()
