/**
 * Tactix FM — whether a league fixture may kick off yet
 *
 * ONE CHECK, BOTH DOORS. A fixture is started by the scheduler
 * (/api/simulate-due) and by the Play button (/api/play), and both go
 * through lib/playMatch.ts. This check is called inside playMatch, before
 * the fixture is claimed, so neither route can get past it and no third
 * caller added later can either.
 *
 * WHAT IT IS FOR (approved by Ola, 12 November). A suspension is imposed
 * from a COMPLETED match. Until a match is completed and has been through
 * discipline, the game does not know who is suspended -- and a side picked
 * in that gap can contain a man who was sent off in the earlier match.
 *
 * The four holes this closes are the four I reported:
 *
 *   1. AN EARLIER MATCH STILL BEING PLAYED. Its cards are already in the
 *      commentary -- the engine plays the whole match at kickoff and the
 *      result is revealed over the following minutes -- but nothing has
 *      imposed them, and full_time_at is a placeholder a week ahead until
 *      the whistle is reached. A stuck reveal used to mean the next
 *      kickoff, two hours later, could field a man who had been sent off.
 *   2. THE 50-MATCH BACKLOG LIMIT. apply_due_discipline does fifty matches
 *      a call, oldest first. More outstanding than that and the rest waited
 *      while kickoffs went ahead.
 *   3. A DISCIPLINE PASS THAT FAILED. It is deliberately not allowed to
 *      fail the run -- a league that stops moving is worse -- so a run
 *      whose pass errored used to kick off anyway.
 *   4. /api/play. The Play button calls playMatch directly and has no
 *      discipline pass of its own.
 *
 * 2, 3 and 4 are all the same question once it is asked of the DATABASE
 * rather than of the pass: has every earlier league match of these two
 * clubs been through discipline? That is one query, it cannot be fooled by
 * a cap or a swallowed error, and it is true of both routes at once.
 *
 * WHAT IT DOES NOT DO. It does not impose discipline early, and it does not
 * reveal anything: the reason names the club and says an earlier match is
 * still being played or still being settled, never a card, a score or a
 * player. It does not touch a FRIENDLY, which neither generates nor serves
 * a suspension and so has nothing to wait for. And it holds one fixture,
 * not the round: every other club plays on.
 *
 * A HELD FIXTURE IS LEFT SCHEDULED. The check runs before the claim, so
 * nothing is half-started and the next tick finds the fixture exactly as it
 * was. When the blocker clears it kicks off once, because the claim that
 * follows is still `status = 'scheduled'` guarded.
 */
import { supabaseAdmin } from './supabaseAdmin'

export type HoldCode =
  /** a league match of one of these clubs has not finished being played */
  | 'EARLIER_MATCH_LIVE'
  /** an earlier league result of theirs has not been through discipline */
  | 'DISCIPLINE_OUTSTANDING'
  /** the check itself could not be made, so the fixture waits rather than
   *  kicking off on an unanswered question */
  | 'CANNOT_CHECK'
  /**
   * ANOTHER RUN IS ALREADY STARTING IT. Not a hold the gate decides: it is
   * what the claim says when two runs reach the same fixture together, and
   * it belongs here rather than in the failures.
   *
   * Two overlapping ticks are ordinary -- the scheduler runs every minute
   * and a run may take most of one -- and recovery is when they are most
   * likely to collide, because a fixture that has been waiting becomes due
   * to both of them at the same moment. The claim decides it correctly and
   * the fixture starts exactly once; the run that lost had nothing go
   * wrong, so reporting it as a failed match -- and alerting Ola about it
   * -- was telling him about the scheduler working.
   */
  | 'ANOTHER_RUN_HAS_IT'

/**
 * THIS FIXTURE IS WAITING, NOT FAILING.
 *
 * A separate type from MatchError for the same reason CannotFieldSide is
 * one: the scheduler has to tell the three apart. A fault is retried and
 * alerted, a side too thin is resolved as a walkover, and this one is
 * simply left alone and tried again -- it is not a fault, nothing is
 * wrong with the fixture, and it needs no alert the first time it happens.
 */
