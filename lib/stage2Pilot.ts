/**
 * Tactix FM — the Stage 2 pilot gate
 *
 * One fixture, one viewer, one request at a time. Stage 2's renderer is
 * finished and approved, and the season is already running, so it is
 * shown to exactly one authorised manager watching exactly one named
 * match who has explicitly asked for it. Everybody else gets the pitch
 * they have always had, byte for byte.
 *
 * WHY THERE IS NO STORAGE CHANGE HERE. The accounts already exist. The
 * engine writes them into engine_state.events when it simulates the
 * match -- withoutAccounts() was only ever applied to the `commentary`
 * column, never to engine_state -- so 749 of 808 events in the ten most
 * recent completed matches already carry one, and the other 59 are
 * whistles and atmosphere that never had football in them. Nothing new
 * is stored, nothing new is written, and no migration is needed. The
 * accounts are read back out of a column the API already selects.
 *
 * WHAT THIS CANNOT LEAK. The accounts are attached AFTER the route has
 * filtered the events down to the minutes a manager is allowed to see.
 * A future event is not in the array to be decorated, so no coordinate
 * for it can be returned early. And the attaching happens only when all
 * four gates agree, so an unauthorised viewer's payload is unchanged.
 */

import type { MatchEvent } from './engine/types'

/**
 * Which events ought to carry an account.
 *
 * Events with no team have no football in them -- whistles, atmosphere.
 * And so do these two, which DO carry a team and still have nothing to
 * draw: a manager changing his shape or making a substitution. The
 * engine never narrates them, because the live engine injects them when
 * the manager acts rather than producing them in simulateMatch's
 * narration loop, and PitchStage has always shown them as the ticker
 * cards sliding in at the bottom, never as football.
 *
 * Found the hard way, in the pilot fixture itself: a single `tactic`
 * event at the 49th minute -- "Da Newbreed FC switch to balanced" --
 * left the stored narrative at 89 of 90 and the gate, correctly by its
 * own rule, refused the whole match. Everything else was accounted:
 * 17 attacks, 16 corners, 15 missed shots, 14 saves, every goal.
 */
const NO_FOOTBALL = new Set(['tactic', 'substitution'])
const needsAccount = (e: { team?: string | null; type?: unknown }) =>
  e.team !== null && e.team !== undefined && !NO_FOOTBALL.has(String(e.type))

/**
 * Identity, not index.
 *
 * The revealed events are a prefix of the stored ones today, so lining
 * them up by position would work -- until the day the route filters
 * something else out and every account silently shifts by one, which is
 * the kind of fault that looks like the renderer going mad. So each
 * event is matched on what it IS. Duplicates within a minute are served
 * in order from a queue, so two identical events do not fight over one
 * account.
 */
const keyOf = (e: { minute?: unknown; type?: unknown; team?: unknown; player?: unknown }) =>
  `${String(e.minute)}|${String(e.type)}|${String(e.team)}|${String(e.player ?? '')}`

export type PilotResult = {
  /** the events to send: the same ones in, with accounts attached when on */
  events: MatchEvent[]
  /** the server's answer, which the page obeys rather than the URL */
  stage2: boolean
  /** why it is off, for a log line and for the tests to assert on */
  why: string
}

export type PilotInput = {
  /** matches.engine_state, exactly as read */
  engineState: unknown
  /** the events the route has already decided this viewer may see */
  revealed: MatchEvent[]
  /**
   * a match still being played. A live page polls every two seconds and
   * only ever plays towards the newest moment, so only the newest few
   * need their accounts. A finished match is being replayed from the
   * start, so it needs all of them.
   */
  live: boolean
}

/**
 * HOW MANY ACCOUNTS A LIVE PAGE ACTUALLY NEEDS.
 *
 * PitchStage plays `next` -- one moment. Everything older is in the
 * commentary list and will never be drawn again unless the manager
 * replays the finished match, which refetches anyway. Sending the whole
 * array every two seconds would take /api/match from about 10 KB to
 * about 90 KB by full time: roughly 8 MB a match instead of 0.9 MB,
 * on phones, on mobile data. Three is one for the moment being played
 * and two of slack for a poll that arrives late or out of order.
 */
const KEEP_LIVE = 3

