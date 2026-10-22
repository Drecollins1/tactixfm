/** READ ONLY. What line would each man in the Elite pool actually print? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { arrivalLine } from '../lib/playerHistory'
import type { Move } from '../lib/playerHistory'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))

  for (const tier of ['Elite', 'Platinum', 'Gold']) {
    const { data: pool } = await db.rpc('market_pool', { p_tier: tier })
    const ids = ((pool ?? []) as { id: string }[]).map((p) => p.id)
    const { data: mv } = await db.from('transfers')
      .select('player_id, from_club_id, to_club_id, price, transfer_type, created_at')
      .in('player_id', ids)
    const byPlayer = new Map<string, Move[]>()
    for (const m of mv ?? []) {
      const list = byPlayer.get(m.player_id as string) ?? []
      list.push({
        at: m.created_at as string, kind: m.transfer_type as string,
        fromClub: m.from_club_id ? (cn.get(m.from_club_id as string) ?? null) : null,
        toClub: m.to_club_id ? (cn.get(m.to_club_id as string) ?? null) : null,
        fromGone: Boolean(m.from_club_id) && !cn.has(m.from_club_id as string),
        toGone: Boolean(m.to_club_id) && !cn.has(m.to_club_id as string),
        fee: Number(m.price ?? 0), swapWith: null,
      })
      byPlayer.set(m.player_id as string, list)
    }
    const lines = new Map<string, number>()
    const examples: string[] = []
    for (const p of (pool ?? []) as { id: string; name: string }[]) {
      const moves = byPlayer.get(p.id) ?? []
      const line = arrivalLine(moves, null)
      lines.set(line.startsWith('Released') ? 'Released by …' : line,
        (lines.get(line.startsWith('Released') ? 'Released by …' : line) ?? 0) + 1)
      if (moves.length > 0 && examples.length < 6) {
        examples.push(`      ${p.name}: ${moves.length} row(s) [${moves.map((m) => m.kind).join(',')}] -> "${line}"`)
      }
    }
    console.log(`${tier}: ${ids.length} in the pool, ${byPlayer.size} with transfer rows`)
    for (const [line, n] of lines) console.log(`   ${n} x "${line}"`)
    for (const e of examples) console.log(e)
    console.log('')
  }
})()
