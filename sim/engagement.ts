/** READ-ONLY. What the managed clubs actually do. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

const days = (d: string | null) =>
  d === null ? null : Math.round((Date.now() - new Date(d).getTime()) / 86400000 * 10) / 10

async function main() {
  const { data: clubs, error } = await supabaseAdmin
    .from('clubs')
    .select('id, name, claimed_by, squad_selected_at, selected_tactic, selected_formation')
    .not('claimed_by', 'is', null)
    .order('name')
  if (error) throw new Error(error.message)
  const ids = (clubs ?? []).map((c) => String(c.id))

  const since = new Date(Date.now() - 7 * 86400000).toISOString()
  const count = async (table: string, col: string, extra?: (q: never) => never) => {
    void extra
    const out = new Map<string, number>()
    const { data, error: e } = await supabaseAdmin
      .from(table).select(`${col}, created_at`).gte('created_at', since).limit(2000)
    if (e) return { out, err: e.message }
    for (const r of data ?? []) {
      const k = String((r as Record<string, unknown>)[col] ?? '')
      if (ids.includes(k)) out.set(k, (out.get(k) ?? 0) + 1)
    }
    return { out, err: null }
  }

  const offers = await count('offers', 'from_club_id')
  const friendlies = await count('friendlies', 'from_club_id')

  // substitutions are recorded on the match
  const { data: subs } = await supabaseAdmin
    .from('matches')
    .select('home_club_id, away_club_id, subs_used, match_date')
    .gte('match_date', since)
    .limit(2000)
  const subCount = new Map<string, number>()
  for (const m of subs ?? []) {
    const u = (m.subs_used ?? {}) as Record<string, number>
    for (const side of ['home', 'away'] as const) {
      const id = String(side === 'home' ? m.home_club_id : m.away_club_id)
      const n = Number(u[side] ?? 0)
      if (n > 0 && ids.includes(id)) subCount.set(id, (subCount.get(id) ?? 0) + n)
    }
  }

  console.log('the last seven days, per managed club\n')
  console.log('club                 squad set   subs   offers   friendlies')
  let idle = 0
  for (const c of clubs ?? []) {
    const id = String(c.id)
    const ago = days(c.squad_selected_at as string | null)
    const s = subCount.get(id) ?? 0
    const o = offers.out.get(id) ?? 0
    const f = friendlies.out.get(id) ?? 0
    if (s === 0 && o === 0 && f === 0) idle++
    console.log(
      String(c.name).padEnd(20) +
      (ago === null ? '     never' : `${ago}d ago`).padStart(10) +
      String(s).padStart(7) + String(o).padStart(9) + String(f).padStart(13),
    )
  }
  console.log(`\n${idle} of ${(clubs ?? []).length} did nothing at all in seven days`)
  if (offers.err) console.log(`(offers: ${offers.err})`)
  if (friendlies.err) console.log(`(friendlies: ${friendlies.err})`)
}
main()
