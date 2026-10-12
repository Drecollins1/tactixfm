import './env'
import { placeSide } from '../lib/pitchPlay'

/** every position the Position type allows a manager to choose */
const ALL = ['GK','CB','LB','RB','LWB','RWB','CDM','CM','CAM','LM','RM','LW','RW','ST','CF']
const WANT: Record<string, string> = {
  GK:'gk', CB:'cb', LB:'wb', RB:'wb', LWB:'wb', RWB:'wb',
  CDM:'cm', CM:'cm', CAM:'cm', LM:'wm', RM:'wm', LW:'wm', RW:'wm', ST:'st', CF:'st',
}
const men = placeSide(ALL.map((p, i) => ({ name: `p${i}`, position: p })), 'home', 'balanced')
let bad = 0
console.log('=== EVERY SELECTABLE POSITION, AND THE ROLE IT GETS ===')
for (const p of ALL) {
  const m = men.find((x) => x.position === p)!
  const ok = m.role === WANT[p]
  if (!ok) bad++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${p.padEnd(4)} -> ${m.role}   (want ${WANT[p]})`)
}
console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} MISCLASSIFIED`)
process.exit(bad === 0 ? 0 : 1)
