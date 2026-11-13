/**
 * Tactix FM — Play the matches that are due
 *
 * GET  /api/simulate-due   -- called by Vercel's scheduler (every minute)
 * POST /api/simulate-due   -- called by hand (catch-up.js, curl)
 *   header: Authorization: Bearer <CRON_SECRET>
 *   body (POST only): { limit?: number, leagueId?: string }
 *
 * Each run does three jobs:
 *   0. PUT BACK the XI each manager picked before kickoff, on matches that
 *      have just ended (substitutions last for one match only).
 *   1. FINISH every live match whose full time has passed: mark it completed
 *      and add its points to the table (finish_matches(), one database call).
 *   2. KICK OFF every scheduled match whose kickoff has passed, oldest first.
 *      Each is played by the engine and saved as LIVE; the match page then
 *      reveals it in real time (1 match minute = 5 seconds).
 *
 * Matches are played ONE AT A TIME on purpose. The engine call is the slow
 * part, and a steady one-at-a-time pace keeps each run inside its time limit.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { alertOwner } from '../../../lib/alert'
import { playMatch, finishDueMatches, CannotFieldSide } from '../../../lib/playMatch'
import { KickoffHeld } from '../../../lib/kickoffGate'
import type { ForfeitSide } from '../../../lib/forfeit'
import { keepMoving, readLive, LIVE_FIELDS, type MatchRow } from '../../../lib/liveMatch'
import { supabaseAdmin as db } from '../../../lib/supabaseAdmin'
import { latestFriendlyKickoff } from '../../../lib/seasonGate'
import { giveSquad } from '../../../lib/giveSquad'
import { shapeFor } from '../../../lib/lineup'

// Allow up to 60 seconds. The engine on Render sleeps when idle, and the
// first match after it wakes takes 12-15 seconds.
export const maxDuration = 60

const DEFAULT_LIMIT = 5
const MAX_LIMIT = 20

// Stop STARTING new matches after this long, so a slow match cannot run past
// maxDuration and be cut off halfway. Anything left is picked up next run.
const TIME_BUDGET_MS = 40_000

/** Returns an error response if the secret is missing or wrong, else null. */
function checkSecret(request: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET

  if (!secret) {
    return NextResponse.json(
      { ok: false, error: 'CRON_SECRET is not set on the server.' },
      { status: 500 },
    )
  }

  const header = request.headers.get('authorization') ?? ''
  const given = header.toLowerCase().startsWith('bearer ')
    ? header.slice(7).trim()
    : ''

  if (given !== secret) {
    return NextResponse.json({ ok: false, error: 'Not allowed.' }, { status: 401 })
  }

  return null
}

// Vercel's scheduler knocks with GET and sends CRON_SECRET automatically.
export async function GET(request: Request) {
  const denied = checkSecret(request)
  if (denied) return denied
  return run(MAX_LIMIT, null)
}