export class KickoffHeld extends Error {
  constructor(
    public readonly code: HoldCode,
    /** the fixture that is waiting */
    public readonly matchId: string,
    /** the match it is waiting for, where there is one */
    public readonly blockingMatchId: string | null,
    message: string,
  ) {
    super(message)
    this.name = 'KickoffHeld'
  }
}

/** the little of a fixture this needs to know */
export interface GatedFixture {
  id: string
  league_id: string | null
  match_date: string | null
  home_club_id: string
  away_club_id: string
}

/** a club's name for the reason, falling back to its id rather than failing */
async function nameOf(clubId: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from('clubs').select('name').eq('id', clubId).maybeSingle()
  return (data?.name as string | undefined) ?? clubId
}

/**
 * Null if this fixture may kick off, or the hold that stops it.
 *
 * A friendly is never held: it cannot impose a ban and cannot serve one, so
 * there is nothing about it that an earlier match could change.
 */
export async function whyKickoffWaits(m: GatedFixture): Promise<KickoffHeld | null> {
  if (!m.league_id) return null

  const mine = new Set([m.home_club_id, m.away_club_id])
  const ours = (r: { home_club_id: string | null; away_club_id: string | null }) =>
    (r.home_club_id !== null && mine.has(r.home_club_id))
    || (r.away_club_id !== null && mine.has(r.away_club_id))
  const theirClub = (r: { home_club_id: string | null; away_club_id: string | null }) =>
    (r.home_club_id !== null && mine.has(r.home_club_id)) ? r.home_club_id : r.away_club_id!

  /**
   * 1. STILL BEING PLAYED. No date filter: a club cannot be in two matches
   * at once, so any unfinished league match of theirs is one this fixture
   * has to wait for, whatever its kickoff time says. 'in_progress' is the
   * moment between the claim and the save, which is just as unfinished.
   */
  const live = await supabaseAdmin
    .from('matches')
    .select('id, status, home_club_id, away_club_id')
    .not('league_id', 'is', null)
    .in('status', ['live', 'in_progress'])
    .neq('id', m.id)
    .limit(60)

  if (live.error) {
    return new KickoffHeld('CANNOT_CHECK', m.id, null,
      'The game could not check whether either club has an earlier match'
      + ' outstanding, so this fixture is waiting. It will be tried again.')
  }

  const unfinished = (live.data ?? []).find(ours)
  if (unfinished) {
    const club = await nameOf(theirClub(unfinished))
    return new KickoffHeld('EARLIER_MATCH_LIVE', m.id, unfinished.id as string,
      `${club}'s earlier match is still being played. This fixture will kick`
      + ' off as soon as that one has finished.')
  }

  /**
   * 2. COMPLETED BUT NOT YET DISCIPLINED. This is the cap, the swallowed
   * error and the Play button all at once: it asks the database what is
   * outstanding rather than trusting the pass that was supposed to clear
   * it. A friendly is excluded by the league_id filter, which matters --
   * a friendly is never disciplined, so counting one here would hold the
   * fixture for ever.
   */
  const cutoff = m.match_date ?? new Date().toISOString()
  const owing = await supabaseAdmin
    .from('matches')
    .select('id, home_club_id, away_club_id')
    .not('league_id', 'is', null)
    .eq('status', 'completed')
    .eq('discipline_applied', false)
    .lte('match_date', cutoff)
    .neq('id', m.id)
    .limit(60)

  if (owing.error) {
    return new KickoffHeld('CANNOT_CHECK', m.id, null,
      'The game could not check whether either club has an earlier result'
      + ' still being settled, so this fixture is waiting. It will be tried'
      + ' again.')
  }

  const unsettled = (owing.data ?? []).find(ours)
  if (unsettled) {
    const club = await nameOf(theirClub(unsettled))
    return new KickoffHeld('DISCIPLINE_OUTSTANDING', m.id, unsettled.id as string,
      `An earlier result of ${club} is still being settled. This fixture will`
      + ' kick off as soon as that is done.')
  }

  return null
}
