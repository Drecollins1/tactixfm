/**
 * Tactix FM — friendlies between real managers  (/api/friendlies)
 *   header: Authorization: Bearer <access token>
 *
 * GET                              challenges sent, received, and arranged
 * GET  ?clubs=1                    the managers who could be challenged
 * POST { clubId, kickoff }         challenge somebody
 * POST { friendlyId, action }      accept | reject | withdraw
 *
 * The rules live in the database (offer_friendly, answer_friendly) so the
 * page cannot talk anybody into a fixture the game would not allow: both
 * clubs must be managed by real people, one arrangement per pair, three
 * challenges out at a time, nothing within forty-five minutes of a league
 * fixture, and nothing at all across the rollover.
 *
 * THE ROLLOVER BOUNDARY is computed here, with lib/seasonGate.ts -- the same
 * function the rollover itself uses -- and passed in. Working it out twice,
 * once in TypeScript and once in SQL, would eventually give two answers, and
 * the disagreement would be a match deleted while two managers watched it.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { latestFriendlyKickoff } from '../../../lib/seasonGate'

async function managerFrom(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (!token) return null
  const { data } = await supabaseAdmin.auth.getUser(token)
  return data?.user?.id ?? null
}

/**
 * The last moment a friendly may kick off -- the rollover gate less the time
 * a match needs to finish. Passed to the database AS the gate, so the rule
 * there stays the single comparison it always was, and the page can show this
 * one number as the deadline it actually is.
 */
async function gate(): Promise<string> {
  const { data } = await supabaseAdmin
    .from('seasons')
    .select('end_date')
    .eq('is_active', true)
    .maybeSingle()
  // with no active season nothing can be scheduled at all, which a far-past
  // gate expresses without a special case
  if (!data?.end_date) return new Date(0).toISOString()
  return new Date(latestFriendlyKickoff(data.end_date as string)).toISOString()
}

export async function GET(request: Request) {
  try {
    const managerId = await managerFrom(request)
    if (!managerId) {
      return NextResponse.json({ ok: false, error: 'You are not signed in.' }, { status: 401 })
    }

    const { data: mine } = await supabaseAdmin
      .from('clubs')
      .select('id, name')
      .eq('claimed_by', managerId)
      .maybeSingle()

    if (!mine) {
      return NextResponse.json({ ok: false, error: 'You have not claimed a club yet.' }, { status: 400 })
    }

    const until = await gate()
    await supabaseAdmin.rpc('expire_friendlies', { p_gate: until })
    // anything whose match has finished moves out of "arranged" (055)
    await supabaseAdmin.rpc('settle_friendlies')

    // who there is to play: every other club with a real manager
    if (new URL(request.url).searchParams.get('clubs')) {
      const { data: clubs } = await supabaseAdmin
        .from('clubs')
        .select('id, name, league_tier, badge_color')
        .not('claimed_by', 'is', null)
        .neq('id', mine.id)
        .order('name')
      return NextResponse.json({ ok: true, until, clubs: clubs ?? [] })
    }

    const { data: rows } = await supabaseAdmin
      .from('friendlies')
      .select('id, from_club_id, to_club_id, status, kickoff_at, match_id, created_at')
      .or(`from_club_id.eq.${mine.id},to_club_id.eq.${mine.id}`)
      .order('kickoff_at', { ascending: true })
      .limit(60)

    const ids = Array.from(
      new Set((rows ?? []).flatMap((r) => [r.from_club_id as string, r.to_club_id as string])),
    )
    const names = new Map<string, string>()
    if (ids.length > 0) {
      const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name').in('id', ids)
      for (const c of clubs ?? []) names.set(c.id as string, c.name as string)
    }

    // the score of any that have been played, so the list can show it
    const matchIds = (rows ?? []).map((r) => r.match_id).filter(Boolean) as string[]
    const played = new Map<string, { home: number; away: number; status: string }>()
    if (matchIds.length > 0) {
      const { data: ms } = await supabaseAdmin
        .from('matches')
        .select('id, home_score, away_score, status')
        .in('id', matchIds)
      for (const m of ms ?? []) {
        played.set(m.id as string, {
          home: Number(m.home_score ?? 0),
          away: Number(m.away_score ?? 0),
          status: m.status as string,
        })
      }
    }

    return NextResponse.json({
      ok: true,
      clubId: mine.id,
      until,
      friendlies: (rows ?? []).map((r) => ({
        id: r.id,
        mine: r.from_club_id === mine.id,
        them: names.get(String(r.from_club_id === mine.id ? r.to_club_id : r.from_club_id)) ?? '',
        atHome: r.from_club_id === mine.id,
        status: r.status,
        kickoff: r.kickoff_at,
        matchId: r.match_id,
        result: r.match_id ? played.get(String(r.match_id)) ?? null : null,
      })),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load your friendlies.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

export async function POST(request: Request) {
  try {
    const managerId = await managerFrom(request)
    if (!managerId) {
      return NextResponse.json({ ok: false, error: 'You are not signed in.' }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    const until = await gate()

    if (body?.clubId) {
      const kickoff = new Date(String(body.kickoff ?? ''))
      if (Number.isNaN(kickoff.getTime())) {
        return NextResponse.json({ ok: false, error: 'Pick a kick-off time.' }, { status: 400 })
      }
      const { data, error } = await supabaseAdmin.rpc('offer_friendly', {
        p_manager: managerId,
        p_club: String(body.clubId),
        p_kickoff: kickoff.toISOString(),
        p_gate: until,
      })
      if (error) throw new Error(error.message)
      const r = (data ?? {}) as { ok?: boolean; error?: string }
      if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 400 })
      return NextResponse.json({ ok: true })
    }

    if (body?.friendlyId) {
      const { data, error } = await supabaseAdmin.rpc('answer_friendly', {
        p_manager: managerId,
        p_friendly: String(body.friendlyId),
        p_action: String(body.action ?? ''),
        p_gate: until,
      })
      if (error) throw new Error(error.message)
      const r = (data ?? {}) as { ok?: boolean; error?: string }
      if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 400 })
      return NextResponse.json({ ok: true, result: r })
    }

    return NextResponse.json({ ok: false, error: 'Nothing to do.' }, { status: 400 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'That did not work.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