export async function POST(request: Request) {
  const denied = checkSecret(request)
  if (denied) return denied

  const body = await request.json().catch(() => null)
  const limit = Math.min(
    Math.max(Number(body?.limit) || DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  )
  const leagueId = body?.leagueId ? String(body.leagueId) : null

  return run(limit, leagueId)
}

/**
 * How many sides of a fixture have an eleven recorded, and so are sides
 * restore_lineups is expected to put back. Normally two.
 */
function sidesWithASheet(lineup: unknown): number {
  if (lineup === null || typeof lineup !== 'object') return 0
  let n = 0
  for (const side of ['home', 'away'] as const) {
    const xi = (lineup as Record<string, { xi?: unknown }>)[side]?.xi
    if (Array.isArray(xi) && xi.length > 0) n++
  }
  return n
}

/**
 * Undo this match's substitutions on every live match that has just ended, and
 * put the day's work into the players' legs (chat 40).
 *
 * The order matters. Substitutions are undone FIRST, so the eleven that tire
 * are the eleven the manager picked -- the side he is responsible for and the
 * one his squad page shows him. A substitute who came on for the last ten
 * minutes does not go down as having played the match.
 *
 * apply_match_fatigue refuses to run twice on the same match, so a second pass
 * of the scheduler cannot tire a squad twice.
 *
 * ---------------------------------------------------------------------------
 * 101: THIS STEP IS NOW A PREREQUISITE OF COMPLETION, NOT A COURTESY.
 *
 * Four completed fixtures on production have `fatigue_applied = false` and
 * never will be fatigued. The cause is reproduced in sim/fatigue-clock-gap.ts:
 * this function reads the clock, `finish_matches` reads it again a moment
 * later, and a match whose full time falls between the two is completed --
 * `status = 'completed', stats_applied = true`, one statement -- having never
 * been fatigued. After that it matches neither selector, so no later tick can
 * find it. The two reads are not even on the same clock: this one is the
 * runtime's, the other the database's.
 *
 * 101 adds `and fatigue_applied = true` to finish_matches, so a fixture
 * cannot be completed until its played minutes have been applied. That makes
 * THIS function the thing that lets a match finish, and three things follow:
 *
 *   1. It must reach every fixture finish_matches would otherwise complete,
 *      including one whose full_time_at is NULL. `.lte()` excludes NULL, so
 *      that case was invisible here and completed there -- the same loss by a
 *      second route. Asked as two queries rather than one `.or()` string
 *      because these filters are exactly what sim/fatigue-clock-gap.ts models.
 *
 *   2. A fixture whose work did not succeed must NOT be left for
 *      finish_matches to complete anyway. Both results are now read. They
 *      were discarded, and supabase-js returns an error as { error } rather
 *      than throwing, so a call that failed looked exactly like one that was
 *      never made.
 *
 *   3. restore_lineups REPORTS A COUNT, and that count matters. It restores
 *      a side only when the recorded eleven are all still at the club and the
 *      snapshot is well formed; otherwise it skips that side, returns
 *      normally, and the squad stands as it is. A skipped side means the men
 *      about to be tired and credited with an appearance are whoever is in
 *      the XI now -- which is why `error === null` is not the test. The test
 *      is that it put back every side that has an eleven recorded.
 *
 * A fixture that fails any of this stays live and is retried on the next
 * tick. That is safe to do, and not by assumption: while a match is live,
 * `complete_offer` refuses a transfer involving either club (050),
 * `replace_squad` refuses outright (084), and `whyKickoffWaits` holds that
 * club's next fixture at EARLIER_MATCH_LIVE -- so no other fixture can move
 * these players either. `set_lineup` has NO such guard and a manager may
 * re-pick while the fixture waits, which is exactly what restore_lineups
 * undoes immediately before the fatigue call, and why point 3 is enforced.
 *
 * The cost is real and is deliberately visible: a fixture that can never be
 * fatigued now stays live instead of quietly completing without its
 * statistics, and that holds up its clubs' next fixture. Blocked ids are
 * returned so run() can say so out loud.
 */
async function restoreFinished(): Promise<{ blocked: string[]; done: number }> {
  const cutoff = new Date().toISOString()
  const blocked: string[] = []
  let done = 0

  /* every fixture finish_matches could complete: full time passed, or none
     recorded at all. Two queries, because `.lte()` does not match NULL. */
  const due = await db
    .from('matches')
    .select('id, lineup_before')
    .eq('status', 'live')
    .eq('stats_applied', false)
    .lte('full_time_at', cutoff)
    .limit(20)
  const never = await db
    .from('matches')
    .select('id, lineup_before')
    .eq('status', 'live')
    .eq('stats_applied', false)
    .is('full_time_at', null)
    .limit(20)

  if (due.error) console.error('restoreFinished: due', due.error.message)
  if (never.error) console.error('restoreFinished: null full_time_at', never.error.message)

  const seen = new Set<string>()
  const rows = [...(due.data ?? []), ...(never.data ?? [])]
    .filter((r) => (seen.has(String(r.id)) ? false : (seen.add(String(r.id)), true)))

  for (const row of rows) {
    const id = String(row.id)

    const sides = sidesWithASheet(row.lineup_before)
    if (sides > 0) {
      const { data: restored, error } = await db.rpc('restore_lineups', { p_match: id })
      if (error) {
        console.error('restore_lineups failed', id, error.message)
        blocked.push(id)
        continue
      }
      if (Number(restored) < sides) {
        /* a stale snapshot: the eleven are not all at the club any more, or
           the snapshot is malformed. Tiring whoever is in the XI now would
           credit the wrong men, so this fixture waits. */
        console.error('restore_lineups put back', Number(restored), 'of', sides,
          'side(s)', id)
        blocked.push(id)
        continue
      }
    }

    const { error } = await db.rpc('apply_match_fatigue', { p_match: id })
    if (error) {
      console.error('apply_match_fatigue failed', id, error.message)
      blocked.push(id)
      continue
    }
    done++
  }

  return { blocked, done }
}

/**
 * PLAY ON EVERY LIVE MATCH (chat 42). A match is now played as the clock runs,
 * a few minutes at a time whenever anyone looks at it. This is the tick that
 * moves the ones nobody is watching -- without it they would never reach full
 * time -- and that ends a pause whose manager closed the page.
 *
 * Five at a time, inside the run's time budget. Anything left is picked up a
 * minute later, and a match that is behind simply plays more minutes at once
 * (measured: same football either way).
 */
async function moveLive(started: number) {
  const { data, error } = await db
    .from('matches')
    .select(LIVE_FIELDS)
    .eq('status', 'live')
    .eq('stats_applied', false)
    .limit(200)
  if (error) throw new Error(`Could not find live matches: ${error.message}`)

  const rows = (data ?? []) as unknown as MatchRow[]
  let moved = 0
  const failed: { matchId: string; error: string }[] = []
  for (let i = 0; i < rows.length; i += 5) {
    if (Date.now() - started > TIME_BUDGET_MS / 2) break
    await Promise.all(
      rows.slice(i, i + 5).map(async (row) => {
        try {
          let m: MatchRow | null = row
          for (let n = 0; n < 2 && m; n++) {
            if (!(await keepMoving(m))) break
            moved++
            m = await readLive(m.id)
          }
        } catch (err) {
          failed.push({ matchId: row.id, error: err instanceof Error ? err.message : 'Unknown error' })
        }
      }),
    )
  }
  return { moved, failed }
}

/**
 * Put out a legal side for anyone with an injured player still in his XI
 * (chat 40).
 *
 * TWO MINUTES BEFORE KICKOFF, so the manager has had every chance to sort it
 * himself and still sees the corrected side before it plays rather than
 * finding out afterwards. An injury is recorded at full time, so he usually
 * has two hours.
 *
 * Run again for matches that are already due, as a backstop: this scheduler
 * runs once a minute, and a slow or skipped run must not put an injured player
 * on the pitch. cover_injuries changes nothing when there is nothing to change.
 */
/**
 * THE SQUAD A NEW MANAGER HAS NOT BEEN GIVEN YET (chat 59).
 *
 * Setup gives a manager his squad in the same request that names his club,
 * so this finds nobody on almost every tick. It exists for the two ways
 * that can fail to happen:
 *
 *   - his club was in the middle of a match. replace_squad refuses to
 *     delete men who are on the pitch, so the squad waits for the whistle.
 *     That is a few minutes, and this runs every minute.
 *   - the squad write itself failed after the club was named. The club is
 *     his either way; this finishes the job on the next pass.
 *
 * A club is waiting when it is claimed, named, and has no squad_selected_at.
 * replace_squad claims that stamp itself, so a club can only be given one
 * squad however many times this runs.
 *
 * NOBODY ELSE IS TOUCHED. An established manager has squad_selected_at set
 * and is invisible to this query, so no existing squad, eleven or tactic can
 * be rebuilt by it.
 */
async function giveWaitingSquads(): Promise<number> {
  const { data: waiting } = await db
    .from('clubs')
    .select('id, league_tier, selected_formation')
    .not('claimed_by', 'is', null)
    .not('setup_completed_at', 'is', null)
    .is('squad_selected_at', null)
    .limit(10)

  let given = 0
  for (const club of waiting ?? []) {
    try {
      const out = await giveSquad(db, club as { id: string; league_tier: string | null; selected_formation: string | null })
      if (out.state === 'given') given++
    } catch (err) {
      // one club that cannot be given a squad must not stop the league
      await alertOwner(
        'no-squad',
        'A new manager is waiting for a squad',
        `${(club as { id: string }).id}: ${err instanceof Error ? err.message : 'unknown error'}`,
      )
    }
  }
  return given
}

/**
 * AND TELL HIM (10 November 2026, Ola: his saved 3-5-2 lined up as a 4-4-2
 * and nothing on any screen said why).
 *
 * What happened to him, in order: apply_match_fatigue hurt two of his
 * midfielders at full time -- silently, by design, no event and no line of
 * commentary -- and two minutes before the next kickoff cover_injuries put
 * out a legal side. His bench held exactly one midfielder, so the first was
 * covered in kind and the second fell through the function's last resort,
 * "then anyone", to a right-back. His eleven then counted four at the back,
 * and shapeFor honours a chosen shape only when the men count to it, so the
 * engine played 4-4-2 and the dashboard told him his eleven made 4-4-2 --
 * both correct, and together they read as the game having lost his formation.
 *
 * cover_injuries has returned `changes` since migration 024 and this caller
 * has always thrown them away. Nothing about WHO comes in changes here: the
 * same man is chosen as before. He is simply told, once per fixture, which
 * is what 024's own promise -- "he still sees the corrected side before it
 * plays rather than finding out afterwards" -- needs to be true.
 */
/**
 * AND THE SAME FOR A SUSPENSION (chat 94).
 *
 * A ban nobody is told about is a formation that changed itself again. So
 * cover_suspensions' changes come through this same notice, with the reason
 * and the matches remaining, and so do the cases where nobody eligible was
 * left to come in -- a shortage a manager can act on next week is worth more
 * than a side that is quietly a man light.
 */
interface Cover {
  off?: string
  on?: string
  position?: string
  /** set by cover_suspensions only; absent means an injury */
  reason?: string | null
  matches?: number | null
}

interface Shortage {
  name?: string
  position?: string
  reason?: string | null
  matches?: number | null
}

/** "suspended for 3 more matches (straight red)" */
function banWords(c: { reason?: string | null; matches?: number | null }): string {
  const n = Number(c.matches ?? 0)
  const left = n > 0 ? `${n} more ${n === 1 ? 'match' : 'matches'}` : 'this match'
  const why = c.reason
    ? ` (${String(c.reason).replace(/-/g, ' ')})`
    : ''
  return `suspended for ${left}${why}`
}

async function tellHim(
  club: string,
  matchId: string,
  changes: Cover[],
  shortages: Shortage[] = [],
) {
  const names = changes
    .map((c) => c.reason === undefined
      ? `${c.off} is injured, so ${c.on} comes in`
      : `${c.off} is ${banWords(c)}, so ${c.on} comes in`)
    .join('. ')

  /* nobody eligible was left: he is told, and the suspended man still does
     not play. Release B's minimum-side enforcement is OFF, so the side goes
     out short rather than being forced up to eleven. */
  const short = shortages
    .map((s) => ` ${s.name} is ${banWords(s)} and your squad held nobody`
      + ` eligible to take his place, so you are a man short.`)
    .join('')

  /* and what it does to his shape, which is the part he cannot see */
  const [{ data: picked }, { data: xi }] = await Promise.all([
    db.from('clubs').select('selected_formation').eq('id', club).maybeSingle(),
    db.from('players').select('position, plays').eq('club_id', club).eq('squad_role', 'Starting XI'),
  ])
  const chosen = (picked?.selected_formation as string | null) ?? null
  const playing = shapeFor(
    (xi ?? []).map((p) => ({ position: String(p.position), plays: (p.plays as string | null) ?? null })),
    chosen,
  )
  const shape = chosen && playing !== chosen
    ? ` Your eleven now makes ${playing}, not the ${chosen} you picked, and ${playing} is what it will play.`
    : ''

  const { error } = await db.from('notifications').insert({
    club_id: club,
    kind: 'squad_covered',
    title: 'Your eleven changed',
    /* the shape line last, so it describes the side after every change --
       a cover and a shortage both move it */
    body: `${names ? `${names}.` : ''}${short}${shape}`.trim(),
    href: '/squad',
    /* one notice per fixture: the index drops a retry or a second tick */
    subject_id: matchId,
  })
  /**
   * 23505 is that index doing its job on an overlapping tick, and means the
   * manager has already been told. Anything else is a fault and is raised:
   * supabase-js RETURNS errors rather than throwing them, so a caller that
   * only wraps this in try/catch would never see one.
   */
  if (error && error.code !== '23505') {
    throw new Error(`${error.code ?? 'insert'}: ${error.message}`)
  }
}

async function coverInjuriesSoon() {
  const soon = new Date(Date.now() + 2 * 60 * 1000).toISOString()

  const { data } = await db
    .from('matches')
    .select('id, home_club_id, away_club_id, league_id, is_friendly, match_date')
    /* OLDEST FIRST, so the fixture a club is matched with below is the NEXT
       one it plays and not whichever row came back first. It decides
       whether that club's suspensions are covered, so it has to be the
       right fixture (chat 95). */
    .order('match_date', { ascending: true })
    .eq('status', 'scheduled')
    .lte('match_date', soon)
    .limit(20)

  /* the fixture each club is about to play, so a notice can be tied to it */
  const clubs = new Map<string, { matchId: string; league: boolean }>()
  for (const m of data ?? []) {
    const next = {
      matchId: m.id as string,
      /* A FRIENDLY SERVES AND IMPOSES NOTHING, so nobody is covered out of
         one: a league suspension keeps him out of league matches (chat 95,
         approved by Ola). Injuries are covered either way -- an injured man
         cannot play football of any kind. */
      league: m.league_id !== null && !m.is_friendly,
    }
    if (!clubs.has(m.home_club_id as string)) clubs.set(m.home_club_id as string, next)
    if (!clubs.has(m.away_club_id as string)) clubs.set(m.away_club_id as string, next)
  }

  /* who to tell: a computer club has no manager to read an inbox */
  const { data: owned } = await db
    .from('clubs').select('id, claimed_by').in('id', [...clubs.keys()])
  const human = new Set((owned ?? []).filter((c) => c.claimed_by).map((c) => String(c.id)))

  for (const [club, next] of clubs) {
    const { matchId, league } = next
    const { data: result } = await db.rpc('cover_injuries', { p_club: club })
    const changes = ((result ?? {}) as { changes?: Cover[] }).changes ?? []

    /**
     * AND THEN THE SUSPENSIONS (chat 94), in this order and not the other.
     *
     * cover_injuries can send on a substitute who is himself suspended -- it
     * has never heard of a ban -- so suspensions are covered second and
     * correct its result. It is not reached into: cover_injuries is one of
     * the three functions the 11 November 2026 audit recorded as materially
     * different between production and this repository, and a bench change
     * to it would carry the repository's text over differences nobody has
     * explained yet.
     *
     * This asks nothing about whether the manager is online. An absent
     * manager is the case it exists for.
     */
    const { data: banned, error: banErr } = league
      ? await db.rpc('cover_suspensions', { p_club: club })
      : { data: null, error: null }
    if (banErr) {
      /* a side must still take the field, but a ban that was not enforced is
         not something to swallow silently */
      console.error('could not cover suspensions:', banErr.message)
      await alertOwner('suspension-cover',
        'A suspended player could not be covered',
        `${club}: ${banErr.message}`)
    }
    const out = (banned ?? {}) as { changes?: Cover[]; shortages?: Shortage[] }
    /* reason is present on every suspension change, which is what tells the
       two kinds apart in the notice */
    const all = [...changes, ...(out.changes ?? []).map((c) => ({ ...c, reason: c.reason ?? null }))]
    const shortages = out.shortages ?? []

    if ((all.length === 0 && shortages.length === 0) || !human.has(club)) continue
    try {
      await tellHim(club, matchId, all, shortages)
    } catch (e) {
      /**
       * A notice is not worth failing the tick over -- the side has already
       * been covered and the match must kick off -- but it IS worth saying
       * so. A silent catch here hid the first version of this from its own
       * test: the insert was failing and every screen looked exactly as it
       * does when there was nothing to announce.
       */
      console.error('could not tell a manager his eleven changed:',
        e instanceof Error ? e.message : e)
    }
  }

  return clubs.size
}

/**
 * PUT A COMPUTER CLUB'S SIDE RIGHT BEFORE IT PLAYS (chat 42).
 *
 * Lusaka Warriors went out with ten men and no goalkeeper, so its match could
 * not kick off at all and sat past its hour while everyone else played. Three
 * other computer clubs were in the same state: two with ten men, one with two
 * keepers in the eleven.
 *
 * Rather than chase every path that can leave a hole -- ageing, retirement,
 * the computer clubs' own transfers, a substitution that was never put back --
 * the side is simply checked before it plays and repaired if it is wrong. An
 * AI club's eleven is nobody's choice, so there is nothing to overrule.
 *
 * HUMAN CLUBS ARE NEVER TOUCHED. A manager's eleven is his, even when it is a
 * poor one; cover_injuries is the only thing allowed to change it, and only
 * for an injury.
 *
 * Writes nothing when nothing is wrong, and the same run twice lands on the
 * same side, so two overlapping ticks cannot fight.
 */
async function repairAiLineups(): Promise<number> {
  const soon = new Date(Date.now() + 2 * 60 * 1000).toISOString()

  const { data: due } = await db
    .from('matches')
    .select('home_club_id, away_club_id')
    .eq('status', 'scheduled')
    .lte('match_date', soon)
    .limit(20)

  const ids = [
    ...new Set((due ?? []).flatMap((m) => [m.home_club_id, m.away_club_id] as string[])),
  ]
  if (ids.length === 0) return 0

  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').in('id', ids)
  const ai = (clubs ?? []).filter((c) => !c.claimed_by)
  if (ai.length === 0) return 0

  const { data: players } = await db
    .from('players')
    .select('id, club_id, position, squad_role, overall_rating')
    .in(
      'club_id',
      ai.map((c) => c.id),
    )

  let fixed = 0

  for (const club of ai) {
    const squad = (players ?? []).filter((p) => String(p.club_id) === String(club.id))
    const xi = squad.filter((p) => p.squad_role === 'Starting XI')
    const keepers = xi.filter((p) => p.position === 'GK').length
    if (xi.length === 11 && keepers === 1) continue

    const gks = squad
      .filter((p) => p.position === 'GK')
      .sort((a, b) => b.overall_rating - a.overall_rating)

    if (gks.length === 0) {
      // nothing can be done here: it needs a keeper bought or generated
      await alertOwner(
        'no-keeper',
        'A computer club has no goalkeeper',
        `${club.name} has no goalkeeper anywhere in its squad, so its matches cannot play.`,
      )
      continue
    }

    const out = squad
      .filter((p) => p.position !== 'GK')
      .sort((a, b) => b.overall_rating - a.overall_rating)

    const want = new Map<string, string>()
    for (const p of squad) want.set(String(p.id), 'Reserve')
    want.set(String(gks[0].id), 'Starting XI')
    for (const p of out.slice(0, 10)) want.set(String(p.id), 'Starting XI')
    if (gks[1]) want.set(String(gks[1].id), 'Bench')
    for (const p of out.slice(10, 16)) want.set(String(p.id), 'Bench')

    for (const p of squad) {
      const role = want.get(String(p.id))
      if (role && role !== p.squad_role) {
        await db.from('players').update({ squad_role: role }).eq('id', p.id)
      }
    }
    fixed++
  }

  return fixed
}

/**
 * A FIXTURE NOBODY COULD PLAY (chat 60).
 *
 * Today a club with too few players throws out of playMatch, the fixture
 * stays `scheduled`, and this cron picks it up again sixty seconds later --
 * for the rest of the season. Nothing in the game forfeits a match, so an
 * unplayable fixture stalls the league it is in and, on a Sunday, the
 * rollover waiting behind it.
 *
 * ONCE AND ONLY ONCE. resolve_forfeit's guard is the claiming UPDATE
 * itself:
 *
 *   update matches set status = 'completed', ... where id = $1
 *     and status in ('scheduled', 'pending')
 *
 * At READ COMMITTED that statement takes the row lock and re-checks its own
 * WHERE against the committed row, so of two overlapping ticks exactly one
 * matches and the loser returns claimed false. The league table moves in
 * the same transaction as the fixture, so neither can move without the
 * other.
 *
 * THE RETRIES BELOW ARE A COURTESY, NOT THE SAFETY NET. They cover a
 * dropped connection, nothing more. The real guarantee is that the function
 * is safe to call twice and the cron runs every minute: if all three
 * attempts fail, the fixture is still `scheduled` and the next tick resolves
 * it. `claimed: false` is a success -- it means somebody else got there
 * first, which is the outcome we wanted.
 */
async function resolveForfeit(
  matchId: string,
  side: ForfeitSide,
): Promise<{ claimed: boolean; side: ForfeitSide }> {
  let last = 'unknown error'

  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await db.rpc('resolve_forfeit', {
      p_match: matchId,
      p_side: side,
    })
    if (!error) {
      const out = (data ?? {}) as { claimed?: boolean }
      return { claimed: Boolean(out.claimed), side }
    }
    last = error.message
  }

  throw new Error(`Could not resolve the walkover: ${last}`)
}

