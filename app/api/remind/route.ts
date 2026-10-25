/**
 * Tactix FM — kick-off reminders  (/api/remind)
 *
 * A cron, every five minutes. Two reminders per match:
 *
 *   talk     an hour before, when the team talk opens
 *   kickoff  a few minutes before the whistle, to come and watch it
 *
 * WHY THIS EXISTS (chat 42, Ola)
 *
 * The talk is worth +3.42 points a season and lifts promotion from 17% to
 * 27% -- but only to a manager who is there in the hour before kick-off. The
 * live match is the same: six and a half minutes, three pauses, five
 * substitutions and the tactic changes are all worth nothing to someone who
 * missed them. Until these existed the app had no way to ask anyone to come
 * back.
 *
 * ONE PER MATCH EACH, WHICH IS TWELVE A DAY (Ola's decision, chat 42)
 *
 * A season is 38 matches in 7 days: six rounds a day Monday to Saturday, and
 * every club plays in every round. Two reminders per match therefore buzz a
 * manager's phone twelve times a day, which is heavy enough that the usual
 * response is to switch notifications off altogether -- and once off, every
 * future reminder goes with them.
 *
 * It was put to Ola with quieter alternatives (only the first match of the
 * day, or only a last call when the hour is nearly up and the talk is still
 * not given) and he chose to keep every one, then asked for the kick-off
 * reminder on top. This is a deliberate choice, not an oversight -- do not
 * quietly trim it. If managers start turning reminders off, THAT is the
 * signal to revisit, and the sign of it is rows vanishing from
 * push_subscriptions after a 410.
 *
 * ONE REMINDER, ONCE
 *
 * The cron runs every five minutes and the windows are wider than five
 * minutes, so the same match comes round several times. push_sent is what
 * stops a manager being told six times: the row is INSERTED FIRST, and only a
 * successful insert sends anything. Two overlapping runs cannot both get
 * through, because the second finds the unique key taken. Read-then-write is
 * the bug that has bitten this project three times -- league points, the
 * change announcements and the pause record -- so the guard is the insert
 * itself, not a check before it. `kind` is part of that key, so the talk and
 * the kick-off reminder are claimed separately and neither blocks the other.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { pushConfigured, pushToManagers, type PushMessage } from '../../../lib/push'
import { watTime } from '../../../lib/matchClock'

export const maxDuration = 60

/**
 * ALWAYS "14:00 WAT", NEVER BARE "14:00" (chat 88).
 *
 * A push is the one place that cannot show a manager his own clock. The
 * server knows the instant and the Nigerian time; it does not know what zone
 * the handset is in, and push_subscriptions does not record one. So it names
 * the clock it is speaking and leaves the arithmetic to a reader who now has
 * something to do it with.
 *
 * The TIMING of these was never in doubt and is untouched: the window is
 * chosen on match_date as an instant, so a reminder fires at the right moment
 * in every country. It was only the wording that was silent about which clock
 * it meant -- and that silence is what made a British manager read 14:00 as
 * his own two o'clock.
 */

interface Club {
  id: string
  name: string
  claimed_by: string | null
}

interface Job {
  kind: string
  /** how long before kick-off the window opens and closes, in minutes */
  from: number
  until: number
  /** the talk reminder is pointless once the talk has been given */
  skipIfTalked: boolean
  /**
   * The tag is keyed on the CLUB, not the match, so a new reminder replaces
   * that club's previous one on the phone instead of stacking beside it. A
   * manager who left his phone alone for a day comes back to one talk
   * reminder and one kick-off reminder, not twelve.
   */
  message: (club: Club, opponent: string, kickoff: string) => PushMessage
}

const JOBS: Job[] = [
  {
    kind: 'talk',
    // the talk opens an hour before kick-off, so that is when to say so...
    until: 60,
    // ...but not for a match about to start, where it is only an annoyance
    from: 8,
    skipIfTalked: true,
    message: (club, opponent, kickoff) => ({
      title: 'Team talk is open',
      body: `${club.name} play ${opponent} at ${kickoff}. Speak to them before kick-off.`,
      url: '/dashboard',
      tag: `talk-${club.id}`,
    }),
  },
  {
    kind: 'kickoff',
    /**
     * Close enough to be worth opening the phone for. A match lasts about six
     * and a half minutes of real time, so a reminder an hour early would be
     * useless for watching it -- and with the cron on five minutes, a six
     * minute window is the tightest that cannot drop a match between runs.
     */
    until: 6,
    from: 0,
    skipIfTalked: false,
    message: (club, opponent, kickoff) => ({
      title: 'Kick-off',
      body: `${club.name} v ${opponent} starts at ${kickoff}. Watch it live.`,
      // the dashboard, not the match page: this fires a few minutes BEFORE the
      // whistle, and the match page has nothing to show until the engine has
      // kicked it off. The dashboard carries the live card either way.
      url: '/dashboard',
      tag: `kickoff-${club.id}`,
    }),
  },
]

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

