/**
 * Tactix FM — the youth academy  (/api/academy)
 *
 * GET   the club's prospects, its focus slots and how full its senior squad is
 * POST  { action: 'promote' | 'release' | 'focus', playerId, on? }
 *
 * OWNERSHIP IS DECIDED IN THE DATABASE, NOT HERE. Every write goes through a
 * function that takes the MANAGER, finds his club by `claimed_by` itself, and
 * refuses anything whose academy_club_id is not that club -- promote_prospect
 * and release_prospect raise NOT_YOURS, set_training_focus already did. This
 * route never passes a club id in, so there is nothing here to forge.
 *
 * That matters more than usual, because a prospect is NOT private: `players`
 * is readable with the publishable key that every browser holds (checked on
 * production, 13 November 2026 -- all 3,880 rows came back). Anyone can SEE
 * another club's academy. Nobody can touch it.
 *
 * The read below uses the service key like every other route in this app, so
 * it is not the thing standing between one manager and another's squad; the
 * writes are.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { ACADEMY_CAP, INTAKE } from '../../../lib/academy'
import { rolloverGateIso } from '../../../lib/rolloverGate'

export const dynamic = 'force-dynamic'

const SENIOR_CAP = 28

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

function friendly(message: string): string {
  if (message.includes('NO_CLUB')) return 'You have not claimed a club yet.'
  if (message.includes('NOT_YOURS')) return 'That player is not in your academy.'
  if (message.includes('SQUAD_FULL')) {
    return `Your senior squad is full at ${SENIOR_CAP}. Sell or release someone first.`
  }
  if (message.includes('FOCUS_FULL')) {
    return 'Every training-focus place is taken. Take one off another player first.'
  }
  // 113: the replacement's own refusals, each one a rule a manager can act on
  if (message.includes('WINDOW_CLOSED')) {
    return 'The transfer window is closed. A swap sends a player to the market, so it waits for the window.'
  }
  if (message.includes('WAGE_PROTECTED_NO_PAYROLL')
      || message.includes('WAGE_ARREARS_NO_PAYROLL')) {
    return 'That swap would raise your wage bill, and you owe wages. Pick a prospect who costs less than the player making way.'
  }
  if (message.includes('WAGE_PROTECTED_NO_CAPITAL')) {
    return 'Your club is being helped with its wages, so it cannot spend on the ground or on training until it is clear.'
  }
  if (message.includes('NOT_IN_YOUR_ACADEMY')) return 'That boy is not in your academy.'
  if (message.includes('SQUAD_TOO_SMALL')) {
    return 'You cannot go below 18 players. A swap keeps the number the same, so pick a player to make way.'
  }
  if (message.includes('NEED_TWO_KEEPERS')) return 'You must keep two goalkeepers.'
  if (message.includes('IN_XI')) return 'He is in your Starting XI. Take him out of the side first.'
  if (message.includes('ON_LOAN')) return 'He is here on loan, so he is not yours to let go.'
  return 'Could not do that just now.'
}

async function clubOf(managerId: string) {
  const { data, error } = await supabaseAdmin
    .from('clubs')
    .select('id, name, training_facilities_level')
    .eq('claimed_by', managerId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data as { id: string; name: string; training_facilities_level: number | null } | null
}

export async function GET(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const club = await clubOf(who.managerId)
    if (!club) {
      return NextResponse.json({ ok: false, error: 'You have not claimed a club yet.' }, { status: 400 })
    }

    const { data: prospects, error: pErr } = await supabaseAdmin
      .from('players')
      .select('id, name, age, position, overall_rating, potential_rating, profile, training_focus')
      .eq('academy_club_id', club.id)
      .order('age', { ascending: false })
      .order('overall_rating', { ascending: false })
    if (pErr) throw new Error(pErr.message)

    // the slots are the club's, shared with the senior squad (103)
    const { count: focusUsed, error: fErr } = await supabaseAdmin
      .from('players')
      .select('id', { count: 'exact', head: true })
      .or(`club_id.eq.${club.id},academy_club_id.eq.${club.id}`)
      .eq('training_focus', true)
    if (fErr) throw new Error(fErr.message)

    /**
     * WHEN HIS FIRST THREE ARRIVE (approved 13 November 2026). Intake happens
     * at the rollover and only at the rollover -- claiming a club hands out
     * nothing -- so a manager who joined on a Wednesday has an empty academy
     * and no way to know whether that is a fault.
     *
     * THE ANSWER IS THE GATE, NOT end_date, and the difference is not small.
     * Production's season 13 ends 2026-11-15T23:59Z: rendered as it stands
     * that reads "Monday 16 November at 00:59", while the rollover may first
     * run at "Sunday 15 November at 22:00" -- a day out and three hours
     * early. rolloverGateIso is the same arithmetic /api/rollover gates
     * itself with, now shared rather than copied.
     */
    const { data: season } = await supabaseAdmin
      .from('seasons')
      .select('end_date')
      .eq('is_active', true)
      .maybeSingle()

    const { count: squad, error: sErr } = await supabaseAdmin
      .from('players')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', club.id)
    if (sErr) throw new Error(sErr.message)

    /**
     * WHO COULD MAKE WAY FOR A PROSPECT (113).
     *
     * The approved atomic academy replacement needs somebody to name as the
     * man going the other way, so the screen needs the list. It is the same
     * list sell_player would accept: the club's own senior players, not
     * borrowed, not in the Starting XI — because a side that goes out with
     * ten is how Lusaka Warriors ended up unable to kick off (066).
     *
     * It is returned whether or not wages exist. The replacement is a squad
     * operation that happens to be the answer to a wage problem, and a
     * manager at the 18-player floor has always had a reason to want it.
     */
    const { data: outgoing } = await supabaseAdmin
      .from('players')
      .select('id, name, age, position, overall_rating')
      .eq('club_id', club.id)
      .is('academy_club_id', null)
      .is('owner_club_id', null)
      .neq('squad_role', 'Starting XI')
      .order('overall_rating', { ascending: false })

    return NextResponse.json({
      ok: true,
      clubName: club.name,
      slots: club.training_facilities_level ?? 1,
      focusUsed: focusUsed ?? 0,
      squad: squad ?? 0,
      outgoing: outgoing ?? [],
      squadCap: SENIOR_CAP,
      cap: ACADEMY_CAP,
      intake: INTAKE,
      nextIntakeAt: rolloverGateIso((season as { end_date?: string } | null)?.end_date ?? null),
      prospects: prospects ?? [],
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not read your academy.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

export async function POST(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const body = (await request.json().catch(() => ({}))) as {
      action?: string
      playerId?: string
      outgoingId?: string
      on?: boolean
    }
    const playerId = typeof body.playerId === 'string' ? body.playerId : ''
    if (!playerId) {
      return NextResponse.json({ ok: false, error: 'No player was named.' }, { status: 400 })
    }

    if (body.action === 'promote') {
      const { data, error } = await supabaseAdmin.rpc('promote_prospect', {
        p_manager: who.managerId,
        p_player: playerId,
      })
      if (error) {
        return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
      }
      return NextResponse.json({ ok: true, result: data })
    }

    if (body.action === 'release') {
      const { data, error } = await supabaseAdmin.rpc('release_prospect', {
        p_manager: who.managerId,
        p_player: playerId,
      })
      if (error) {
        return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
      }
      return NextResponse.json({ ok: true, result: data })
    }

    /**
     * THE ATOMIC ACADEMY REPLACEMENT (113). One out, one in, one
     * transaction — which is the only way a club at the 18-player floor can
     * do it at all, since selling first is refused at exactly that number.
     * The database holds every rule; this route only names the two players.
     */
    if (body.action === 'replace') {
      const outgoing = typeof body.outgoingId === 'string' ? body.outgoingId : ''
      if (!outgoing) {
        return NextResponse.json(
          { ok: false, error: 'Name the player making way.' }, { status: 400 })
      }
      const { data, error } = await supabaseAdmin.rpc('academy_replace', {
        p_manager: who.managerId,
        p_out: outgoing,
        p_in: playerId,
      })
      if (error) {
        return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
      }
      return NextResponse.json({ ok: true, result: data })
    }

    if (body.action === 'focus') {
      const { data, error } = await supabaseAdmin.rpc('set_training_focus', {
        p_manager: who.managerId,
        p_player: playerId,
        p_on: Boolean(body.on),
      })
      if (error) {
        return NextResponse.json({ ok: false, error: friendly(error.message) }, { status: 400 })
      }
      return NextResponse.json({ ok: true, result: data })
    }

    return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not change your academy.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
