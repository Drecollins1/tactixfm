/**
 * READ ONLY. What the dashboard's reunion derivation produces right now,
 * running the same two queries and the same lib the route runs.
 *
 * It exists because the first version of formerClubNews looked at a club's
 * sixteen newest matches by date, which mid-season are all unplayed, so the
 * post-match story could never appear. Proving the fix needs the real
 * fixtures, not a fixture file.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { reunionsIn, beforeTheMatch, afterTheMatch } from '../lib/formerClub'

/* a Tactix FM season is seven real days, so the stories count seasons rather
   than calendar weeks (chat 97) */
const nowSeason = 12

;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const nameOf = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))
  const me = (clubs ?? []).find((c) => c.name === 'Da Newbreed FC')!
  const mine = `home_club_id.eq.${me.id},away_club_id.eq.${me.id}`
  const FIELDS = 'id, match_date, status, home_club_id, away_club_id, lineup_before, commentary'

  const [{ data: soonest }, { data: latest }] = await Promise.all([
    db.from('matches').select(FIELDS).or(mine).eq('status', 'scheduled')
      .order('match_date', { ascending: true }).limit(1),
    db.from('matches').select(FIELDS).or(mine).eq('status', 'completed')
      .order('match_date', { ascending: false }).limit(1),
  ])
  const wanted = [...(soonest ?? []), ...(latest ?? [])]
  console.log('matches considered:', wanted.length)

  const clubIds = [...new Set(wanted.flatMap((m) => [m.home_club_id, m.away_club_id] as string[]))]
  const { data: men } = await db.from('players')
    .select('id, name, club_id, overall_rating').in('club_id', clubIds)
  const { data: moves } = await db.from('transfers')
    .select('player_id, from_club_id, to_club_id, price, created_at')
    .in('player_id', (men ?? []).map((p) => p.id as string))

  const resolved = (moves ?? []).map((m) => ({
    playerId: m.player_id as string,
    fromClub: m.from_club_id ? (nameOf.get(m.from_club_id as string) ?? null) : null,
    toClub: m.to_club_id ? (nameOf.get(m.to_club_id as string) ?? null) : null,
    fee: Number(m.price ?? 0), at: m.created_at as string,
  }))
  const squadOf = (men ?? []).map((p) => ({
    id: p.id as string, name: p.name as string,
    clubId: p.club_id as string, rating: Number(p.overall_rating ?? 0),
  }))
  const now = new Date()

  for (const m of wanted) {
    const sides = [m.home_club_id as string, m.away_club_id as string]
      .map((id) => ({ id, name: nameOf.get(id) ?? '' }))
    console.log('')
    console.log(`${sides[0].name} v ${sides[1].name}  ${m.status}  ${String(m.match_date).slice(0, 16)}`)
    const here = squadOf.filter((p) => sides.some((s) => s.id === p.clubId))
    const reunions = reunionsIn(here, resolved, sides)
    if (reunions.length === 0) { console.log('   nobody with a past at the other club'); continue }
    for (const r of reunions) console.log(`   ${r.playerName}, left ${r.formerClub} on ${r.leftOn.slice(0, 10)} for ${r.fee}`)

    if (m.status === 'scheduled') {
      console.log('   BEFORE -> ' + beforeTheMatch(reunions, nowSeason))
      continue
    }
    const lu = m.lineup_before as { home?: { xi?: string[] }; away?: { xi?: string[] } } | null
    const startedIds = [...(lu?.home?.xi ?? []), ...(lu?.away?.xi ?? [])]
    const ev = Array.isArray(m.commentary) ? m.commentary as { type?: string; player?: string }[] : []
    const cameOnNames = ev.filter((e) => e.type === 'substitution' && e.player).map((e) => String(e.player))
    const scorerNames = ev.filter((e) => (e.type === 'goal' || e.type === 'penalty_goal') && e.player).map((e) => String(e.player))
    const onThePitch = squadOf.filter((p) => startedIds.includes(p.id)).map((p) => p.name)
    console.log(`   kickoff eleven recorded: ${startedIds.length} ids | subs on: ${cameOnNames.length} | scorers: ${scorerNames.join(', ') || 'none'}`)
    const lines = afterTheMatch(reunions, { startedIds, cameOnNames, scorerNames, namesOnThePitch: [...onThePitch, ...cameOnNames] }, nowSeason)
    if (lines.length === 0) console.log('   AFTER  -> nothing is written')
    for (const l of lines) console.log('   AFTER  -> ' + l)
  }
})()
