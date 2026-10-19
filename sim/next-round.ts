import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string|number) => new Date(new Date(d).getTime()+3600000).toISOString().replace('T',' ').slice(0,16)
async function main() {
  const { data, error } = await supabaseAdmin
    .from('matches').select('round, match_date, status')
    .eq('status','scheduled').order('match_date',{ascending:true}).limit(20)
  if (error) throw new Error(error.message)
  const slot = new Map<string, {n:number; round:unknown}>()
  for (const m of data ?? []) {
    const k = String(m.match_date)
    const e = slot.get(k) ?? { n: 0, round: m.round }
    e.n++; slot.set(k, e)
  }
  console.log(`now ${wat(Date.now())} WAT\n`)
  let i = 0
  for (const [k, v] of slot) {
    console.log(`${wat(k)} WAT  round ${v.round}  ${v.n} matches  (in ${Math.round((new Date(k).getTime()-Date.now())/60000)} min)`)
    if (++i >= 4) break
  }
}
main()
