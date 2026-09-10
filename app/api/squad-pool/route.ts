/**
 * Club Empire — Squad selection pool
 *
 * GET /api/squad-pool
 *   header: Authorization: Bearer <access token>
 *
 * Returns the 30 players this manager picks their squad from.
 *
 * The pool is generated ONCE and saved on the club. If it were generated on
 * every request, a manager could reload the page until they were offered a
 * better set of players.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { generateSelectionPool, type Tier } from '../../../lib/playerGenerator'

const TIERS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']

export async function GET(request: Request) {
  try {
    const header = request.headers.get('authorization') ?? ''
    const token = header.toLowerCase().startsWith('bearer ')
      ? header.slice(7).trim()
      : ''

    if (!token) {
      return NextResponse.json(
        { ok: false, error: 'You are not signed in.' },
        { status: 401 },
      )
    }

    const { data: userData, error: userErr } =
      await supabaseAdmin.auth.getUser(token)

    if (userErr || !userData?.user) {
      return NextResponse.json(
        { ok: false, error: 'Your session has expired. Sign in again.' },
        { status: 401 },
      )
    }

    const managerId = userData.user.id

    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, league_tier, selection_pool, squad_selected_at, setup_completed_at')
      .eq('claimed_by', managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    if (!club) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    if (!club.setup_completed_at) {
      return NextResponse.json(
        { ok: false, error: 'Name your club before picking a squad.' },
        { status: 400 },
      )
    }

    if (club.squad_selected_at) {
      return NextResponse.json({
        ok: true,
        alreadySelected: true,
        clubName: club.name,
        pool: [],
      })
    }

    // hand back the saved pool if there is one
    if (club.selection_pool) {
      return NextResponse.json({
        ok: true,
        alreadySelected: false,
        clubName: club.name,
        pool: club.selection_pool,
      })
    }

    // otherwise build it once and keep it
    const tier = TIERS.includes(club.league_tier ?? '')
      ? (club.league_tier as Tier)
      : 'Bronze'

    const pool = generateSelectionPool(tier).map((p, i) => ({
      ...p,
      pool_id: i, // stable handle the page sends back when picking
    }))

    const { error: saveErr } = await supabaseAdmin
      .from('clubs')
      .update({ selection_pool: pool })
      .eq('id', club.id)
      .is('selection_pool', null)

    if (saveErr) throw new Error(`Could not save your pool: ${saveErr.message}`)

    // read back rather than trusting the write -- if two requests raced,
    // whichever pool actually landed is the one the manager must see
    const { data: after, error: afterErr } = await supabaseAdmin
      .from('clubs')
      .select('selection_pool')
      .eq('id', club.id)
      .maybeSingle()

    if (afterErr) throw new Error(`Could not read your pool: ${afterErr.message}`)

    return NextResponse.json({
      ok: true,
      alreadySelected: false,
      clubName: club.name,
      pool: after?.selection_pool ?? pool,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load your pool.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