export function stage2Pilot(input: PilotInput): PilotResult {
  const { engineState, revealed, live } = input
  const off = (why: string): PilotResult => ({ events: revealed, stage2: false, why })

  const state = engineState as { events?: unknown; fromMinute?: unknown } | null
  const stored = state?.events
  if (!Array.isArray(stored)) return off('the match has no engine state to read accounts from')

  /**
   * A LIVE MATCH IS WRITTEN IN CHUNKS, AND THAT IS FINE (chat 45).
   *
   * This used to demand fromMinute 999 -- the whole match on disk --
   * because thirty COMPLETED matches all carried 999 and I read that as
   * "competitive fixtures are written in one go at kick-off". They are
   * not. 999 is simply the value a finished match ends on; a live one
   * is written a few minutes at a time. The guard therefore held Stage 2
   * off for the entire pilot fixture -- fromMinute 5, 28, 49, 61, 91 --
   * and Ola watched the old renderer for ninety minutes, jumping exactly
   * as it always has, while the work to replace it sat behind a
   * condition that could not become true until the whistle.
   *
   * The completeness check below is the one that matters, and it runs
   * against everything stored so far on EVERY poll, so a chunk arriving
   * without accounts still refuses the match rather than rendering half
   * of it. Measured through that same fixture as it played: every chunk
   * was fully narrated on arrival -- 5/5, 28/28, 47/47, 88/88 -- and the
   * single gap in ninety-five events was a `tactic` card, which is not
   * football and is now classified as such.
   */

  /**
   * AND THE WHOLE STORED NARRATIVE MUST BE THERE, not merely the part
   * revealed so far (chat 45).
   *
   * Checking only the revealed events was wrong, and Ola caught it: a
   * match narrated for its first half and not its second ran Stage 2
   * until the 45th minute and fell back at the 60th -- exactly the
   * mid-match switch the all-or-nothing rule was meant to prevent. The
   * revealed set is a growing window, so a gap further on is invisible
   * until the window reaches it. Eligibility is therefore decided once,
   * against every event the engine stored, and the answer is the same at
   * every poll from kick-off to full time.
   */
  for (const e of stored as { team?: string | null; sequence?: unknown }[]) {
    if (!e || typeof e !== 'object') return off('the stored events are malformed')
    if (!needsAccount(e)) continue
    if (!e.sequence) return off(`the stored narrative is incomplete at ${keyOf(e as Record<string, unknown>)}`)
  }

  // a queue per identity, so duplicates in one minute keep their order
  const queues = new Map<string, { sequence?: unknown }[]>()
  for (const e of stored as { sequence?: unknown }[]) {
    if (!e || typeof e !== 'object') continue
    const k = keyOf(e as Record<string, unknown>)
    const q = queues.get(k)
    if (q) q.push(e)
    else queues.set(k, [e])
  }

  /**
   * ATTACHING, now that eligibility is already settled above.
   *
   * Every revealed event that needs an account is certain to have one --
   * the whole stored narrative was checked a moment ago -- so the two
   * refusals here are about IDENTITY, not completeness: a revealed event
   * with no stored twin, or a twin that somehow lost its account between
   * the two loops. Both would mean the arrays have diverged, which is
   * worth refusing rather than rendering something arbitrary.
   */
  // on a live page only the newest few are ever drawn; see KEEP_LIVE
  const from = live ? Math.max(0, revealed.length - KEEP_LIVE) : 0

  const out: MatchEvent[] = []
  for (let i = 0; i < revealed.length; i++) {
    const ev = revealed[i]
    if (!needsAccount(ev)) { out.push(ev); continue }
    const q = queues.get(keyOf(ev as unknown as Record<string, unknown>))
    const match = q && q.length ? q.shift() : undefined
    if (!match) return off(`no stored event matches ${keyOf(ev as unknown as Record<string, unknown>)}`)
    if (!match.sequence) return off(`the account is missing for ${keyOf(ev as unknown as Record<string, unknown>)}`)
    // the queue is still consumed for every event, so identities stay aligned;
    // only the coordinates of the older ones are left behind
    out.push(i >= from ? ({ ...ev, sequence: match.sequence } as MatchEvent) : ev)
  }

  /**
   * AND THE FOOTBALL BETWEEN THE MOMENTS (chat 45).
   *
   * narrateIdle writes a passage for each minute the engine left empty --
   * 38% of them. withoutAccounts keeps those out of the commentary column
   * on purpose, so the ticker and the old renderer never see one; they
   * exist in engine_state alone. Which means `revealed`, built from the
   * commentary, has no idea they are there, and they have to be put back
   * for the pitch.
   *
   * Spliced by minute, never past the horizon the viewer has reached: the
   * newest revealed minute. A filler passage for the 63rd is football the
   * 63rd minute is allowed to show, and no more.
   *
   * Trimmed on a live page the same way the real ones are, by its own
   * count, so the payload does not grow with the match.
   */
  const horizon = revealed.length
    ? Math.max(...revealed.map((e) => Number(e.minute)))
    : -1
  const fill = (stored as MatchEvent[]).filter(
    (e) => e && (e as { filler?: boolean }).filler && e.sequence && Number(e.minute) <= horizon,
  )
  if (fill.length === 0) return { events: out, stage2: true, why: 'on' }

  const fillFrom = live ? Math.max(0, fill.length - KEEP_LIVE) : 0
  const merged: MatchEvent[] = []
  let f = 0
  for (const ev of out) {
    while (f < fill.length && Number(fill[f].minute) < Number(ev.minute)) {
      merged.push(f >= fillFrom ? fill[f] : ({ ...fill[f], sequence: undefined } as MatchEvent))
      f++
    }
    merged.push(ev)
  }
  while (f < fill.length) {
    merged.push(f >= fillFrom ? fill[f] : ({ ...fill[f], sequence: undefined } as MatchEvent))
    f++
  }

  return { events: merged, stage2: true, why: 'on' }
}
