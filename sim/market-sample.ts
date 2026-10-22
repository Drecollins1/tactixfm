/**
 * READ ONLY. A realistic slice of the live game, so the Market designs can be
 * drawn with real names, real prices and real transfer histories rather than
 * invented ones. Writes a JSON file; touches nothing in the database.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { writeFileSync } from 'node:fs'

const OUT = process.argv[2] ?? 'market-sample.json'

;(async () => {
  const { data: mine } = await db
    .from('clubs')
    .select('id, name, league_tier, claimed_by')
    .eq('name', 'Da Newbreed FC')
    .maybeSingle()
  if (!mine) throw new Error('no club')

  const { data: squad } = await db
    .from('players')
    .select('id, name, age, position, overall_rating, potential_rating, squad_role, profile, is_star, goals, assists, apps, freshness, injured_for')
    .eq('club_id', mine.id)
    .order('overall_rating', { ascending: false })

  const { data: pool } = await db.rpc('market_pool', { p_tier: mine.league_tier })
  const { data: values } = await db.rpc('squad_values', { p_club: mine.id })

  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const clubName = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))

  // transfer history for everyone in the squad and the pool
  const ids = [
    ...(squad ?? []).map((p) => p.id as string),
    ...((pool ?? []) as { id: string }[]).map((p) => p.id),
  ]
  const { data: moves } = await db
    .from('transfers')
    .select('player_id, from_club_id, to_club_id, price, transfer_type, created_at, swap_with')
    .in('player_id', ids)
    .order('created_at', { ascending: true })

  // the next fixture, and who in it has a former club
  const { data: fixtures } = await db
    .from('matches')
    .select('id, round, match_date, status, home_club_id, away_club_id, home_score, away_score')
    .or(`home_club_id.eq.${mine.id},away_club_id.eq.${mine.id}`)
    .order('match_date', { ascending: true })

  const out = {
    club: { ...mine, name: mine.name },
    squad: squad ?? [],
    values: values ?? [],
    pool: pool ?? [],
    moves: (moves ?? []).map((m) => ({
      ...m,
      from_name: m.from_club_id ? clubName.get(m.from_club_id as string) ?? null : null,
      to_name: m.to_club_id ? clubName.get(m.to_club_id as string) ?? null : null,
    })),
    fixtures: (fixtures ?? []).map((f) => ({
      ...f,
      home: clubName.get(f.home_club_id as string) ?? '?',
      away: clubName.get(f.away_club_id as string) ?? '?',
    })),
  }
  writeFileSync(OUT, JSON.stringify(out, null, 1))
  console.log('squad', out.squad.length, '| pool', out.pool.length, '| moves', out.moves.length,
    '| fixtures', out.fixtures.length, '->', OUT)
})()
