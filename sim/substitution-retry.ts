/**
 * Tactix FM — a substitution asked for twice is still one substitution
 *
 *   node sim/bench-dev.mjs                      (first, in another terminal)
 *   npx --yes tsx sim/substitution-retry.ts
 *
 * THE DEFECT THIS COVERS. /api/match makes a change and then announces it,
 * in that order and in two transactions. If the announcement fails the change
 * has already committed, and the route used to return 400 -- telling a
 * manager that nothing had happened when his substitution had been made, two
 * men had moved and one of his five was gone. The only thing he could do
 * about it was try again. Trying the SAME pair again is refused NOT_ON_PITCH,
 * because the man going off is now 'Used'; so he tries something else, and
 * that is the second substitution he never meant to make.
 *
 * It is pre-existing: the announcement is from chat 39 and make_sub from 009.
 * It is not reachable through ordinary play in production, where both
 * announcement functions exist, which is why it went unseen until a bench
 * fixture reached for the one the bench does not have.
 *
 * AND WHAT STATE CANNOT SAY. A off for B, then C off for D, leaves A used
 * and D on the pitch -- which is also the state of a substitution "A for D"
 * that never happened, and of "A for E" for any man who started. The pairing
 * lives only in the line the announcement writes, so a retry is reported as
 * made only when this match's own record carries that exact line; otherwise
 * the state is described and nothing is claimed.
 *
 * WHAT IS CHECKED, in two parts:
 *
 *   A. On a REAL live match kicked off by the scheduler: a substitution, the
 *      same one again with nothing in the record (not claimed), the same one
 *      again with the line in the record (reported as made, costing nothing,
 *      announcing nothing), the refusals that remain, a second deliberate
 *      substitution, then A for D and A for E -- the two pairs that never
 *      happened and must not be reported as made -- and finally TWO MEN OF
 *      ONE NAME, off and on, where the line cannot say which of them it
 *      means and the route must decline to read it.
 *
 *   B. On a LEGACY live match, where announcing FAILS: the substitution is
 *      reported as made, because it was, with a warning naming what was lost.
 *
 * WHY A LEGACY MATCH IS THE FAILURE INJECTOR. The route announces with
 * announce_live on a match the current engine is playing and announce_change
 * on one played whole at kickoff (isLiveEngine). The bench HAS announce_live
 * -- as a stub that cannot fail -- and does NOT have announce_change. So a
 * legacy match is the one way to make an announcement fail here without
 * replacing a hand-made function on the bench. Both names reach the same
 * branch of the route, and production has both functions, so this trigger
 * does not exist there; what is under test is the route handling an
 * announcement that errors, whichever name it called.
 *
 * NOTHING IS LEFT BEHIND. Every role, the owner of the club and both staged
 * fixtures are recorded to .substitution-retry.json before anything is
 * touched, put back at the end, and put back by the next run if this one
 * dies. It refuses to run while the club has a match of its own live.
 */
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { requireBenchConnection, requireBenchServer, BENCH_REF } from './benchOnly'

const BASE = process.env.TACTIX_BASE ?? 'http://localhost:3100'
const CRON = process.env.CRON_SECRET ?? 'bench-only-not-a-secret'
const SAVE = '.substitution-retry.json'
const ROUND = 997

type Role = { id: string; name: string; squad_role: string }
type Saved = { clubId: string; claimedBy: string; userId: string; roles: Role[] }

let passed = 0
let failed = 0
const check = (what: string, ok: boolean, detail = '') => {
  if (ok) { passed++; console.log(`  ok    ${what}`) }
  else { failed++; console.log(`  FAIL  ${what}${detail ? '  -- ' + detail : ''}`) }
}

function env() {
  for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
  }
}

