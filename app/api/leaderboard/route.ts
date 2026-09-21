/**
 * Tactix FM — the leaderboard  (/api/leaderboard)
 *
 * GET: every human manager in the game, two ways (chat 41, from Dare; Ola
 * chose both, as tabs on the Table page).
 *
 *   season   this season so far, across every division: points per game, so a
 *            Bronze manager and a Silver one can sit on the same table; goal
 *            difference breaks ties
 *   allTime  every season played: titles, then promotions, then top-three
 *            finishes, then points per game -- a record of who is actually good
 *
 * Read with the service key: season_results is not public. Nothing here is
 * private, but only a signed-in manager is shown it, with his own row marked.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

async function managerFrom(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (!token) return { error: 'You are not signed in.', status: 401 as const }
  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data?.user) {
    return { error: 'Your session has expired. Sign in again.', status: 401 as const }
  }
  return { managerId: data.user.id }
}

const TIER_ORDER: Record<string, number> = { Elite: 0, Platinum: 1, Gold: 2, Silver: 3, Bronze: 4 }

export async function GET(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    // ---- every managed club, and where it plays now
    const { data: clubs, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, badge_color, league_tier, claimed_by')
      .not('claimed_by', 'is', null)
    if (clubErr) throw new Error(`Could not read the clubs: ${clubErr.message}`)
    const byManager = new Map((clubs ?? []).map((c) => [c.claimed_by as string, c]))
    const clubIds = (clubs ?? []).map((c) => c.id as string)

    // ---- this season
    const { data: season } = await supabaseAdmin
      .from('seasons')
      .select('id, season_number')
      .eq('is_active', true)
      .maybeSingle()

    let seasonRows: {
      manager: boolean
      club: string
      badge: string | null
      tier: string
      played: number
      points: number
      ppg: number
      gd: number
    }[] = []

    if (season && clubIds.length > 0) {
      const { data: leagues } = await supabaseAdmin
        .from('leagues')
        .select('id, tier')
        .eq('season_id', season.id)
      const tierOf = new Map((leagues ?? []).map((l) => [l.id as string, l.tier as string]))

      const { data: standings } = await supabaseAdmin
        .from('league_clubs')
        .select('club_id, league_id, played, points, goals_for, goals_against')
        .in('club_id', clubIds)
        .in('league_id', [...tierOf.keys()])

      const clubById = new Map((clubs ?? []).map((c) => [c.id as string, c]))
      seasonRows = (standings ?? []).map((s) => {
        const c = clubById.get(s.club_id as string)!
        const played = Number(s.played ?? 0)
        const points = Number(s.points ?? 0)
        return {
          manager: c.claimed_by === who.managerId,
          club: c.name as string,
          badge: (c.badge_color as string) ?? null,
          tier: tierOf.get(s.league_id as string) ?? (c.league_tier as string),
          played,
          points,
          ppg: played > 0 ? points / played : 0,
          gd: Number(s.goals_for ?? 0) - Number(s.goals_against ?? 0),
        }
      })
      seasonRows.sort(
        (a, b) =>
          b.ppg - a.ppg ||
          b.gd - a.gd ||
          (TIER_ORDER[a.tier] ?? 9) - (TIER_ORDER[b.tier] ?? 9) ||
          a.club.localeCompare(b.club),
      )
    }

    // ---- all time
    const { data: results } = await supabaseAdmin
      .from('season_results')
      .select('manager_id, club_name, tier, position, outcome, played, points, season_number')
      .not('manager_id', 'is', null)
      .order('season_number', { ascending: true })

    const totals = new Map<
      string,
      { lastClub: string; seasons: number; titles: number; promotions: number; topThree: number; played: number; points: number }
    >()
    for (const r of results ?? []) {
      const id = r.manager_id as string
      const t = totals.get(id) ?? { lastClub: '', seasons: 0, titles: 0, promotions: 0, topThree: 0, played: 0, points: 0 }
      t.lastClub = r.club_name as string
      t.seasons++
      if (r.position === 1) t.titles++
      if (r.outcome === 'promoted') t.promotions++
      if (Number(r.position) <= 3) t.topThree++
      t.played += Number(r.played ?? 0)
      t.points += Number(r.points ?? 0)
      totals.set(id, t)
    }

    const allTime = [...totals.entries()]
      // only managers still in the game
      .filter(([id]) => byManager.has(id))
      .map(([id, t]) => {
        const c = byManager.get(id)!
        return {
          manager: id === who.managerId,
          club: (c.name as string) ?? t.lastClub,
          badge: (c.badge_color as string) ?? null,
          tier: c.league_tier as string,
          seasons: t.seasons,
          titles: t.titles,
          promotions: t.promotions,
          topThree: t.topThree,
          ppg: t.played > 0 ? t.points / t.played : 0,
        }
      })
      .sort(
        (a, b) =>
          b.titles - a.titles ||
          b.promotions - a.promotions ||
          b.topThree - a.topThree ||
          b.ppg - a.ppg ||
          a.club.localeCompare(b.club),
      )

    return NextResponse.json({
      ok: true,
      seasonNumber: season?.season_number ?? null,
      season: seasonRows,
      allTime,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load the leaderboard.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
