/**
 * Tactix FM — the pre-match team talk  (/api/talk)
 *
 * GET  what to show: the next match, whether the talk is open yet, both sides'
 *      Starting XI ratings, and the talk already given if there is one.
 * POST { matchId, choice } to speak to them. One talk per match.
 *
 * WHY IT EXISTS (Ola, chat 42)
 *
 * Managers who never logged in were being promoted while managers who turned
 * up daily finished 8th and 15th, because every other lever in the game is
 * persistent: a shape or a tactic set once in week 1 is still working in week
 * 8. The talk is the first thing that has to be earned again before every
 * match. It opens an hour before kick-off and dies at the whistle.
 *
 * Results move morale too, for everyone, watched or not -- that part is
 * derived from recent form by lib/morale.ts and stored nowhere.
 *
 * THE DECISION
 *
 * One right answer per match, from the gap between the two Starting XIs:
 * calm an underdog, rally an even side, demand more of a favourite. Right
 * earns +15 morale for the match, wrong +3, which measures level -- so a
 * misread earns little but is never punished. Both ratings are shown; knowing
 * which talk suits which situation is the manager's part.
 *
 * give_team_talk() works the gap out itself and takes no number from here, so
 * nothing on this side can award itself a good talk.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { MORALE } from '../../../lib/morale'

/** how long before kick-off the manager can speak to them */
const WINDOW_MINUTES = 60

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

async function xiRating(clubId: string): Promise<number> {
  const { data } = await supabaseAdmin
    .from('players')
    .select('overall_rating')
    .eq('club_id', clubId)
    .eq('squad_role', 'Starting XI')
  if (!data || data.length === 0) return 0
  return data.reduce((s, p) => s + Number(p.overall_rating ?? 0), 0) / data.length
}

export async function GET(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const { data: club } = await supabaseAdmin
      .from('clubs')
      .select('id, name')
      .eq('claimed_by', who.managerId)
      .maybeSingle()

    if (!club) {
      return NextResponse.json({ ok: false, error: 'You have not claimed a club yet.' }, { status: 400 })
    }

    const { data: next } = await supabaseAdmin
      .from('matches')
      .select('id, match_date, home_club_id, away_club_id')
      .eq('status', 'scheduled')
      .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
      .order('match_date', { ascending: true })
      .limit(1)
      .maybeSingle()

    if (!next) {
      return NextResponse.json({ ok: true, match: null, reason: 'You have no match to come.' })
    }

    const oppId = next.home_club_id === club.id ? next.away_club_id : next.home_club_id
    const { data: opp } = await supabaseAdmin
      .from('clubs')
      .select('name')
      .eq('id', oppId)
      .maybeSingle()

    const [mine, theirs, given] = await Promise.all([
      xiRating(club.id),
      xiRating(oppId),
      supabaseAdmin
        .from('team_talks')
        .select('choice, bonus')
        .eq('match_id', next.id)
        .eq('club_id', club.id)
        .maybeSingle(),
    ])

    const minutesToKickoff = (new Date(next.match_date).getTime() - Date.now()) / 60000

    return NextResponse.json({
      ok: true,
      match: {
        id: next.id,
        kickoff: next.match_date,
        atHome: next.home_club_id === club.id,
        opponent: opp?.name ?? 'your next opponent',
        minutesToKickoff: Math.round(minutesToKickoff),
      },
      // both ratings, rounded the way the squad page shows them
      yourRating: Math.round(mine * 10) / 10,
      theirRating: Math.round(theirs * 10) / 10,
      // the talk opens an hour before kick-off
      open: minutesToKickoff <= WINDOW_MINUTES && minutesToKickoff > 0,
      windowMinutes: WINDOW_MINUTES,
      alreadyGiven: given?.data ? { choice: given.data.choice, bonus: given.data.bonus } : null,
      worth: { right: MORALE.talkRight, wrong: MORALE.talkWrong },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not read your next match.'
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
      matchId?: unknown
      choice?: unknown
    }
    const matchId = typeof body.matchId === 'string' ? body.matchId : ''
    const choice = typeof body.choice === 'string' ? body.choice : ''

    if (!matchId || !choice) {
      return NextResponse.json({ ok: false, error: 'Pick a talk first.' }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin.rpc('give_team_talk', {
      p_manager: who.managerId,
      p_match: matchId,
      p_choice: choice,
    })

    if (error) {
      return NextResponse.json(
        { ok: false, error: 'Could not speak to them just now.' },
        { status: 400 },
      )
    }

    // give_team_talk answers with its own plain-English refusals
    const result = (data ?? {}) as { ok?: boolean; error?: string; landed?: boolean; bonus?: number }
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, error: result.error ?? 'Could not speak to them just now.' },
        { status: 400 },
      )
    }

    return NextResponse.json({
      ok: true,
      landed: result.landed === true,
      bonus: result.bonus ?? 0,
      // what the manager is told; the engine reads the bonus, not this
      said: result.landed
        ? 'They are right up for it.'
        : 'They listened, but it was not quite what they needed.',
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not speak to them.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
