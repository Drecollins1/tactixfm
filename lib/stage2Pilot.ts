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

/** events with no team have no football in them: whistles, atmosphere */
const needsAccount = (e: { team?: string | null }) => e.team !== null && e.team !== undefined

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
  managerId: string
  matchId: string
  /** the viewer asked for it: ?stage2=1 */
  asked: boolean
  /** matches.engine_state, exactly as read */
  engineState: unknown
  /** the events the route has already decided this viewer may see */
  revealed: MatchEvent[]
  /** process.env.ALERT_MANAGER_ID */
  owner: string | undefined
  /** process.env.STAGE2_MATCH_ID */
  fixture: string | undefined
}

export function stage2Pilot(input: PilotInput): PilotResult {
  const { managerId, matchId, asked, engineState, revealed, owner, fixture } = input
  const off = (why: string): PilotResult => ({ events: revealed, stage2: false, why })

  if (!owner) return off('no authorised manager is configured')
  if (!fixture) return off('no pilot fixture is configured')
  if (!asked) return off('the viewer did not ask for it')
  if (managerId !== owner) return off('not the authorised manager')
  if (matchId !== fixture) return off('not the pilot fixture')

  const stored = (engineState as { events?: unknown } | null)?.events
  if (!Array.isArray(stored)) return off('the match has no engine state to read accounts from')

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
   * ALL OR NOTHING, so the picture cannot change halfway through a
   * match. If a single event that ought to have an account is missing
   * one -- an older fixture, a half simulated before the narrative
   * layer shipped -- the whole response falls back, and it keeps
   * falling back on every later poll too, because the missing event is
   * still in the revealed set. The renderer therefore never switches
   * mid-match: it is on from the first poll or off for the whole game.
   */
  const out: MatchEvent[] = []
  for (const ev of revealed) {
    if (!needsAccount(ev)) { out.push(ev); continue }
    const q = queues.get(keyOf(ev as unknown as Record<string, unknown>))
    const match = q && q.length ? q.shift() : undefined
    if (!match) return off(`no stored event matches ${keyOf(ev as unknown as Record<string, unknown>)}`)
    if (!match.sequence) return off(`the account is missing for ${keyOf(ev as unknown as Record<string, unknown>)}`)
    out.push({ ...ev, sequence: match.sequence } as MatchEvent)
  }

  return { events: out, stage2: true, why: 'on' }
}

/** did the viewer ask for it, in the URL the page was opened with? */
export const askedForStage2 = (url: URL) => url.searchParams.get('stage2') === '1'