async function main() {
  env()
  const db = new Client({ connectionString: process.env.TEST_PG })
  await db.connect()
  await requireBenchServer(db, requireBenchConnection(process.env.TEST_PG))
  const url = process.env.TEST_SUPABASE_URL as string
  if (!url.includes(BENCH_REF)) throw new Error('TEST_SUPABASE_URL is not the bench')
  const admin = createClient(url, process.env.TEST_SUPABASE_SECRET_KEY as string, {
    auth: { persistSession: false },
  })

  /* ------------------------------------------------- a crashed run, put back */
  if (existsSync(SAVE)) {
    const old = JSON.parse(readFileSync(SAVE, 'utf8')) as Saved
    await db.query('delete from matches where round = $1', [ROUND])
    for (const r of old.roles) {
      await db.query('update players set squad_role = $2, name = $3 where id = $1',
        [r.id, r.squad_role, r.name])
    }
    await db.query('update clubs set claimed_by = $2 where id = $1', [old.clubId, old.claimedBy])
    await db.query('delete from managers where id = $1', [old.userId])
    await admin.auth.admin.deleteUser(old.userId)
    unlinkSync(SAVE)
    console.log('a crashed run was put back before starting\n')
  }

  const club = (await db.query(
    'select id, name, claimed_by from clubs where claimed_by is not null order by id limit 1')).rows[0] as
    { id: string; name: string; claimed_by: string }

  const live = (await db.query(
    "select count(*)::text n from matches where status = 'live' and (home_club_id = $1 or away_club_id = $1)",
    [club.id])).rows[0] as { n: string }
  if (live.n !== '0') {
    console.log(`${club.name} has a match on, and this run stages its own. Try between matches.`)
    await db.end()
    process.exit(2)
  }

  /* ------------------------------------------------------- what gets put back */
  const roles = (await db.query(
    'select id, name, squad_role from players where club_id = $1', [club.id])).rows as Role[]
  const restoreSquad = async () => {
    for (const r of roles) {
      await db.query('update players set squad_role = $2, name = $3 where id = $1',
        [r.id, r.squad_role, r.name])
    }
  }
  // the duplicate-name cases below rename a man who is in none of them
  const rename = (id: string, name: string) =>
    db.query('update players set name = $2 where id = $1', [id, name])

  /* --------------------------------------------------------- a manager to be */
  const email = `retry-${randomUUID().slice(0, 8)}@tactix.test`
  const password = `Bench-${randomUUID().slice(0, 12)}`
  const made = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (made.error || !made.data.user) throw new Error(`auth user: ${made.error?.message}`)
  const userId = made.data.user.id
  writeFileSync(SAVE, JSON.stringify(
    { clubId: club.id, claimedBy: club.claimed_by, userId, roles } as Saved, null, 1))
  await db.query('insert into managers (id, username, email, coins) values ($1,$2,$3,50000)',
    [userId, `retry-${userId.slice(0, 6)}`, email])
  await db.query('update clubs set claimed_by = $2 where id = $1', [club.id, userId])

  const anon = createClient(url, process.env.TEST_SUPABASE_ANON_KEY as string,
    { auth: { persistSession: false } })
  const signed = await anon.auth.signInWithPassword({ email, password })
  const token = signed.data.session?.access_token
  if (!token) throw new Error(`could not sign in: ${signed.error?.message}`)

  type Reply = { status: number; body: Record<string, unknown> }
  const post = async (payload: Record<string, unknown>): Promise<Reply> => {
    const r = await fetch(`${BASE}/api/match`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    })
    return { status: r.status, body: (await r.json()) as Record<string, unknown> }
  }
  const usedOn = async (matchId: string, side: string) => {
    const row = (await db.query('select subs_used from matches where id = $1', [matchId])).rows[0] as
      { subs_used: Record<string, number> | null }
    return Number((row.subs_used ?? {})[side] ?? 0)
  }
  const roleOf = async (playerId: string) =>
    String(((await db.query('select squad_role from players where id = $1', [playerId])).rows[0] as
      { squad_role: string }).squad_role)

  /**
   * THE MEN, CHOSEN AFTER THE MATCH IS LIVE.
   *
   * An earlier version picked them before kickoff and two checks failed for
   * a reason that had nothing to do with substitutions: kickoff covers
   * injuries (023/024), so a man who was in the eleven when the squad was
   * read can be on the bench by the time the first whistle has gone. The
   * eleven is therefore read at the moment it matters, and the injured are
   * left out of it on both sides -- make_sub does not care whether the man
   * going off is injured, but the kickoff that moved him does.
   */
  const pickMen = async () => {
    const squad = (await db.query(
      `select id, name, position, squad_role, coalesce(injured_for, 0) as injured_for
         from players where club_id = $1 order by overall_rating desc`, [club.id])).rows as
      { id: string; name: string; position: string; squad_role: string; injured_for: number }[]
    const fitOutfield = (role: string) => squad.filter((p) =>
      p.squad_role === role && p.position !== 'GK' && p.injured_for === 0)
    const onThePitch = fitOutfield('Starting XI')
    const onTheBench = fitOutfield('Bench')
    if (onThePitch.length < 3 || onTheBench.length < 2) {
      throw new Error('need three fit outfield men on the pitch and two on the bench')
    }
    const five = [onThePitch[0], onThePitch[1], onThePitch[2], onTheBench[0], onTheBench[1]]
    const spare = squad.find((p) => !five.some((q) => q.id === p.id))
    if (!spare) throw new Error('need a sixth man to lend a name to')
    return {
      offA: onThePitch[0],
      offB: onThePitch[1],
      // a man who started and stays on the pitch all through: the E of A -> E
      starter: onThePitch[2],
      onA: onTheBench[0],
      onB: onTheBench[1],
      // nobody in any of the pairs: he exists to be given somebody else's name
      spare,
    }
  }

  /**
   * THE LINE THE ANNOUNCEMENT WOULD HAVE WRITTEN.
   *
   * The bench's announce_live is a stub whose own comment says so -- "this
   * stub does nothing" -- and the bench has no announce_change at all. So no
   * announcement on this database ever records anything, and the route's
   * recognition of a repeated substitution, which reads that record, has
   * nothing to read.
   *
   * This writes what production's announce_live writes, in the shape 011 and
   * 079 both use: the event into commentary AND into the engine's own record,
   * because save_advance rewrites commentary from engine_state. The text is
   * the route's own p_text, `<club> — <on> on for <off>`.
   *
   * It is a stand-in for a function this database does not have, and it is
   * the one thing in this file that is not the real thing. Everything the
   * route does with it afterwards is real.
   */
  const announceAsProductionWould = (matchId: string, side: string, text: string) => db.query(
    `update matches
        set commentary = coalesce(commentary, '[]'::jsonb) || $2::jsonb,
            engine_state = case when jsonb_typeof(engine_state -> 'events') = 'array'
              then jsonb_set(engine_state, '{events}', (engine_state -> 'events') || $2::jsonb)
              else engine_state end
      where id = $1`,
    [matchId, JSON.stringify([{
      minute: 10, type: 'substitution', team: side, player: null, commentary: text,
    }])])

  const linesOn = async (matchId: string) => Number(((await db.query(
    `select jsonb_array_length(coalesce(commentary, '[]'::jsonb)) n
       from matches where id = $1`, [matchId])).rows[0] as { n: number }).n)

  const league = (await db.query(
    'select league_id from league_clubs where club_id = $1', [club.id])).rows[0] as { league_id: string }
  const season = (await db.query(
    'select id from seasons order by season_number desc limit 1')).rows[0] as { id: string }
  const other = (await db.query(
    `select c.id from clubs c join league_clubs lc on lc.club_id = c.id
      where lc.league_id = $1 and c.id <> $2 limit 1`, [league.league_id, club.id])).rows[0] as
    { id: string }
  const sideOf = async (matchId: string) =>
    (((await db.query('select home_club_id from matches where id = $1', [matchId])).rows[0] as
      { home_club_id: string }).home_club_id === club.id) ? 'home' : 'away'

  /**
   * THE BREAK IS OPEN. make_sub refuses unless paused_until is in the future,
   * and so does the route. The pause machinery -- asking for one, the engine
   * reaching a stoppage, the thirty seconds -- is not what is under test and
   * is slow to drive, so the break is opened directly. Everything after this
   * line goes through the real route and the real function.
   */
  const openTheBreak = (matchId: string) => db.query(
    `update matches set paused_until = now() + interval '5 minutes',
            pause_started_at = now(), pause_minute = 10 where id = $1`, [matchId])

  try {
    /* =====================================================================
       A.  A REAL LIVE MATCH, where announcing works
       ===================================================================== */
    console.log(`\nA. ${club.name}, on a match the scheduler kicked off`)
    const liveId = randomUUID()
    await db.query('delete from matches where round = $1', [ROUND])
    await db.query(
      `insert into matches (id, season_id, league_id, home_club_id, away_club_id, match_date, status, round)
       values ($1,$2,$3,$4,$5, now() - interval '1 minute', 'scheduled', $6)`,
      [liveId, season.id, league.league_id, club.id, other.id, ROUND])
    const kicked = await fetch(`${BASE}/api/simulate-due`,
      { headers: { authorization: `Bearer ${CRON}` } })
    const row = (await db.query(
      'select status, engine_state from matches where id = $1', [liveId])).rows[0] as
      { status: string; engine_state: { fromMinute?: number } | null }
    check('the scheduler kicked the fixture off', row.status === 'live',
      `${kicked.status} ${row.status}`)
    const liveEngine = Boolean(row.engine_state
      && typeof row.engine_state.fromMinute === 'number' && row.engine_state.fromMinute < 999)
    check('...and it is a match the current engine is playing', liveEngine,
      JSON.stringify(row.engine_state))
    const sideA = await sideOf(liveId)
    await openTheBreak(liveId)
    const { offA, offB, starter, onA, onB, spare } = await pickMen()
    console.log(`   A=${offA.name}  B=${onA.name}  C=${offB.name}  D=${onB.name}  E=${starter.name}`)

    /* ------------------------------------------------- A off for B, and again */
    let r = await post({ id: liveId, action: 'sub', playerOff: offA.id, playerOn: onA.id })
    check('A off for B is made', r.status === 200 && r.body.ok === true,
      `${r.status} ${JSON.stringify(r.body)}`)
    check('...it moved both men',
      await roleOf(offA.id) === 'Used' && await roleOf(onA.id) === 'Starting XI')
    check('...and it cost one of five', await usedOn(liveId, sideA) === 1)

    /**
     * NOTHING WAS ANNOUNCED ON THIS DATABASE, so there is no record tying the
     * pair together, and the route must NOT claim the substitution was made.
     * This is the fail-closed half of the recognition.
     */
    let lines = await linesOn(liveId)
    r = await post({ id: liveId, action: 'sub', playerOff: offA.id, playerOn: onA.id })
    check('with NOTHING in the record, the retry is not claimed as made',
      r.status === 400 && r.body.ok === false && r.body.already === undefined,
      `${r.status} ${JSON.stringify(r.body)}`)
    check('...and the answer describes the state instead, naming both men',
      String(r.body.error ?? '').includes(offA.name)
      && String(r.body.error ?? '').includes(onA.name)
      && String(r.body.error ?? '').includes('already been substituted'),
      String(r.body.error))
    check('...costing nothing and announcing nothing',
      await usedOn(liveId, sideA) === 1 && await linesOn(liveId) === lines)

    await announceAsProductionWould(liveId, sideA, `${club.name} — ${onA.name} on for ${offA.name}`)
    lines = await linesOn(liveId)
    r = await post({ id: liveId, action: 'sub', playerOff: offA.id, playerOn: onA.id })
    check('WITH THE LINE IN THE RECORD, THE SAME SUBSTITUTION IS REPORTED AS MADE',
      r.status === 200 && r.body.ok === true && r.body.already === true,
      `${r.status} ${JSON.stringify(r.body)}`)
    check('...and it is named, so the manager knows which one',
      String(r.body.line ?? '') === `${onA.name} on for ${offA.name}`, String(r.body.line))
    check('...AND IT COST NOTHING: still one of five', await usedOn(liveId, sideA) === 1)
    check('...and announced nothing: no second line', await linesOn(liveId) === lines)

    /* ----------------------------------------------- the refusals that remain */
    r = await post({ id: liveId, action: 'sub', playerOff: offA.id, playerOn: onB.id })
    check('A off for D, while D is still on the bench, is refused in make_sub words',
      r.status === 400 && String(r.body.error ?? '').includes('not on the pitch'),
      `${r.status} ${JSON.stringify(r.body)}`)

    r = await post({ id: liveId, action: 'sub', playerOff: offB.id, playerOn: onA.id })
    check('C off for B, a substitute ALREADY ON, is refused',
      r.status === 400 && String(r.body.error ?? '').includes('already on the pitch'),
      `${r.status} ${JSON.stringify(r.body)}`)
    check('...and neither refusal spent anything', await usedOn(liveId, sideA) === 1)

    /* ----------------------------------------------------- C off for D, as well */
    r = await post({ id: liveId, action: 'sub', playerOff: offB.id, playerOn: onB.id })
    check('C off for D is made, and costs the second of five',
      r.status === 200 && r.body.ok === true && await usedOn(liveId, sideA) === 2,
      `${r.status} ${JSON.stringify(r.body)}`)
    await announceAsProductionWould(liveId, sideA, `${club.name} — ${onB.name} on for ${offB.name}`)
    lines = await linesOn(liveId)

    r = await post({ id: liveId, action: 'sub', playerOff: offB.id, playerOn: onB.id })
    check('...and sending THAT one again is recognised and costs nothing',
      r.status === 200 && r.body.already === true && await usedOn(liveId, sideA) === 2,
      `${r.status} ${JSON.stringify(r.body)}`)

    /**
     * THE PAIR THAT NEVER WAS. Both substitutions are made and announced, so
     * A is used and D is on the pitch -- the state of a substitution A for D
     * that never happened. Reading state alone, the first version of this fix
     * reported it as made.
     */
    r = await post({ id: liveId, action: 'sub', playerOff: offA.id, playerOn: onB.id })
    check('A OFF FOR D, WHICH NEVER HAPPENED, IS NOT CLAIMED AS MADE',
      r.status === 400 && r.body.ok === false && r.body.already === undefined,
      `${r.status} ${JSON.stringify(r.body)}`)
    check('...and the answer says only what is true of the two men',
      String(r.body.error ?? '') === `${offA.name} has already been substituted,`
        + ` and ${onB.name} is already on the pitch.`,
      String(r.body.error))
    check('...spending nothing and announcing nothing',
      await usedOn(liveId, sideA) === 2 && await linesOn(liveId) === lines)

    r = await post({ id: liveId, action: 'sub', playerOff: offA.id, playerOn: starter.id })
    check('A OFF FOR E, WHO STARTED THE MATCH, IS NOT CLAIMED AS MADE',
      r.status === 400 && r.body.ok === false && r.body.already === undefined,
      `${r.status} ${JSON.stringify(r.body)}`)
    check('...and that answer is accurate about him too',
      String(r.body.error ?? '').includes(starter.name)
      && String(r.body.error ?? '').includes('already on the pitch'),
      String(r.body.error))
    check('...spending nothing and announcing nothing',
      await usedOn(liveId, sideA) === 2 && await linesOn(liveId) === lines)

    /**
     * TWO MEN, ONE NAME.
     *
     * The announcement is given no player identifier -- a manager, a match, a
     * kind and a line of text -- so the record of a substitution is two
     * NAMES. If the club has two men carrying one of them, that line cannot
     * be read as meaning this pair, and the route must not read it that way.
     *
     * Not hypothetical in this game: lib/engine/types.ts carries an id on an
     * event because a goal once landed on "a replacement player who happened
     * to be another S. Adjei".
     *
     * A sixth man, in none of the pairs, lends his name to the experiment.
     */
    r = await post({ id: liveId, action: 'sub', playerOff: offA.id, playerOn: onA.id })
    check('before touching any name, A for B is still recognised',
      r.status === 200 && r.body.already === true, `${r.status} ${JSON.stringify(r.body)}`)

    await rename(spare.id, offA.name)
    r = await post({ id: liveId, action: 'sub', playerOff: offA.id, playerOn: onA.id })
    check('A SECOND MAN NAMED A: THE RETRY IS NO LONGER CLAIMED AS MADE',
      r.status === 400 && r.body.ok === false && r.body.already === undefined,
      `${r.status} ${JSON.stringify(r.body)}`)
    check('...and it falls back to the state, not to a success',
      String(r.body.error ?? '').includes('already been substituted'), String(r.body.error))
    check('...spending nothing and announcing nothing',
      await usedOn(liveId, sideA) === 2 && await linesOn(liveId) === lines)

    await rename(spare.id, onA.name)
    r = await post({ id: liveId, action: 'sub', playerOff: offA.id, playerOn: onA.id })
    check('A SECOND MAN NAMED B: THE SAME, FOR THE MAN COMING ON',
      r.status === 400 && r.body.ok === false && r.body.already === undefined,
      `${r.status} ${JSON.stringify(r.body)}`)
    check('...and it falls back to the state there too',
      String(r.body.error ?? '').includes('already on the pitch'), String(r.body.error))
    check('...spending nothing and announcing nothing',
      await usedOn(liveId, sideA) === 2 && await linesOn(liveId) === lines)

    await rename(spare.id, spare.name)
    r = await post({ id: liveId, action: 'sub', playerOff: offA.id, playerOn: onA.id })
    check('with his own name back, A for B is recognised again',
      r.status === 200 && r.body.already === true, `${r.status} ${JSON.stringify(r.body)}`)
    check('...so it was the shared name that stopped it, and nothing else',
      await usedOn(liveId, sideA) === 2 && await linesOn(liveId) === lines)

    await db.query('delete from matches where round = $1', [ROUND])
    await restoreSquad()

    /* =====================================================================
       B.  AN ANNOUNCEMENT THAT FAILS AFTER THE CHANGE LANDED
       ===================================================================== */
    console.log('\nB. a legacy match, where the announcement cannot be made')
    const oldId = randomUUID()
    await db.query(
      `insert into matches (id, season_id, league_id, home_club_id, away_club_id, match_date,
                            status, round, started_at)
       values ($1,$2,$3,$4,$5, now() - interval '10 minutes', 'live', $6,
               now() - interval '10 minutes')`,
      [oldId, season.id, league.league_id, club.id, other.id, ROUND])
    const legacy = (await db.query(
      'select engine_state from matches where id = $1', [oldId])).rows[0] as
      { engine_state: unknown }
    check('the fixture reads as a legacy match, so the route announces the old way',
      legacy.engine_state === null, JSON.stringify(legacy.engine_state))
    const sideB = await sideOf(oldId)
    await openTheBreak(oldId)
    // the squad was put back after part A, so the eleven is read again
    const old = await pickMen()

    r = await post({ id: oldId, action: 'sub', playerOff: old.offA.id, playerOn: old.onA.id })
    check('THE SUBSTITUTION IS REPORTED AS MADE, although it could not be announced',
      r.status === 200 && r.body.ok === true, `${r.status} ${JSON.stringify(r.body)}`)
    check('...with a warning saying what was lost',
      String(r.body.warning ?? '').includes('commentary'), JSON.stringify(r.body.warning))
    check('...and it really was made: both men moved',
      await roleOf(old.offA.id) === 'Used' && await roleOf(old.onA.id) === 'Starting XI')
    check('...and it cost exactly one of five', await usedOn(oldId, sideB) === 1)
    const noLine = (await db.query(
      'select coalesce(commentary, $2::jsonb) c from matches where id = $1',
      [oldId, '[]'])).rows[0] as { c: unknown[] }
    check('...the commentary line is the only thing missing', (noLine.c ?? []).length === 0,
      JSON.stringify(noLine.c))

    /**
     * AND IF HE SENDS IT AGAIN ANYWAY. There is nothing to recognise it by --
     * the announcement that would have recorded the pair is the thing that
     * failed -- so the route claims nothing and describes the state. That is
     * the right answer and it costs him nothing: he was told the truth the
     * first time, which is the whole point of the warning above.
     */
    r = await post({ id: oldId, action: 'sub', playerOff: old.offA.id, playerOn: old.onA.id })
    check('sending it again claims nothing, because nothing recorded the pair',
      r.status === 400 && r.body.already === undefined && await usedOn(oldId, sideB) === 1,
      `${r.status} ${JSON.stringify(r.body)}`)
    check('...and says what is true of the two men',
      String(r.body.error ?? '').includes('already been substituted')
      && String(r.body.error ?? '').includes('already on the pitch'), String(r.body.error))

    r = await post({ id: oldId, action: 'orders', playerId: old.offB.id, push: 1 })
    const bag = (await db.query(
      `select coalesce(${sideB}_orders, $2::jsonb) o from matches where id = $1`,
      [oldId, '{}'])).rows[0] as { o: Record<string, { push?: number }> }
    check('an ORDER that could not be announced is reported as given too',
      r.status === 200 && r.body.ok === true && String(r.body.warning ?? '').includes('commentary'),
      `${r.status} ${JSON.stringify(r.body)}`)
    check('...and it is in the bag the engine reads', (bag.o[old.offB.id] ?? {}).push === 1,
      JSON.stringify(bag.o))
  } finally {
    /* ----------------------------------------------------------- put it back */
    await db.query('delete from matches where round = $1', [ROUND])
    await restoreSquad()
    await db.query('update clubs set claimed_by = $2 where id = $1', [club.id, club.claimed_by])
    await db.query('delete from managers where id = $1', [userId])
    await admin.auth.admin.deleteUser(userId)
    if (existsSync(SAVE)) unlinkSync(SAVE)

    console.log('')
    const now = (await db.query(
      'select id, name, squad_role from players where club_id = $1', [club.id])).rows as Role[]
    const was = new Map(roles.map((p) => [p.id, `${p.squad_role}|${p.name}`]))
    const moved = now.filter((p) => was.get(p.id) !== `${p.squad_role}|${p.name}`)
    check('every man is back in the role and the name this run found him in', moved.length === 0,
      JSON.stringify(moved.slice(0, 3)))
    const owner = (await db.query(
      'select claimed_by from clubs where id = $1', [club.id])).rows[0] as { claimed_by: string }
    check('the club belongs to its own manager again', owner.claimed_by === club.claimed_by)
    const left = (await db.query(
      'select count(*)::text n from matches where round = $1', [ROUND])).rows[0] as { n: string }
    check('neither staged fixture is left behind', left.n === '0', left.n)
    const ghosts = (await db.query(
      "select count(*)::text n from managers where email like 'retry-%@tactix.test'")).rows[0] as
      { n: string }
    check('no test manager is left behind', ghosts.n === '0', ghosts.n)

    await db.end()
    console.log(`\n${passed} passed, ${failed} failed`)
  }
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