/**
 * CARDS BECOME SUSPENSIONS WITHOUT ANYBODY ASKING (chat 94).
 *
 * Its own pass, found by its own query, exactly as the fatigue pass is. Not
 * folded into finish_matches, for two reasons: a tick that dies between
 * finishing a match and disciplining it would otherwise leave a match that
 * is never disciplined at all, and finish_matches carries the coin rates
 * that were recorded off production by hand -- it is the last function in
 * the game to rewrite for a reason that is not about league tables.
 *
 * OLDEST FIRST, inside the database, so bans are served and imposed in the
 * order the football was played. If a completion is processed late anyway,
 * each sanction's own date decides what it may serve (092) and the team
 * sheet decides whether it was a match he missed (093), so the count comes
 * out the same in any order.
 *
 * Never allowed to fail the run. A suspension that is a minute late is a
 * suspension; a league that stops moving is not.
 *
 * TWO LIMITS THAT ARE REPORTED AND NOT PAPERED OVER, both in part 7 of
 * CARDS-AND-SUSPENSIONS.md awaiting Ola's decision:
 *
 *   1. ONE CALL, 50 MATCHES. More than fifty completed matches outstanding
 *      -- about a day and a half of fixtures, so an outage -- and the
 *      oldest fifty are done here while the rest wait for the next call,
 *      with this run's kickoffs going ahead in between. Calling again
 *      while it reports a full fifty would close it.
 *   2. AN ERROR HERE DOES NOT STOP THE KICKOFFS below, which is the
 *      deliberate part above. The next tick retries.
 *
 * What this pass DOES guarantee is the ordering: it runs before
 * repairAiLineups, coverInjuriesSoon and every kickoff in this run, over
 * every completed-and-unapplied match and not only the ones this run
 * finished. A match still LIVE is a different matter -- see playMatch.
 */
