/**
 * Tactix FM — the kick-off reminder  (/api/remind)
 *
 * A cron, every five minutes. It finds managers with a match coming and tells
 * them the team talk is open.
 *
 * WHY THIS EXISTS (chat 42, Ola)
 *
 * The talk is worth +3.42 points a season and lifts promotion from 17% to 27%
 * -- but only to a manager who is there in the hour before kick-off. With six
 * kick-offs a day, Monday to Saturday, remembering is the whole difficulty.
 * The same goes for the live match itself, the three pauses and the
 * substitutions: all of it is worth nothing to someone who missed it. Until
 * now the app had no way to ask anyone to come back.
 *
 * ONE REMINDER, ONCE
 *
 * The cron runs every five minutes and the window is wider than five minutes,
 * so the same match comes round several times. push_sent is what stops a
 * manager being told six times: the row is INSERTED FIRST, and only a
 * successful insert sends anything. Two overlapping runs cannot both get
 * through, because the second finds the unique key taken. Read-then-write is
 * the bug that has bitten this project three times -- league points, the
 * change announcements and the pause record -- so the guard is the insert
 * itself, not a check before it.
 *
 * A manager who has already given his talk is not reminded. He has done the
 * thing the reminder is for.
 *
 * ONE PER MATCH, WHICH IS SIX A DAY (Ola's decision, chat 42)
 *
 * A season is 38 matches in 7 days: six rounds a day Monday to Saturday, and
 * every club plays in every round. One reminder per match therefore buzzes a
 * manager's phone six times a day, which is heavy enough that the usual
 * response is to switch notifications off altogether -- and once off, every
 * future reminder is lost with them.
 *
 * It was put to Ola with quieter alternatives (only the first match of the
 * day, or only a last call when the hour is nearly up and the talk is still
 * not given) and he chose to keep all six: the talk is only worth its +3.42
 * points a season if it is actually taken. This is a deliberate choice, not an
 * oversight -- do not quietly trim it. If managers start turning reminders
 * off, THAT is the signal to revisit, and the sign of it is rows vanishing
 * from push_subscriptions after a 410.
 *
 * There is no notification at kick-off itself, only when the talk opens an
 * hour before. Adding one would double the daily count.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { pushConfigured, pushToManagers } from '../../../lib/push'

export const maxDuration = 60

/** the talk opens an hour before kick-off, so that is when to say so */
const WINDOW_MINUTES = 60
/** ...but not for a match about to start, where a reminder is only an annoyance */
const TOO_LATE_MINUTES = 8

function checkSecret(request: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: 'CRON_SECRET is not set on the server.' },
      { status: 500 },
    )
  }
  const header = request.headers.get('authorization') ?? ''
  const given = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (given !== secret) {
    return NextResponse.json({ ok: false, error: 'Not allowed.' }, { status: 401 })
  }
  return null
}

const WAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  hour: '2-digit',
  minute: '2-digit',
})

async function run() {
  if (!pushConfigured) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'No VAPID keys set.' })
  }

  const now = Date.now()
  const from = new Date(now + TOO_LATE_MINUTES * 60000).toISOString()
  const until = new Date(now + WINDOW_MINUTES * 60000).toISOString()

  const { data: matches, error } = await supabaseAdmin
    .from('matches')
    .select('id, match_date, home_club_id, away_club_id')
    .eq('status', 'scheduled')
    .gt('match_date', from)
    .lte('match_date', until)

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  }
  if (!matches || matches.length === 0) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'No match due.' })
  }

  const clubIds = [
    ...new Set(matches.flatMap((m) => [m.home_club_id, m.away_club_id] as string[])),
  ]

  // only clubs somebody actually manages
  const { data: clubs } = await supabaseAdmin
    .from('clubs')
    .select('id, name, claimed_by')
    .in('id', clubIds)
    .not('claimed_by', 'is', null)

  if (!clubs || clubs.length === 0) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'No human clubs playing.' })
  }

  const human = new Map(clubs.map((c) => [String(c.id), c]))

  /**
   * WHO CAN ACTUALLY BE TOLD (chat 42).
   *
   * The claim used to be made before anyone asked whether there was a device
   * to send to, so a manager who had never turned reminders on had his
   * reminder claimed and thrown away -- and the claim is permanent, so he
   * could never be told about that match again. Five went that way on the
   * first afternoon, before a single device had subscribed.
   *
   * This is a plain read and not a guard: the INSERT below is still what makes
   * the reminder exclusive. All this does is stop claims being spent on
   * managers who cannot receive them.
   */
  const managerIds = [...new Set(clubs.map((c) => String(c.claimed_by)))]
  const { data: devices } = await supabaseAdmin
    .from('push_subscriptions')
    .select('manager_id')
    .in('manager_id', managerIds)
    .is('failed_at', null)

  const reachable = new Set((devices ?? []).map((d) => String(d.manager_id)))
  if (reachable.size === 0) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'Nobody has reminders switched on.' })
  }

  // talks already given, so nobody is nagged to do what he has done
  const { data: talks } = await supabaseAdmin
    .from('team_talks')
    .select('match_id, club_id')
    .in(
      'match_id',
      matches.map((m) => m.id as string),
    )
  const spoken = new Set((talks ?? []).map((t) => `${t.match_id}:${t.club_id}`))

  let sent = 0
  let skipped = 0

  for (const match of matches) {
    for (const clubId of [match.home_club_id, match.away_club_id] as string[]) {
      const club = human.get(String(clubId))
      if (!club) continue
      if (spoken.has(`${match.id}:${clubId}`)) {
        skipped++
        continue
      }
      // no device, no claim: see `reachable` above
      if (!reachable.has(String(club.claimed_by))) {
        skipped++
        continue
      }

      const opponentId = clubId === match.home_club_id ? match.away_club_id : match.home_club_id
      const opponent = human.get(String(opponentId))

      // THE GUARD. Claim the reminder before sending it; if the row is already
      // there this run loses the race and sends nothing.
      const { error: claimErr } = await supabaseAdmin
        .from('push_sent')
        .insert({ match_id: match.id, club_id: clubId, kind: 'talk' })

      if (claimErr) {
        skipped++
        continue
      }

      const kickoff = WAT.format(new Date(match.match_date as string))
      const result = await pushToManagers([String(club.claimed_by)], {
        title: 'Team talk is open',
        body: opponent
          ? `${club.name} play ${opponent.name} at ${kickoff}. Speak to them before kick-off.`
          : `${club.name} play at ${kickoff}. Speak to them before kick-off.`,
        url: '/dashboard',
        // one per match, so a second reminder would replace the first on the
        // phone rather than stack up beside it
        tag: `talk-${match.id}`,
      })
      sent += result.sent

      /**
       * Nothing went: give the claim back.
       *
       * Every device this manager had was gone (pushToManagers deletes a
       * subscription that answers 410) or the push service refused the lot. He
       * has not been told anything, so the reminder should not be spent -- if
       * he subscribes again before kick-off, the next run can still reach him.
       */
      if (result.sent === 0) {
        await supabaseAdmin
          .from('push_sent')
          .delete()
          .eq('match_id', match.id)
          .eq('club_id', clubId)
          .eq('kind', 'talk')
        skipped++
      }
    }
  }

  return NextResponse.json({ ok: true, sent, skipped, matches: matches.length })
}

export async function GET(request: Request) {
  const refused = checkSecret(request)
  if (refused) return refused
  try {
    return await run()
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not send reminders.'
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}

export async function POST(request: Request) {
  return GET(request)
}
