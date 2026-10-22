/**
 * Tactix FM — what career history the game already holds.
 *
 *   npx --yes tsx sim/transfer-history.ts
 *
 * Ola, chat 65: "the game should remember their previous clubs and use that
 * history to generate football news and storylines."
 *
 * READ ONLY. It counts rows and resolves names; it writes nothing and calls
 * no function that writes. Run it against production to see how many
 * former-club pairings actually exist today, before any of this is built.
 *
 * One trap it was written around: there is no league_id column on `clubs`.
 * League membership lives in league_clubs, which is why leagueNews() falls
 * back to it. Reading a column that is not there makes PostgREST return an
 * error and no rows, which reads exactly like "nothing matched".
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

;(async () => {
  const probe = await db.from('clubs').select('*').limit(1)
  console.log('club columns:', Object.keys(probe.data?.[0] ?? {}).join(', '))
  console.log('')

  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const byId = new Map((clubs ?? []).map((c) => [c.id as string, c]))
  console.log('clubs loaded', byId.size)

  // league membership, however it is recorded
  const { data: mem } = await db.from('league_clubs').select('club_id, league_id').limit(5000)
  const leagueOf = new Map((mem ?? []).map((m) => [m.club_id as string, m.league_id as string]))
  console.log('league memberships', leagueOf.size)

  const { data: t } = await db
    .from('transfers')
    .select('player_id, from_club_id, to_club_id, transfer_type, created_at')
    .not('from_club_id', 'is', null)
    .not('to_club_id', 'is', null)
    .limit(5000)
  const rows = t ?? []

  const ids = [...new Set(rows.map((r) => r.player_id as string))]
  const { data: players } = await db.from('players').select('id, name, club_id, overall_rating').in('id', ids)
  const pById = new Map((players ?? []).map((p) => [p.id as string, p]))

  const claimed = (id?: string | null) => Boolean(id && byId.get(id)?.claimed_by)
  let withFormer = 0, sameLeague = 0, humanInvolved = 0
  const examples: string[] = []
  for (const r of rows) {
    if (claimed(r.from_club_id as string) || claimed(r.to_club_id as string)) humanInvolved++
    const p = pById.get(r.player_id as string)
    if (!p?.club_id) continue
    const from = byId.get(r.from_club_id as string)
    if (!from || from.id === p.club_id) continue
    withFormer++
    const now = byId.get(p.club_id as string)
    if (leagueOf.get(from.id as string) && leagueOf.get(from.id as string) === leagueOf.get(p.club_id as string)) {
      sameLeague++
      if (examples.length < 8) {
        examples.push(`${p.name} (${p.overall_rating}): ${from.name}${claimed(from.id as string) ? ' [managed]' : ''}` +
          ` -> ${now?.name ?? '?'}${claimed(p.club_id as string) ? ' [managed]' : ''}`)
      }
    }
  }
  console.log('club-to-club rows', rows.length, '| involving a managed club', humanInvolved)
  console.log('players now at a club with a recorded former club', withFormer)
  console.log('of those, former club in the same league today', sameLeague)
  for (const e of examples) console.log('   ', e)
})()