async function applyDueDiscipline(): Promise<{ processed: number; waiting: boolean }> {
  try {
    const { data, error } = await db.rpc('apply_due_discipline', { p_max: 50 })
    if (error) throw new Error(error.message)
    const out = (data ?? {}) as { processed?: number; skipped?: string }
    /**
     * THE RELEASE IS MID-FLIGHT (098). A boundary has been drawn and the
     * application has not been confirmed live yet, so the pass is inert
     * on purpose: it is waiting for any fixture the OLD engine played in
     * the gap to be excluded first. It is not a failure and not an alert
     * -- but it must be visible in the reply, or a release left half
     * finished would look exactly like a quiet league.
     */
    return {
      processed: Number(out.processed ?? 0),
      waiting: out.skipped === 'AWAITING_APP_CONFIRMATION',
    }
  } catch (e) {
    console.error('could not apply discipline:', e instanceof Error ? e.message : e)
    await alertOwner('discipline',
      'Match discipline could not be applied',
      e instanceof Error ? e.message : 'unknown error')
    return { processed: 0, waiting: false }
  }
}

async function run(limit: number, leagueId: string | null) {
  const started = Date.now()

  try {
    // ---- 0. play on every live match up to the clock (chat 42) ------------
    const live = await moveLive(started)

    // ---- 1. finish live matches that have reached full time --------------
    // Put every squad back to the XI its manager picked before kickoff first:
    // substitutions made during a match last for that match only.
    const fatigue = await restoreFinished()
    let finished = await finishDueMatches()

    /**
     * A FIXTURE THAT CANNOT BE FATIGUED NO LONGER COMPLETES (101), so it is
     * held live until it can be -- and a hold that nobody is told about is
     * the silent loss this change exists to end, wearing different clothes.
     * It also keeps that club's next fixture waiting (EARLIER_MATCH_LIVE),
     * so it is worth a message the first time rather than the tenth.
     *
     * alertOwner rations its own sending, so this costs an upsert a minute
     * while something is wrong and nothing at all when nothing is.
     */
    if (fatigue.blocked.length) {
      await alertOwner(
        'fatigue-blocked',
        `${fatigue.blocked.length} fixture(s) cannot be fatigued`,
        `Held live until their played minutes can be applied, so they are not`
        + ` completed without their statistics and their clubs' next fixtures`
        + ` wait: ${fatigue.blocked.slice(0, 5).join(', ')}`,
      )
    }

    /**
     * A FRIENDLY THAT HAS ENDED SHOULD SAY SO WITHOUT BEING ASKED (057).
     *
     * settle_friendlies moves an accepted friendly to 'played' once its
     * match is complete, and the notification trigger hangs off that
     * change. Until now it was called from /api/friendlies alone -- so the
     * result only reached the two managers when one of them happened to
     * open the friendlies screen, which is precisely the kind of "somebody
     * will remember to do it" that lost the acceptance notification.
     *
     * Never allowed to fail the run: settling a friendly is tidying up, and
     * it must not stop a league fixture being played.
     */
    try {
      await db.rpc('settle_friendlies')

      /**
       * AND THE OTHER HALF OF THE SAME TIDY-UP (chat 45).
       *
       * 057 moved settle_friendlies onto this cron for exactly the reason
       * above and left expire_friendlies behind on /api/friendlies, where
       * it still only ran when somebody opened the screen. So a challenge
       * nobody answered sat at 'pending' past its own kick-off until a
       * manager happened to look -- one was found doing just that, a day
       * stale, while fixing the offers which had the identical fault.
       *
       * THE DEADLINE IS latestFriendlyKickoff(), not the raw rollover
       * gate, because that is the figure /api/friendlies passes. Two
       * callers of the same function disagreeing by fifteen minutes about
       * which friendlies are stranded is the drift lib/seasonGate.ts was
       * written to prevent; there is one definition and both read it.
       */
      const { data: season } = await db
        .from('seasons')
        .select('end_date')
        .eq('is_active', true)
        .maybeSingle()
      if (season?.end_date) {
        await db.rpc('expire_friendlies', {
          p_gate: new Date(latestFriendlyKickoff(season.end_date as string)).toISOString(),
        })
      }
    } catch {
      // the next tick will get it
    }

    /**
     * A NIGHT'S REST (chat 42, from Dare: "whenever I wake up I still see them
     * tired and they didn't do anything throughout the night").
     *
     * Legs came back only when a club played, so the fourteen hours between
     * the last whistle at night and the first kickoff in the morning counted
     * for nothing. Now every club gets a THIRD of what it is missing back,
     * once a day, before the first round -- enough that a tired side wakes up
     * better, not so much that resting men during the day stops mattering.
     * Ola chose the third over a full recovery for exactly that reason.
     *
     * The database claims the day, so this can run on every tick and only the
     * first one does anything.
     */
    const { data: rested } = await supabaseAdmin.rpc('apply_overnight_rest')

    /**
     * AND OFFERS THAT HAVE RUN OUT (chat 45).
     *
     * expire_offers() was called from one place: a GET of /api/offers. So an
     * offer's status moved to 'expired' when somebody happened to open the
     * page, and not otherwise. Sixteen computer-club offers that died on the
     * Wednesday evening were still sitting at 'pending' thirteen hours
     * later, which is how a manager came to be looking at an offer whose
     * Accept and Reject buttons both answered "The transfer window is shut".
     *
     * It belongs on the clock rather than on a page load. Its body was read
     * out of pg_proc before this was written, and is now recorded in 064: a
     * single update of rows already past expires_at, returning how many it
     * moved. So it is idempotent and costs an empty update nearly every
     * minute, which is the right price for a table that is always honest.
     * Failure is logged, never thrown: a tidy-up must not stop the league.
     */
    const { error: sweptError } = await supabaseAdmin.rpc('expire_offers')
    if (sweptError) console.error('expire_offers', sweptError.message)

    /**
     * COMPUTER CLUBS GO SHOPPING (chat 42, Ola). Offers used to run one way:
     * a manager bid, an AI club answered. Now they come the other way too,
     * which is what makes a window feel like a window. The database decides
     * whether it is the right moment: the window must be open, a club is left
     * alone for 20 hours after the last approach, a man in a side is never
     * asked for, and a squad of 19 or fewer is not touched.
     */
    const { data: aiOffers } = await supabaseAdmin.rpc('ai_offers_round', { p_max: 2 })

    /**
     * ---- 1a. turn the cards of every finished match into suspensions -----
     *
     * BEFORE the two passes below, and that is the whole reason it sits
     * here. repairAiLineups builds a computer club's side from its squad and
     * has never heard of a ban; coverInjuriesSoon covers the sides about to
     * play. Both need to know who is suspended, so the bans this round
     * earned are imposed first.
     */
    const discipline = await applyDueDiscipline()
    const disciplined = discipline.processed

    // ---- 1b. put right any computer side that cannot take the field -------
    const repaired = await repairAiLineups()

    // ---- 1c. cover injuries in sides about to play ------------------------
    const covered = await coverInjuriesSoon()

    // ---- 1d. give a squad to any new manager still waiting for one --------
    const squadded = await giveWaitingSquads()

    // ---- 2. kick off matches that are due ---------------------------------
    const now = new Date().toISOString()

    let query = supabaseAdmin
      .from('matches')
      .select('id, match_date', { count: 'exact' })
      .eq('status', 'scheduled')
      .lte('match_date', now)
      .order('match_date', { ascending: true })
      .limit(limit)

    if (leagueId) query = query.eq('league_id', leagueId)

    const { data: due, count, error: dueErr } = await query

    if (dueErr) throw new Error(`Could not find matches: ${dueErr.message}`)

    const played: unknown[] = []
    const failed: { matchId: string; error: string }[] = []
    const walkovers: { matchId: string; side: ForfeitSide; claimed: boolean; why: string }[] = []
    /* fixtures that are not failing and are not being played: they are
       waiting for an earlier match of their own club (chat 95) */
    const waiting: { matchId: string; why: string; said: string; lateBy: number }[] = []
    let stoppedEarly = false

    for (const row of due ?? []) {
      if (Date.now() - started > TIME_BUDGET_MS) {
        stoppedEarly = true
        break
      }

      try {
        played.push(await playMatch(row.id))
      } catch (err) {
        /**
         * A SQUAD TOO THIN TO START IS NOT A FAULT, so it is not retried
         * for ever: the fixture is resolved and the league moves on.
         * Everything else still falls through to `failed`, is alerted, and
         * is tried again next minute -- a database that is briefly down
         * must never cost anybody a 3-0.
         */
        /**
         * WAITING, NOT FAILING (chat 95). An earlier match of one of these
         * clubs is still being played, or its result has not been through
         * discipline yet, so this fixture cannot know who is suspended. It
         * is left SCHEDULED -- the check runs before the claim -- and tried
         * again next tick. `continue`, so every other club plays on.
         */
        if (err instanceof KickoffHeld) {
          waiting.push({
            matchId: row.id,
            why: err.code,
            said: err.message,
            lateBy: row.match_date
              ? Math.round((Date.now() - new Date(row.match_date).getTime()) / 60000)
              : 0,
          })
          continue
        }

        if (err instanceof CannotFieldSide) {
          try {
            const out = await resolveForfeit(row.id, err.side)
            walkovers.push({
              matchId: row.id,
              side: err.side,
              claimed: out.claimed,
              why: err.message,
            })
            continue
          } catch (resolveErr) {
            failed.push({
              matchId: row.id,
              error: resolveErr instanceof Error ? resolveErr.message : 'Unknown error',
            })
            continue
          }
        }

        // One bad squad should not stop the rest of the league playing.
        failed.push({
          matchId: row.id,
          error: err instanceof Error ? err.message : 'Unknown error',
        })
      }
    }

    /**
     * A WALKOVER IS NEWS, so Ola hears about it without having to read a
     * cron's reply. A manager losing 3-0 for having too few players is the
     * single most contentious thing this policy does, and the first he will
     * be asked about. claim_alert's quiet window keeps a league-wide fault
     * from becoming a thousand notifications.
     */
    const claimedOver = walkovers.filter((w) => w.claimed)
    if (claimedOver.length > 0) {
      await alertOwner(
        'walkover',
        `${claimedOver.length} fixture${claimedOver.length === 1 ? '' : 's'} resolved without being played`,
        claimedOver
          .slice(0, 4)
          .map((w) => `${w.matchId} (${w.side}): ${w.why}`)
          .join(' | ')
          .slice(0, 500),
      )
    }

    // A backlog can produce matches whose full time is already past.
    if (played.length > 0) {
      await restoreFinished()
      finished += await finishDueMatches()
      /* and discipline those too, rather than leaving them to the next tick:
         the next kickoff may be inside two minutes */
      await applyDueDiscipline()
      /* (whether it is waiting is the same answer as the pass above,
         and one field in the reply is enough to say so) */
    }

    // a walkover IS an attempt: the fixture is done with, so it must not be
    // counted as still remaining or the reply reads as a stalled backlog
    /**
     * A FIXTURE THAT HAS BEEN WAITING TOO LONG IS NEWS (chat 95).
     *
     * A hold is normal for a minute or two -- a club's earlier match is
     * still being revealed. It is not normal for twenty: that means a live
     * match whose reveal has stuck, or a discipline pass that keeps
     * failing, and the club's season has stopped moving while everybody
     * else plays on. That is exactly the kind of quiet failure a field in
     * a cron's reply does not surface.
     */
    /* a fixture another run is starting is not stuck: it IS kicking off */
    const stuck = waiting.filter(
      (w) => w.lateBy >= 20 && w.why !== 'ANOTHER_RUN_HAS_IT')
    if (stuck.length > 0) {
      const detail = stuck
        .slice(0, 4)
        .map((w) => `${w.matchId} (${w.why}, ${w.lateBy} min late)`)
        .join(' | ')
      await alertOwner(
        'kickoff-held',
        `${stuck.length} fixture${stuck.length === 1 ? '' : 's'} waiting on an earlier match`,
        (stuck.length > 4 ? `${detail} | +${stuck.length - 4} more` : detail).slice(0, 500),
      )
    }

    /* a fixture that is waiting was NOT attempted: it is still to play, and
       counting it as attempted would make the reply read as though the
       round were finished */
    const attempted = played.length + failed.length + walkovers.length
    const remaining = Math.max((count ?? 0) - attempted, 0)

    /**
     * A match that fails on its own does not throw -- the route answers ok
     * with the failures listed, which means nobody ever sees them. That is the
     * quietest way for the game to break: everyone else's matches play, one
     * club's never kicks off, and the only trace is a field in a cron's reply
     * that no one reads (chat 42).
     */
    const broken = [...failed, ...live.failed]
    if (broken.length > 0) {
      /**
       * NAME THE MATCHES (chat 45). This sent the first error and nothing
       * else -- not which match, not how many were distinct. The id is what
       * makes the row worth reading afterwards, because everything else
       * about a failed match can still be looked up from it hours later,
       * when the logs have gone.
       */
      const detail = broken
        .slice(0, 4)
        .map((b) => `${b.matchId}: ${b.error}`)
        .join(' | ')
      await alertOwner(
        'match-failed',
        `${broken.length} match${broken.length === 1 ? '' : 'es'} would not play`,
        (broken.length > 4 ? `${detail} | +${broken.length - 4} more` : detail).slice(0, 500),
      )
    }

    return NextResponse.json({
      ok: true,
      rested,
      aiOffers,
      liveMoved: live.moved,
      liveErrors: live.failed,
      finished,
      disciplined,
      disciplineWaiting: discipline.waiting,
      coveredClubs: covered,
      repairedLineups: repaired,
      played: played.length,
      failed: failed.length,
      walkovers: walkovers.length,
      walkoverDetail: walkovers,
      waiting: waiting.length,
      waitingDetail: waiting,
      remaining,
      stoppedEarly,
      seconds: Math.round((Date.now() - started) / 1000),
      results: played,
      errors: failed,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not run the matches.'
    // The scheduler runs every minute, so this is the one that most needs the
    // quiet window in claim_alert: a fault lasting a day would otherwise be
    // 1,440 notifications (chat 42).
    await alertOwner('simulate-due', 'Matches are not running', message.slice(0, 180))
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
