/**
 * Tactix FM — the instruction, end to end, against the BENCH
 *
 *   npx --yes tsx sim/instructions-integration.ts
 *
 * It drives the REAL routes over HTTP with a real manager's token, so what
 * is tested is the path a manager takes and not a copy of it. Start the
 * bench server first:
 *
 *   node sim/bench-dev.mjs          (port 3100, bench credentials only)
 *
 * WHAT IT TOUCHES, and puts back: one auth user and managers row; the
 * bench club's claimed_by; the instruction, plays and squad_role of the men
 * it moves; and one staged live match, deleted at the end. Everything is
 * recorded before it is changed and checked after it is put back.
 *
 * It applies migration 105 to the bench if the column is not there yet.
 */
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { requireBenchConnection, requireBenchServer, BENCH_REF } from './benchOnly'
import { allowedFor, keptAfterMove } from '../lib/instructions'

/**
 * `lib/playMatch` reaches `lib/supabaseAdmin`, which builds its client the
 * moment the module loads and refuses without the browser-side names. The
 * bench keys live under TEST_* here, so they are copied across BEFORE that
 * import happens -- which is why it is a dynamic one, inside main().
 */

const BASE = process.env.TACTIX_BASE ?? 'http://localhost:3100'

let passed = 0
let failed = 0
function check(what: string, ok: boolean, detail = '') {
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

  // ---------------------------------------------------------- the column
  const had = (await db.query(
    `select 1 from information_schema.columns
      where table_name = 'players' and column_name = 'instruction'`)).rowCount
  if (!had) {
    await db.query(readFileSync('supabase/migrations/105_a_forward_can_be_told_something.sql', 'utf8'))
    console.log('migration 105 applied to the bench')
  }
  const col = (await db.query(
    `select data_type, is_nullable, column_default from information_schema.columns
      where table_name = 'players' and column_name = 'instruction'`)).rows[0] as
    { data_type: string; is_nullable: string; column_default: string | null }
  console.log('\nTHE COLUMN')
  check('players.instruction is text, nullable, no default',
    col.data_type === 'text' && col.is_nullable === 'YES' && col.column_default === null,
    JSON.stringify(col))
  const anySet = (await db.query(
    'select count(*)::text n from players where instruction is not null')).rows[0] as { n: string }
  /**
   * A BACKFILL CAN ONLY BE SEEN ON A COLUMN THIS RUN CREATED. Once the
   * bench has been used the column rightly holds whatever the last run and
   * the last manager left in it, and asserting an empty column from then on
   * is asserting that nobody has ever used the feature.
   */
  if (!had) {
    check('the migration backfilled nothing', anySet.n === '0', anySet.n)
  } else {
    console.log(`  --    the column was already there, carrying ${anySet.n} instruction(s); a backfill cannot be judged now`)
  }

  /**
   * ANYTHING A CRASHED RUN LEFT BEHIND, FIRST.
   *
   * An earlier run of this died between claiming the club and giving it
   * back, and the bench was left with its club owned by a test manager --
   * which the next run then recorded as the rightful owner. One file,
   * written before anything is touched and deleted after it is put back,
   * makes that unrecoverable state recoverable.
   */
  const SAVE = '.instructions-stage.json'
  if (existsSync(SAVE)) {
    const old = JSON.parse(readFileSync(SAVE, 'utf8')) as { clubId: string; claimedBy: string; userId: string }
    await db.query('update clubs set claimed_by = $2 where id = $1', [old.clubId, old.claimedBy])
    await db.query('delete from managers where id = $1', [old.userId])
    await admin.auth.admin.deleteUser(old.userId)
    unlinkSync(SAVE)
    console.log('a crashed run was put back before starting')
  }

  // ---------------------------------------------------------- stage a manager
  const club = (await db.query(
    `select id, name, claimed_by from clubs where claimed_by is not null order by id limit 1`)).rows[0] as
    { id: string; name: string; claimed_by: string }
  if (!club) throw new Error('the bench has no managed club')

  const email = `instr-${randomUUID().slice(0, 8)}@tactix.test`
  const password = `Bench-${randomUUID().slice(0, 12)}`
  const made = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (made.error || !made.data.user) throw new Error(`auth user: ${made.error?.message}`)
  const userId = made.data.user.id
  await db.query('insert into managers (id, username, email, coins) values ($1,$2,$3,50000)',
    [userId, `instr-${userId.slice(0, 6)}`, email])
  writeFileSync(SAVE, JSON.stringify({ clubId: club.id, claimedBy: club.claimed_by, userId }, null, 1))
  await db.query('update clubs set claimed_by = $2 where id = $1', [club.id, userId])

  const anon = createClient(url, process.env.TEST_SUPABASE_ANON_KEY as string, {
    auth: { persistSession: false },
  })
  const signed = await anon.auth.signInWithPassword({ email, password })
  const token = signed.data.session?.access_token
  if (!token) throw new Error(`could not sign in: ${signed.error?.message}`)

  const call = async (path: string, body: unknown) => {
    const r = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    return { status: r.status, json: (await r.json()) as { ok?: boolean; error?: string } }
  }
  const getSquad = async () => {
    const r = await fetch(`${BASE}/api/squad`, { headers: { authorization: `Bearer ${token}` } })
    return (await r.json()) as { players?: { id: string; position: string; plays: string | null; instruction?: string | null; squad_role: string }[] }
  }

  // men to work with
  const squad0 = await getSquad()
  const xi = (squad0.players ?? []).filter((p) => p.squad_role === 'Starting XI')
  const slotOf = (p: { position: string; plays: string | null }) => p.plays ?? p.position
  const striker = xi.find((p) => ['ST', 'CF'].includes(slotOf(p)))
  const winger = xi.find((p) => ['LW', 'RW'].includes(slotOf(p)))
  const defender = xi.find((p) => ['CB', 'LB', 'RB'].includes(slotOf(p)))
  const midfielder = xi.find((p) => ['CDM', 'CM', 'CAM', 'LM', 'RM'].includes(slotOf(p)))
  console.log('\nTHE SIDE')
  check('the squad route returns an instruction field', 'instruction' in (xi[0] ?? {}),
    JSON.stringify(Object.keys(xi[0] ?? {})))
  check('there is a centre-forward to instruct', Boolean(striker), String(striker?.position))
  check('there is a defender to refuse', Boolean(defender))
  check('there is a midfielder to instruct', Boolean(midfielder), String(midfielder?.position))
  if (!striker || !defender) throw new Error('the bench XI does not have the shapes this needs')

  const was = (await db.query('select id, plays, instruction, squad_role from players where club_id = $1', [club.id])).rows as
    { id: string; plays: string | null; instruction: string | null; squad_role: string }[]
  const restorePlayers = async () => {
    for (const p of was) {
      await db.query('update players set plays = $2, instruction = $3, squad_role = $4 where id = $1',
        [p.id, p.plays, p.instruction, p.squad_role])
    }
  }

  // ------------------------------------------------------ setting and clearing
  console.log('\nSAVED INSTRUCTIONS, through /api/squad')
  const readOne = async (id: string) =>
    ((await db.query('select instruction, plays from players where id = $1', [id])).rows[0] as
      { instruction: string | null; plays: string | null })

  let r = await call('/api/squad', { action: 'player', playerId: striker.id, instruction: 'behind' })
  check('a centre-forward can be told to get in behind', r.status === 200 && r.json.ok === true, r.json.error)
  check('...and the row says so', (await readOne(striker.id)).instruction === 'behind')

  r = await call('/api/squad', { action: 'player', playerId: striker.id, instruction: 'hold' })
  check('...and can be told to hold it up instead', r.status === 200 && (await readOne(striker.id)).instruction === 'hold', r.json.error)

  r = await call('/api/squad', { action: 'player', playerId: striker.id, instruction: null })
  check('...and can be told nothing at all', r.status === 200 && (await readOne(striker.id)).instruction === null, r.json.error)

  r = await call('/api/squad', { action: 'player', playerId: defender.id, instruction: 'behind' })
  check('a defender is refused', r.status === 400 && (await readOne(defender.id)).instruction === null, `${r.status} ${r.json.error}`)

  if (winger) {
    r = await call('/api/squad', { action: 'player', playerId: winger.id, instruction: 'hold' })
    check('a winger is refused hold it up', r.status === 400, `${r.status} ${r.json.error}`)
    r = await call('/api/squad', { action: 'player', playerId: winger.id, instruction: 'behind' })
    check('...but allowed get in behind', r.status === 200, r.json.error)
    await call('/api/squad', { action: 'player', playerId: winger.id, instruction: null })
  } else {
    console.log('  --    no winger in this XI, so the winger cases are skipped')
  }


  /**
   * INCREMENT 2. The same four questions for the two new instructions: the
   * right man is allowed, the row says so, the wrong man is refused, and a
   * man is refused an instruction that belongs to another part of the pitch.
   */
  if (midfielder) {
    r = await call('/api/squad', { action: 'player', playerId: midfielder.id, instruction: 'press' })
    check('a midfielder can be told to press', r.status === 200 && r.json.ok === true, r.json.error)
    check('...and the row says so', (await readOne(midfielder.id)).instruction === 'press')

    r = await call('/api/squad', { action: 'player', playerId: midfielder.id, instruction: 'bringout' })
    check('...but not to bring it out, which is a defender\u2019s', r.status === 400,
      `${r.status} ${r.json.error}`)
    r = await call('/api/squad', { action: 'player', playerId: midfielder.id, instruction: 'behind' })
    check('...nor to get in behind, which is a forward\u2019s', r.status === 400,
      `${r.status} ${r.json.error}`)
    check('...and the refusals left the press in place',
      (await readOne(midfielder.id)).instruction === 'press')

    r = await call('/api/squad', { action: 'player', playerId: midfielder.id, instruction: null })
    check('...and he can be told nothing at all',
      r.status === 200 && (await readOne(midfielder.id)).instruction === null, r.json.error)
  } else {
    console.log('  --    no midfielder in this XI, so the pressing cases are skipped')
  }

  r = await call('/api/squad', { action: 'player', playerId: defender.id, instruction: 'bringout' })
  check('a defender can be told to bring it out',
    r.status === 200 && (await readOne(defender.id)).instruction === 'bringout', r.json.error)
  r = await call('/api/squad', { action: 'player', playerId: defender.id, instruction: 'press' })
  check('...but not to press, which is a midfielder\u2019s', r.status === 400,
    `${r.status} ${r.json.error}`)
  r = await call('/api/squad', { action: 'player', playerId: defender.id, instruction: null })
  check('...and he can be told nothing at all',
    r.status === 200 && (await readOne(defender.id)).instruction === null, r.json.error)

  r = await call('/api/squad', { action: 'player', playerId: striker.id, instruction: 'rubbish' })
  check('a word that is not an instruction is refused', r.status === 400, `${r.status} ${r.json.error}`)

  // ------------------------------------------------- moved out of his position
  console.log('\nMOVED, AND SUBSTITUTED')
  await call('/api/squad', { action: 'player', playerId: striker.id, instruction: 'behind' })
  r = await call('/api/squad', { action: 'player', playerId: striker.id, plays: 'CM' })
  const afterMove = await readOne(striker.id)
  check('moving him to midfield takes the instruction with it',
    r.status === 200 && afterMove.plays === 'CM' && afterMove.instruction === null,
    `${r.status} ${JSON.stringify(afterMove)}`)

  r = await call('/api/squad', { action: 'player', playerId: striker.id, plays: null })
  check('moving him back does NOT give it back', (await readOne(striker.id)).instruction === null, r.json.error)

  await call('/api/squad', { action: 'player', playerId: striker.id, instruction: 'behind' })
  const bench = xi.filter((p) => p.id !== striker.id).slice(0, 10).map((p) => p.id)
  const benchMan = (squad0.players ?? []).find((p) => p.squad_role === 'Bench')
  /**
   * ...UNLESS THE CLUB IS PLAYING. 102 locks the eleven while a match of
   * that club is live, which is correct and is not this release. The bench
   * has football on it often enough that this check has to say why it is
   * standing aside rather than fail and look like a fault.
   */
  const playing = (await db.query(
    "select count(*)::text n from matches where status = 'live' and (home_club_id = $1 or away_club_id = $1)",
    [club.id])).rows[0] as { n: string }
  if (playing.n !== '0') {
    console.log('  --    the club has a match on, so the eleven is locked (102); this case is skipped')
  } else if (benchMan) {
    r = await call('/api/squad', {
      startingXI: [...bench, benchMan.id],
    })
    const afterDrop = await readOne(striker.id)
    check('a man dropped from the eleven loses it',
      afterDrop.instruction === null, `${r.status} ${r.json.error} ${JSON.stringify(afterDrop)}`)
  } else {
    console.log('  --    no substitute available, so the dropped-from-the-XI case is skipped')
  }
  await restorePlayers()

  // ------------------------------------------------- it reaches the engine
  console.log('\nIT REACHES KICKOFF')
  process.env.NEXT_PUBLIC_SUPABASE_URL = url
  process.env.SUPABASE_SECRET_KEY = process.env.TEST_SUPABASE_SECRET_KEY
  const { toEngineTeam } = await import('../lib/playMatch')
  await db.query("update players set instruction = 'behind' where id = $1", [striker.id])
  const rows = (await db.query(
    `select id, club_id, name, position, overall_rating, squad_role, profile, freshness, injured_for,
            plays, push, instruction, pace, shooting, passing, defending, dribbling, physical, finishing,
            crossing, tackling, composure, decisions, leadership, work_rate, positioning, agility,
            stamina, strength, jumping, handling, reflexes, kicking
       from players where club_id = $1 and squad_role = 'Starting XI'`, [club.id])).rows
  const clubRow = (await db.query(
    'select id, name, selected_formation, selected_tactic, stadium_level from clubs where id = $1', [club.id])).rows[0]
  const team = toEngineTeam(clubRow as never, rows as never)
  const inEngine = team.players.find((p) => p.id === striker.id)
  check('toEngineTeam carries the instruction to the engine', inEngine?.instruction === 'behind',
    JSON.stringify({ got: inEngine?.instruction }))
  check('nobody else picked one up',
    team.players.filter((p) => p.instruction).length === 1)
  await db.query('update players set instruction = null where id = $1', [striker.id])

  // ------------------------------------------------------------- live orders
  console.log('\nLIVE ORDERS, through /api/match')
  const season = (await db.query('select id from seasons order by season_number desc limit 1')).rows[0] as { id: string }
  const league = (await db.query('select league_id from league_clubs where club_id = $1', [club.id])).rows[0] as { league_id: string }
  const other = (await db.query(
    `select c.id from clubs c join league_clubs lc on lc.club_id = c.id
      where lc.league_id = $1 and c.id <> $2 limit 1`, [league.league_id, club.id])).rows[0] as { id: string }
  const matchId = randomUUID()
  await db.query(
    `insert into matches (id, season_id, league_id, home_club_id, away_club_id, match_date, status,
                          started_at, full_time_at, round, commentary, engine_state)
     values ($1,$2,$3,$4,$5, now(), 'live', now(), now() + interval '7 days', 999, '[]'::jsonb,
             '{"fromMinute": 1}'::jsonb)`,
    [matchId, season.id, league.league_id, club.id, other.id])

  const bagOf = async () =>
    ((await db.query('select home_orders from matches where id = $1', [matchId])).rows[0] as
      { home_orders: Record<string, { plays?: string | null; push?: number; instruction?: string | null }> }).home_orders

  check('a new match starts with no orders at all', JSON.stringify(await bagOf()) === '{}')

  /**
   * WHICH ANNOUNCEMENT, AND WHY IT USED TO FAIL HERE.
   *
   * The route announces a change with announce_live() on a match the
   * current engine is playing minute by minute, and announce_change() on a
   * legacy one -- isLiveEngine(m), which is engine_state.fromMinute being a
   * number below 999. The first version of this fixture inserted a row with
   * status live and NO engine_state, so it read as legacy, the route reached
   * for announce_change(), and the bench does not have that one. The bench
   * was not missing a dependency this feature needs; the fixture was wrong.
   * It now carries an engine_state, so this exercises the same call a real
   * live match makes.
   */

  r = await call('/api/match', { id: matchId, action: 'orders', playerId: striker.id, instruction: 'behind' })
  let bag = await bagOf()
  check('a forward can be told something during the match',
    r.status === 200 && bag[striker.id]?.instruction === 'behind', `${r.status} ${r.json.error} ${JSON.stringify(bag)}`)
  check('...and his saved setting is untouched', (await readOne(striker.id)).instruction === null)

  r = await call('/api/match', { id: matchId, action: 'orders', playerId: striker.id, push: 1 })
  bag = await bagOf()
  check('an order beside it keeps the instruction',
    bag[striker.id]?.push === 1 && bag[striker.id]?.instruction === 'behind', JSON.stringify(bag))

  if (midfielder) {
    r = await call('/api/match', { id: matchId, action: 'orders', playerId: midfielder.id, instruction: 'press' })
    bag = await bagOf()
    check('a midfielder can be told to press during the match',
      r.status === 200 && bag[midfielder.id]?.instruction === 'press',
      `${r.status} ${r.json.error} ${JSON.stringify(bag)}`)
    check('...and HIS saved setting is untouched too',
      (await readOne(midfielder.id)).instruction === null)
    r = await call('/api/match', { id: matchId, action: 'orders', playerId: midfielder.id, instruction: 'hold' })
    check('...and he is refused a forward\u2019s instruction in play', r.status === 400,
      `${r.status} ${r.json.error}`)
    r = await call('/api/match', { id: matchId, action: 'orders', playerId: midfielder.id, instruction: null })
    bag = await bagOf()
    check('...and it comes off again',
      r.status === 200 && (bag[midfielder.id]?.instruction ?? null) === null, JSON.stringify(bag))
  }

  r = await call('/api/match', { id: matchId, action: 'orders', playerId: defender.id, instruction: 'bringout' })
  check('a defender can be told to bring it out during the match',
    r.status === 200 && (await bagOf())[defender.id]?.instruction === 'bringout',
    `${r.status} ${r.json.error}`)
  await call('/api/match', { id: matchId, action: 'orders', playerId: defender.id, instruction: null })

  r = await call('/api/match', { id: matchId, action: 'orders', playerId: defender.id, instruction: 'behind' })
  check('a defender is refused in play', r.status === 400, `${r.status} ${r.json.error}`)

  r = await call('/api/match', { id: matchId, action: 'orders', playerId: striker.id, instruction: null })
  bag = await bagOf()
  check('it can be taken off in play', r.status === 200 && (bag[striker.id]?.instruction ?? null) === null,
    `${r.status} ${r.json.error} ${JSON.stringify(bag)}`)
  check('...without losing the push beside it', bag[striker.id]?.push === 1, JSON.stringify(bag))
  /**
   * NO PARTIAL WRITE, AND A RETRY THAT COSTS NOTHING.
   *
   * The route writes the order and then announces it, so an announcement
   * that failed would leave the order saved while the manager was told it
   * had not been. That order IS in play -- the bag is what the engine reads
   * at the next minute -- so the failure mode is "done but reported as
   * failed", never "saved but not applied". The repair is to send it again,
   * which is why sending the same instruction twice has to be worth exactly
   * one instruction.
   */
  await call('/api/match', { id: matchId, action: 'orders', playerId: striker.id, instruction: 'behind' })
  const once = await bagOf()
  r = await call('/api/match', { id: matchId, action: 'orders', playerId: striker.id, instruction: 'behind' })
  const twice = await bagOf()
  check('sending the same instruction twice changes nothing',
    r.status === 200 && JSON.stringify(once) === JSON.stringify(twice),
    `${r.status} ${JSON.stringify(once)} vs ${JSON.stringify(twice)}`)
  check('...and it is still the only key he carries',
    Object.keys(twice[striker.id] ?? {}).join(',') === 'push,instruction'
      || Object.keys(twice[striker.id] ?? {}).join(',') === 'instruction,push'
      || Object.keys(twice[striker.id] ?? {}).join(',') === 'instruction',
    JSON.stringify(twice[striker.id]))

  // the shared rule, directly
  console.log('\nTHE RULE ITSELF')
  check("a centre-forward's choices are both", allowedFor('ST').join(',') === 'behind,hold')
  check("a winger's choice is one", allowedFor('RW').join(',') === 'behind')
  check("a centre-back's choice is to bring it out", allowedFor('CB').join(',') === 'bringout')
  check("a central midfielder's choice is to press", allowedFor('CM').join(',') === 'press')
  check('a wing-back still has none', allowedFor('LWB').length === 0)
  check('a goalkeeper still has none', allowedFor('GK').length === 0)
  check('the released two are unchanged',
    allowedFor('CF').join(',') === 'behind,hold' && allowedFor('LW').join(',') === 'behind')
  check('moving to a slot that allows it keeps it', keptAfterMove('behind', 'LW') === 'behind')
  check('moving to a slot that does not drops it', keptAfterMove('behind', 'CM') === null)
  check('nonsense is dropped', keptAfterMove('rubbish', 'ST') === null)
  check('a presser moved along the midfield keeps it', keptAfterMove('press', 'LM') === 'press')
  check('a presser dropped to centre-back loses it', keptAfterMove('press', 'CB') === null)
  check('a defender who brings it out keeps it at full-back', keptAfterMove('bringout', 'LB') === 'bringout')
  check('...and loses it in midfield', keptAfterMove('bringout', 'CM') === null)
  check('...and loses it at wing-back', keptAfterMove('bringout', 'LWB') === null)

  // ------------------------------------------------------------------ put back
  await db.query('delete from matches where id = $1', [matchId])
  await restorePlayers()
  await db.query('update clubs set claimed_by = $2 where id = $1', [club.id, club.claimed_by])
  await db.query('delete from managers where id = $1', [userId])
  await admin.auth.admin.deleteUser(userId)
  unlinkSync(SAVE)

  console.log('\nPUT BACK')
  const back = (await db.query('select claimed_by from clubs where id = $1', [club.id])).rows[0] as { claimed_by: string }
  check('the club is its own manager’s again', back.claimed_by === club.claimed_by)
  /**
   * PUT BACK means back to what this run found, not back to empty. An
   * earlier version asserted an empty column and failed the moment a
   * manager had set one before the run started -- which is the run
   * reporting its own tidiness as a fault.
   */
  const nowRows = (await db.query(
    'select id, plays, instruction, squad_role from players where club_id = $1', [club.id])).rows as
    { id: string; plays: string | null; instruction: string | null; squad_role: string }[]
  const byId = new Map(nowRows.map((r) => [r.id, r]))
  const changed = was.filter((p) => {
    const n = byId.get(p.id)
    return !n || n.plays !== p.plays || n.instruction !== p.instruction || n.squad_role !== p.squad_role
  })
  check('every player is back to what this run found', changed.length === 0,
    JSON.stringify(changed.slice(0, 3)))
  const matchGone = (await db.query('select count(*)::text n from matches where id = $1', [matchId])).rows[0] as { n: string }
  check('the staged match is gone', matchGone.n === '0')

  await db.end()
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
