/** READ-ONLY. Waits until no match is live and none is about to start. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: number) => new Date(d + 3600000).toISOString().replace('T',' ').slice(0,16)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function main() {
  const until = Date.now() + 3 * 60 * 60 * 1000
  for (let n = 1; Date.now() < until; n++) {
    const { count: live, error } = await supabaseAdmin
      .from('matches').select('*', { count: 'exact', head: true }).eq('status', 'live')
    if (error) throw new Error(error.message)
    const { data: next } = await supabaseAdmin
      .from('matches').select('match_date').eq('status', 'scheduled')
      .order('match_date', { ascending: true }).limit(1).maybeSingle()
    const mins = next?.match_date
      ? Math.round((new Date(next.match_date as string).getTime() - Date.now()) / 60000)
      : 9999
    if ((live ?? 0) === 0 && mins >= 10) {
      console.log(`\n${wat(Date.now())} WAT  GAP OPEN -- nothing live, next kick-off in ${mins} min`)
      return
    }
    console.log(`${wat(Date.now())} WAT  ${live} live, next in ${mins} min (check ${n})`)
    await sleep(90 * 1000)
  }
  console.log('no gap found in three hours')
}
main()
