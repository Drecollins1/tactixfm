/** READ-ONLY. Did 066 install? position_line is immutable; calling it writes nothing. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const cases: [string, string][] = [
    ['GK', 'GK'], ['CB', 'DEF'], ['LWB', 'DEF'],
    ['CAM', 'MID'], ['CDM', 'MID'], ['RM', 'MID'],
    ['ST', 'FWD'], ['LW', 'FWD'],
  ]
  let bad = 0
  for (const [pos, want] of cases) {
    const { data, error } = await supabaseAdmin.rpc('position_line', { p_position: pos })
    if (error) { console.log(`  ${pos}: ERROR ${error.message}`); bad++; continue }
    const ok = data === want
    if (!ok) bad++
    console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${pos.padEnd(4)} -> ${data}  (expected ${want})`)
  }
  console.log(bad === 0
    ? '\n066 is installed and position_line agrees with lib/lineup.ts'
    : `\n${bad} wrong — 066 did not install cleanly`)
}
main()
