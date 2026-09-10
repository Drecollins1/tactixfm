/**
 * Club Empire — Squad
 *
 * GET  /api/squad   -> the manager's 25 players, plus formation and tactic
 * POST /api/squad   -> save formation and/or tactic
 *
 * Both identify the manager from the access token, never from the request,
 * so nobody can read or change another club's setup.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

export const FORMATIONS = [
  '4-4-2', '4-3-3', '3-5-2', '4-2-3-1', '5-3-2',
  '4-5-1', '3-4-3', '4-4-1-1', '5-4-1', '4-3-2-1',
]

export const TACTICS = ['attacking', 'balanced', 'defensive', 'counter']

async function managerFrom(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ')
    ? header.slice(7).trim()
    : ''

  if (!token) return { error: 'You are not signed in.', status: 401 as const }

  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data?.user) {
    return { error: 'Your session has expired. Sign in again.', status: 401 as const }
  }
  return { managerId: data.user.id }
}

export async function GET(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, league_tier, selected_formation, selected_tactic, squad_selected_at')
      .eq('claimed_by', who.managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    if (!club) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    const { data: players, error: playerErr } = await supabaseAdmin
      .from('players')
      .select(
        'id, name, age, position, squad_role, overall_rating, potential_rating, pace, shooting, passing, defending',
      )
      .eq('club_id', club.id)
      .order('overall_rating', { ascending: false })

    if (playerErr) throw new Error(`Could not read your squad: ${playerErr.message}`)

    return NextResponse.json({
      ok: true,
      club: {
        id: club.id,
        name: club.name,
        tier: club.league_tier,
        formation: club.selected_formation ?? '4-4-2',
        tactic: club.selected_tactic ?? 'balanced',
        squadPicked: Boolean(club.squad_selected_at),
      },
      players: players ?? [],
      formations: FORMATIONS,
      tactics: TACTICS,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load your squad.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

export async function POST(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const body = await request.json().catch(() => null)
    const formation = body?.formation ? String(body.formation) : null
    const tactic = body?.tactic ? String(body.tactic) : null

    if (!formation && !tactic) {
      return NextResponse.json(
        { ok: false, error: 'Nothing to save.' },
        { status: 400 },
      )
    }

    if (formation && !FORMATIONS.includes(formation)) {
      return NextResponse.json(
        { ok: false, error: 'That is not a formation you can play.' },
        { status: 400 },
      )
    }

    if (tactic && !TACTICS.includes(tactic)) {
      return NextResponse.json(
        { ok: false, error: 'That is not a tactic you can play.' },
        { status: 400 },
      )
    }

    const update: Record<string, string> = {}
    if (formation) update.selected_formation = formation
    if (tactic) update.selected_tactic = tactic

    const { data: saved, error: saveErr } = await supabaseAdmin
      .from('clubs')
      .update(update)
      .eq('claimed_by', who.managerId)
      .select('selected_formation, selected_tactic')

    if (saveErr) throw new Error(`Could not save: ${saveErr.message}`)

    if (!saved || saved.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    return NextResponse.json({
      ok: true,
      formation: saved[0].selected_formation,
      tactic: saved[0].selected_tactic,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not save.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