async function runJob(job: Job): Promise<{ sent: number; skipped: number; matches: number }> {
  const out = { sent: 0, skipped: 0, matches: 0 }
  const now = Date.now()

  const { data: matches, error } = await supabaseAdmin
    .from('matches')
    .select('id, match_date, home_club_id, away_club_id')
    .eq('status', 'scheduled')
    .gt('match_date', new Date(now + job.from * 60000).toISOString())
    .lte('match_date', new Date(now + job.until * 60000).toISOString())

  if (error || !matches || matches.length === 0) return out
  out.matches = matches.length

  const clubIds = [
    ...new Set(matches.flatMap((m) => [m.home_club_id, m.away_club_id] as string[])),
  ]

  // EVERY club, not only the managed ones: an AI club still has a name, and
  // most matches are against one. Reading only human clubs left the opponent
  // blank in nearly every message (chat 42).
  const { data: clubRows } = await supabaseAdmin
    .from('clubs')
    .select('id, name, claimed_by')
    .in('id', clubIds)

  const clubs = (clubRows ?? []) as Club[]
  const named = new Map(clubs.map((c) => [String(c.id), c]))
  const managed = clubs.filter((c) => c.claimed_by)
  if (managed.length === 0) return out

  /**
   * WHO CAN ACTUALLY BE TOLD.
   *
   * The claim used to be made before anyone asked whether there was a device
   * to send to, so a manager who had never turned reminders on had his
   * reminder claimed and thrown away -- and the claim is permanent, so he
   * could never be told about that match again. Ten went that way on the
   * first afternoon, before a single device had subscribed.
   *
   * This is a plain read and not a guard: the INSERT below is still what makes
   * a reminder exclusive. All it does is stop claims being spent on managers
   * who cannot receive them.
   */
  const { data: devices } = await supabaseAdmin
    .from('push_subscriptions')
    .select('manager_id')
    .in('manager_id', [...new Set(managed.map((c) => String(c.claimed_by)))])
    .is('failed_at', null)

  const reachable = new Set((devices ?? []).map((d) => String(d.manager_id)))
  if (reachable.size === 0) return out

  let spoken = new Set<string>()
  if (job.skipIfTalked) {
    const { data: talks } = await supabaseAdmin
      .from('team_talks')
      .select('match_id, club_id')
      .in(
        'match_id',
        matches.map((m) => m.id as string),
      )
    spoken = new Set((talks ?? []).map((t) => `${t.match_id}:${t.club_id}`))
  }

  for (const match of matches) {
    for (const clubId of [match.home_club_id, match.away_club_id] as string[]) {
      const club = named.get(String(clubId))
      if (!club?.claimed_by) continue
      if (!reachable.has(String(club.claimed_by))) {
        out.skipped++
        continue
      }
      if (job.skipIfTalked && spoken.has(`${match.id}:${clubId}`)) {
        out.skipped++
        continue
      }

      const opponentId = clubId === match.home_club_id ? match.away_club_id : match.home_club_id
      const opponent = named.get(String(opponentId))?.name ?? 'their opponent'

      // THE GUARD. Claim it before sending; if the row is already there this
      // run loses the race and sends nothing.
      const { error: claimErr } = await supabaseAdmin
        .from('push_sent')
        .insert({ match_id: match.id, club_id: clubId, kind: job.kind })

      if (claimErr) {
        out.skipped++
        continue
      }

      const result = await pushToManagers(
        [String(club.claimed_by)],
        job.message(club, opponent, watTime(match.match_date as string) + ' WAT'),
      )
      out.sent += result.sent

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
          .eq('kind', job.kind)
        out.skipped++
      }
    }
  }

  return out
}

async function run() {
  if (!pushConfigured) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'No VAPID keys set.' })
  }

  const byKind: Record<string, { sent: number; skipped: number; matches: number }> = {}
  let sent = 0
  for (const job of JOBS) {
    const result = await runJob(job)
    byKind[job.kind] = result
    sent += result.sent
  }

  return NextResponse.json({ ok: true, sent, byKind })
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
