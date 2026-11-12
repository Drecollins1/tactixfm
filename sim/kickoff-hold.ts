/**
 * Tactix FM — a fixture that waits for its own club's earlier match
 *
 *   node sim/bench-dev.mjs                 (or: npx next dev -p 3031 here)
 *   npx --yes tsx sim/kickoff-hold.ts
 *   npx --yes tsx sim/kickoff-hold.ts restore      (after a crash)
 *
 * WHAT THIS IS FOR (chat 95, approved by Ola). A suspension is imposed from
 * a COMPLETED match. Until a club's earlier match has finished and been
 * through discipline, nobody knows who is suspended -- so a side picked in
 * that gap can contain a man who was sent off in it. lib/kickoffGate.ts
 * holds that one fixture until the question can be answered, and every other
 * club plays on.
 *
 * THE FOUR HOLES IT CLOSES, which are the four I reported:
 *
 *   1. an earlier match of that club still being played
 *   2. the 50-match backlog limit in apply_due_discipline
 *   3. a discipline pass that failed (it is not allowed to fail the run)
 *   4. /api/play, the Play button, which has no discipline pass of its own
 *
 * 2, 3 and 4 are the same question asked of the DATABASE instead of the
 * pass: has every earlier league match of these two clubs been through
 * discipline? So the sections below stage exactly that state -- a completed
 * match with discipline_applied false -- rather than trying to break the
 * pass, because the state is what the gate reads and the cause does not
 * matter to it.
 *
 * AND A FRIENDLY IS NOT HELD, and plays a suspended man: section 4.
 *
 * THE BENCH ONLY. The server is asked which project it is on at /dev/host
 * before anything is written; every row touched is recorded to
 * .kickoff-hold/ first and put back in a `finally`, on Ctrl-C, or
 * afterwards with `restore`, and read back field by field.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import fs from 'node:fs'
import path from 'node:path'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'

const ROOT = path.join(import.meta.dirname ?? __dirname, '..')
const OUT = process.env.E2E_OUT ?? path.join(ROOT, '.kickoff-hold')
const RECORDED = path.join(OUT, 'before.json')
const BASE = process.env.E2E_BASE ?? 'http://localhost:3031'
const command = process.argv.slice(2).find((a) => !a.startsWith('-')) ?? 'run'

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
let failures = 0
let passes = 0
const ok = (name: string, pass: boolean, got = '') => {
  say(`   ${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : '   -- ' + got}`)
  if (pass) passes++; else failures++
  return pass
}

function readEnvFile(name: string): Record<string, string> {
  const file = path.join(ROOT, name)
  if (!fs.existsSync(file)) throw new Error(`${name} is missing.`)
  const out: Record<string, string> = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at < 1 || line.trim().startsWith('#')) continue
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
  }
  return out
}

const test = readEnvFile('.env.test.local')
const SUPA = test.TEST_SUPABASE_URL ?? ''
const SECRET = test.TEST_SUPABASE_SECRET_KEY ?? ''
const ANON = test.TEST_SUPABASE_ANON_KEY ?? ''
if (!SUPA.includes(BENCH_REF) || SUPA.includes(PRODUCTION_REF) || !SECRET || !ANON) {
  console.error(`REFUSING TO RUN: .env.test.local is not the bench (${BENCH_REF}).`)
  process.exit(2)
}
const CRON = readEnvFile('.env.local').CRON_SECRET ?? ''
const db: SupabaseClient = createClient(SUPA, SECRET, { auth: { persistSession: false } })

type Row = Record<string, unknown>

/** every field any section below writes, so the recording can put it back */
const MUTABLE = [
  'status', 'started_at', 'full_time_at', 'engine_state', 'commentary', 'match_stats',
  'home_score', 'away_score', 'ht_home_score', 'ht_away_score',
  'home_formation', 'away_formation', 'home_queue', 'away_queue',
  'paused_until', 'pause_requests', 'pause_started_at', 'pause_minute', 'subs_used', 'ready',
  'stats_applied', 'fatigue_applied', 'discipline_applied', 'lineup_before', 'match_date',
  /* section 4 turns a league fixture into a friendly and back */
  'league_id', 'is_friendly', 'round',
] as const

const PLAYER_COLS =
  'id, name, position, plays, squad_role, overall_rating, freshness, push, injured_for,'
  + ' yellows_season, ban_matches, ban_since, ban_reason, bans'

interface Man {
  id: string; name: string; position: string; plays: string | null
  squad_role: string; overall_rating: number; freshness: number | null
  push: number | null; injured_for: number | null
  yellows_season: number | null; ban_matches: number | null
  ban_since: string | null; ban_reason: string | null; bans: unknown
}

interface Parked { id: string; match_date: string }
interface TableRow { league_id: string; club_id: string; row: Row }
interface Saved {
  matches: Row[]
  players: Man[]
  otherClubs: string[]
  others: Man[]
  parked: Parked[]
  table: TableRow[]
  managerId: string | null
  coins: number | null
}

async function squadOf(clubId: string): Promise<Man[]> {
  const { data } = await db.from('players').select(PLAYER_COLS).eq('club_id', clubId).order('id')
  return (data ?? []) as unknown as Man[]
}

async function matchRow(id: string): Promise<Row | null> {
  const { data } = await db.from('matches').select('*').eq('id', id).maybeSingle()
  return (data ?? null) as Row | null
}

async function putBack(s: Saved): Promise<boolean> {
  let off = 0
  for (const m of s.matches) {
    const patch: Row = {}
    for (const k of MUTABLE) patch[k] = (m as Row)[k] ?? null
    await db.from('matches').update(patch).eq('id', m.id as string)
  }
  for (const p of [...s.players, ...s.others]) {
    await db.from('players').update({
      squad_role: p.squad_role, freshness: p.freshness, push: p.push,
      injured_for: p.injured_for, plays: p.plays,
      yellows_season: p.yellows_season, ban_matches: p.ban_matches,
      ban_since: p.ban_since, ban_reason: p.ban_reason, bans: p.bans ?? [],
    }).eq('id', p.id)
  }
  for (const f of s.parked) {
    await db.from('matches').update({ match_date: f.match_date }).eq('id', f.id)
  }
  for (const t of s.table) {
    await db.from('league_clubs').update(t.row)
      .eq('league_id', t.league_id).eq('club_id', t.club_id)
  }
  if (s.managerId && s.coins !== null) {
    await db.from('managers').update({ coins: s.coins }).eq('id', s.managerId)
  }

  /* and read it back, field by field */
  for (const m of s.matches) {
    const now = await matchRow(m.id as string)
    for (const k of MUTABLE) {
      const want = JSON.stringify((m as Row)[k] ?? null)
      const got = JSON.stringify((now as Row | null)?.[k] ?? null)
      if (want !== got) { off++; say(`   OFF  match ${String(m.id).slice(0, 8)}.${k}`) }
    }
  }
  for (const p of [...s.players, ...s.others]) {
    const { data } = await db.from('players').select(PLAYER_COLS).eq('id', p.id).maybeSingle()
    const now = (data ?? {}) as Row
    for (const k of ['squad_role', 'ban_matches', 'ban_since', 'ban_reason', 'yellows_season', 'bans'] as const) {
      const want = JSON.stringify((p as unknown as Row)[k] ?? (k === 'bans' ? [] : null))
      const got = JSON.stringify(now[k] ?? (k === 'bans' ? [] : null))
      if (want !== got) { off++; say(`   OFF  player ${p.name}.${k}`) }
    }
  }
  say(`   ${s.matches.length} matches and ${s.players.length + s.others.length} players`
    + ` read back, ${off} field(s) not as recorded`)
  return off === 0
}

if (command === 'restore') {
  void (async () => {
    if (!fs.existsSync(RECORDED)) throw new Error(`nothing recorded at ${RECORDED}`)
    const good = await putBack(JSON.parse(fs.readFileSync(RECORDED, 'utf8')) as Saved)
    say(good ? 'put back from the recording.' : 'PUT BACK INCOMPLETE')
    process.exit(good ? 0 : 1)
  })()
} else {

void (async () => {
  fs.mkdirSync(OUT, { recursive: true })
  say(`A FIXTURE THAT WAITS FOR ITS OWN CLUB   ${new Date().toISOString()}`)
  say(`   project ${new URL(SUPA).hostname.split('.')[0]} (the bench) · server ${BASE}`)

  const hostPage = await fetch(`${BASE}/dev/host`).then((r) => r.text())
    .catch((e: Error) => { throw new Error(`no dev server at ${BASE}: ${e.message}`) })
  if (hostPage.includes(PRODUCTION_REF)) {
    console.error('REFUSING TO RUN: that dev server is on PRODUCTION. Nothing was written.')
    process.exit(2)
  }
  if (!hostPage.includes(BENCH_REF)) {
    console.error(`REFUSING TO RUN: ${BASE}/dev/host did not name the bench.`)
    process.exit(2)
  }
  say('   the server names the bench at /dev/host')

  const who = readEnvFile('.bench-test-account.local')
  const pub = createClient(SUPA, ANON, { auth: { persistSession: false } })
  const { data: signed, error: bad } = await pub.auth
    .signInWithPassword({ email: who.EMAIL ?? '', password: who.PASSWORD ?? '' })
  if (bad || !signed.session) throw new Error('the bench test account could not sign in')
  const token = signed.session.access_token

  const { data: club } = await db.from('clubs')
    .select('id, name, claimed_by, manager_id')
    .eq('manager_id', signed.session.user.id).maybeSingle()
  if (!club) throw new Error('that test manager has no club on the bench')

  /* ---- two fixtures of his, and one of two other clubs ---------------- */
  const { data: his } = await db.from('matches')
    .select('*').eq('home_club_id', club.id).eq('status', 'scheduled')
    .not('league_id', 'is', null).order('match_date').limit(2)
  if (!his || his.length < 2) throw new Error('needs two scheduled home league fixtures')
  const [BLOCKER, HELD] = his as Row[]

  /**
   * AND IT MUST SHARE NO CLUB WITH EITHER OF THEM.
   *
   * The first version of this asked only that the fixture was not his own
   * club's, and picked one involving the AWAY club of the held fixture --
   * so once it kicked off, the held fixture was waiting for IT, and two
   * later sections were measuring the wrong hold. The gate looks at both
   * clubs of a fixture, so a control has to be clear of both.
   */
  const involved = new Set([BLOCKER, HELD]
    .flatMap((f) => [String(f.home_club_id), String(f.away_club_id)]))
  const { data: elsewhere } = await db.from('matches')
    .select('*').eq('status', 'scheduled').not('league_id', 'is', null)
    .order('match_date').limit(60)
  const OTHER = (elsewhere as Row[] | null ?? []).find((f) =>
    !involved.has(String(f.home_club_id)) && !involved.has(String(f.away_club_id)))
  if (!OTHER) throw new Error('needs a scheduled fixture of two uninvolved clubs')

  say(`   ${club.name}: blocker ${String(BLOCKER.id).slice(0, 8)},`
    + ` held ${String(HELD.id).slice(0, 8)} · elsewhere ${String(OTHER.id).slice(0, 8)}`)

  /* ---- everything that will be written, recorded first ---------------- */
  const mine = [BLOCKER, HELD, OTHER]
  const ourIds = new Set(mine.map((f) => String(f.id)))
  const reach = new Date(Date.now() + 2 * 24 * 3600_000).toISOString()
  const { data: dueSoon } = await db.from('matches')
    .select('id, match_date').eq('status', 'scheduled').lte('match_date', reach)
  const parked: Parked[] = (dueSoon ?? [])
    .filter((m) => !ourIds.has(String(m.id)))
    .map((m) => ({ id: String(m.id), match_date: String(m.match_date) }))

  /* a live match anywhere would be advanced by the tick, which is somebody
     else's football and not ours to move */
  const { data: alreadyLive } = await db.from('matches')
    .select('id').eq('status', 'live').limit(5)
  if ((alreadyLive ?? []).length > 0) {
    throw new Error(`the bench has ${(alreadyLive ?? []).length} live match(es):`
      + ' let them finish, or this run would advance them')
  }

  const otherClubs = [...new Set(mine
    .flatMap((f) => [String(f.home_club_id), String(f.away_club_id)])
    .filter((id) => id !== String(club.id)))]
  const others: Man[] = []
  for (const id of otherClubs) others.push(...await squadOf(id))

  const table: TableRow[] = []
  for (const f of mine) {
    for (const cid of [String(f.home_club_id), String(f.away_club_id)]) {
      if (table.some((t) => t.league_id === String(f.league_id) && t.club_id === cid)) continue
      const { data: r } = await db.from('league_clubs')
        .select('played, won, drawn, lost, forfeited, goals_for, goals_against, points')
        .eq('league_id', f.league_id as string).eq('club_id', cid).maybeSingle()
      if (r) table.push({ league_id: String(f.league_id), club_id: cid, row: r as Row })
    }
  }
  const managerId = (club.manager_id as string | null) ?? null
  const { data: mgr } = managerId
    ? await db.from('managers').select('coins').eq('id', managerId).maybeSingle()
    : { data: null }

  const saved: Saved = {
    matches: mine, players: await squadOf(club.id as string), otherClubs, others,
    parked, table, managerId, coins: (mgr?.coins as number | null) ?? null,
  }
  fs.writeFileSync(RECORDED, JSON.stringify(saved, null, 1))
  say(`   recorded: 3 fixtures, ${saved.players.length} players,`
    + ` ${others.length} at the other clubs, ${parked.length} fixture date(s),`
    + ` ${table.length} table row(s)`)

  const outOfReach = new Date(Date.now() + 30 * 24 * 3600_000).toISOString()
  for (const f of parked) {
    await db.from('matches').update({ match_date: outOfReach }).eq('id', f.id)
  }
  say(`   ${parked.length} other fixture(s) moved out of reach for the run`)

  let restored = false
  const restore = async () => {
    if (restored) return
    restored = true
    rule('PUTTING THE BENCH BACK')
    const good = await putBack(saved)
    if (good) fs.rmSync(RECORDED, { force: true })
    else say(`   LEFT ${RECORDED} IN PLACE: put it back with "restore"`)
  }
  process.on('SIGINT', () => { void restore().then(() => process.exit(130)) })

  /* ---------------------------------------------------------- helpers -- */
  const tick = async () => {
    const r = await fetch(`${BASE}/api/simulate-due`, {
      method: 'POST', headers: { Authorization: `Bearer ${CRON}` },
    })
    if (!r.ok) throw new Error(`the scheduler refused: ${r.status}`)
    return r.json() as Promise<Row>
  }
  interface PlayReply {
    status: number
    ok?: boolean
    waiting?: boolean
    why?: string
    error?: string
    walkover?: boolean
  }
  const play = async (id: string): Promise<PlayReply> => {
    const r = await fetch(`${BASE}/api/play`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId: id }),
    })
    return { status: r.status, ...(await r.json() as Row) } as PlayReply
  }
  const ago = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString()
  const ahead = (mins: number) => new Date(Date.now() + mins * 60_000).toISOString()
  const waitingFor = (reply: Row, id: string) =>
    ((reply.waitingDetail ?? []) as { matchId: string; why: string; said: string }[])
      .find((w) => w.matchId === id)

  /**
   * THE BLOCKER, PARKED LIVE AND INERT.
   *
   * status 'live' is the real failure case -- a reveal that has stuck -- but
   * a live row would be advanced by moveLive and then completed by
   * finish_matches, which is the thing being prevented. moveLive and
   * restoreFinished both ask for stats_applied false, and finish_matches
   * waits for full_time_at, so a live row with stats_applied true and a full
   * time an hour away sits exactly where it is put while the gate reads it.
   */
  const parkLive = async () => {
    await db.from('matches').update({
      status: 'live', match_date: ago(30), started_at: ago(10),
      full_time_at: ahead(60), stats_applied: true, discipline_applied: false,
      commentary: [], lineup_before: null,
    }).eq('id', BLOCKER.id as string)
  }
  const dueNow = async (id: string) => {
    await db.from('matches').update({
      status: 'scheduled', match_date: ago(3), started_at: null, full_time_at: null,
      engine_state: null, commentary: null, lineup_before: null,
      home_score: null, away_score: null, stats_applied: false,
      fatigue_applied: false, discipline_applied: false, paused_until: null,
    }).eq('id', id)
  }

  try {
    /* ================================================== 1. the hold ==== */
    rule('1. A FIXTURE WAITS WHILE ITS OWN CLUB IS STILL PLAYING')
    await parkLive()
    await dueNow(HELD.id as string)
    await dueNow(OTHER.id as string)

    const first = await tick()
    const held1 = waitingFor(first, HELD.id as string)
    ok('the scheduler reports it as waiting, not failed',
      !!held1 && first.failed === 0, JSON.stringify({
        waiting: first.waiting, failed: first.failed, errors: first.errors,
      }).slice(0, 200))
    ok('and says what it is waiting for',
      held1?.why === 'EARLIER_MATCH_LIVE', held1?.why ?? 'nothing')
    ok('in words a manager can read, naming his club',
      !!held1 && held1.said.includes(club.name as string)
      && /still being played/.test(held1.said), held1?.said ?? '')
    const afterHold = await matchRow(HELD.id as string)
    ok('the fixture is left SCHEDULED, so the next tick finds it again',
      afterHold?.status === 'scheduled', String(afterHold?.status))
    ok('and nothing of it was half-started',
      afterHold?.started_at === null && afterHold?.lineup_before === null,
      `started_at ${String(afterHold?.started_at)}`)

    /* ---- and the rest of the league plays on ------------------------- */
    const theirs = await matchRow(OTHER.id as string)
    ok('ANOTHER CLUB\'S fixture kicked off in the same tick',
      theirs?.status === 'live' || theirs?.status === 'in_progress',
      String(theirs?.status))
    ok('so one hold is one fixture, not the round',
      (first.played as number) >= 1, `played ${String(first.played)}`)

    /* ================================================ 2. the button ==== */
    rule('2. AND THE PLAY BUTTON GETS THE SAME ANSWER')
    const pressed = await play(HELD.id as string)
    ok('the Play button refuses, and says it is waiting',
      pressed.status === 409 && pressed.waiting === true,
      `${pressed.status} ${JSON.stringify(pressed).slice(0, 160)}`)
    ok('with the same reason as the scheduler',
      pressed.why === 'EARLIER_MATCH_LIVE', String(pressed.why))
    ok('and the manager is told why in a sentence',
      typeof pressed.error === 'string' && /still being played/.test(pressed.error as string),
      String(pressed.error).slice(0, 140))
    ok('the fixture is still scheduled afterwards',
      (await matchRow(HELD.id as string))?.status === 'scheduled')

    /* the moment between a claim and a save is just as unfinished */
    await db.from('matches').update({ status: 'in_progress' }).eq('id', BLOCKER.id as string)
    const midClaim = await play(HELD.id as string)
    ok('a fixture of theirs mid-kickoff holds it too',
      midClaim.status === 409 && midClaim.why === 'EARLIER_MATCH_LIVE',
      `${midClaim.status} ${String(midClaim.why)}`)

    /* ======================================= 3. discipline outstanding == */
    rule('3. AND WHILE AN EARLIER RESULT HAS NOT BEEN THROUGH DISCIPLINE')
    /**
     * THE STATE, NOT THE CAUSE. A completed league match with
     * discipline_applied false is what the 50-match cap leaves behind, what
     * a failed pass leaves behind, and what the Play button can walk into
     * between ticks. The gate reads the state, so one staging covers all
     * three.
     */
    const RED = saved.players.find((p) => p.position !== 'GK')!
    await db.from('matches').update({
      status: 'completed', match_date: ago(40), started_at: ago(50),
      full_time_at: ago(40), stats_applied: true, discipline_applied: false,
      home_score: 1, away_score: 0,
      commentary: [{
        minute: 55, type: 'red_card', redKind: 'straight', team: 'home',
        player: RED.name, playerId: RED.id, commentary: `${RED.name}.`,
      }],
      lineup_before: null,
    }).eq('id', BLOCKER.id as string)

    const owing = await play(HELD.id as string)
    ok('the Play button waits for the result to be settled',
      owing.status === 409 && owing.why === 'DISCIPLINE_OUTSTANDING',
      `${owing.status} ${String(owing.why)}`)
    ok('and says so without naming a card, a score or a player',
      typeof owing.error === 'string'
      && /still being settled/.test(owing.error as string)
      && !(owing.error as string).includes(RED.name)
      && !/red|card|sent off|1-0/i.test(owing.error as string),
      String(owing.error).slice(0, 140))
    ok('he is not suspended yet, because nothing has been imposed',
      ((await db.from('players').select('ban_matches').eq('id', RED.id).maybeSingle())
        .data?.ban_matches ?? 0) === 0)

    /* ==================================== 4. a friendly is not held ==== */
    rule('4. A FRIENDLY IS NOT HELD, AND PLAYS A SUSPENDED MAN')
    /**
     * A friendly neither generates nor serves a suspension, so there is
     * nothing about an earlier match that could change who may play in it
     * (chat 95, approved by Ola). The blocker is left exactly as it is --
     * completed, undisciplined, which held the league fixture a moment ago
     * -- and the same fixture is turned into a friendly.
     *
     * AND HE IS IN THE ELEVEN. A ban of three is put on him by hand and he
     * is picked, which 095 allows and 091 refused. The friendly must play
     * him: no cover takes him out, his ban is untouched, and the team sheet
     * the engine writes has him on it.
     */
    await db.from('players').update({
      ban_matches: 3, ban_reason: 'straight-red', ban_since: ago(60),
      bans: [{ since: ago(60), matches: 3, why: 'straight-red' }],
    }).eq('id', RED.id)

    const squadNow = await squadOf(club.id as string)
    const xi = [
      squadNow.find((p) => p.position === 'GK')!.id,
      RED.id,
      ...squadNow.filter((p) => p.position !== 'GK' && p.id !== RED.id)
        .slice(0, 9).map((p) => p.id),
    ]
    const bench = squadNow.filter((p) => !xi.includes(p.id)).slice(0, 5).map((p) => p.id)
    const { error: pickErr } = await db.rpc('set_lineup', {
      p_club_id: club.id, p_xi: xi, p_bench: bench,
    })
    ok('a suspended man can be PICKED now, which 091 refused',
      !pickErr, pickErr?.message ?? 'saved')

    await db.from('matches').update({
      league_id: null, is_friendly: true, round: null,
    }).eq('id', HELD.id as string)
    await dueNow(HELD.id as string)
    await db.from('matches').update({
      league_id: null, is_friendly: true, round: null,
    }).eq('id', HELD.id as string)

    const friendly = await play(HELD.id as string)
    ok('the friendly kicks off although the league fixture could not',
      friendly.status === 200 && friendly.ok === true,
      `${friendly.status} ${JSON.stringify(friendly).slice(0, 160)}`)

    const friendlyRow = await matchRow(HELD.id as string)
    const sheet = (friendlyRow?.lineup_before ?? null) as
      { home?: { xi?: string[] }; away?: { xi?: string[] } } | null
    const side = friendlyRow?.home_club_id === club.id ? sheet?.home : sheet?.away
    ok('and he is on the team sheet it wrote: he played',
      (side?.xi ?? []).includes(RED.id), JSON.stringify(side?.xi ?? []).slice(0, 120))
    const afterFriendly = (await db.from('players')
      .select('ban_matches, squad_role, bans').eq('id', RED.id).maybeSingle()).data as Row
    ok('nobody covered him out of it',
      afterFriendly.squad_role === 'Starting XI', String(afterFriendly.squad_role))
    ok('and the friendly served none of his ban',
      (afterFriendly.ban_matches as number) === 3, String(afterFriendly.ban_matches))

    /* ================================= 5. recovery, exactly once ======= */
    rule('5. AND WHEN THE EARLIER RESULT IS SETTLED, IT STARTS ONCE')
    /**
     * The hold lifts by itself: the scheduler's own discipline pass runs
     * before any kickoff in the same tick, so the fixture it held a minute
     * ago kicks off in the tick that settles the result.
     *
     * TWO TICKS AT ONCE, because recovery is the moment a fixture is most
     * likely to be started twice: both runs find it due and unheld within
     * milliseconds of each other. playMatch claims it with
     * `status = 'scheduled'` guarded, and the gate runs BEFORE that claim,
     * so the claim is still the thing that decides.
     */
    await db.from('matches').update({
      league_id: BLOCKER.league_id, is_friendly: false, round: HELD.round,
    }).eq('id', HELD.id as string)
    await dueNow(HELD.id as string)
    await db.from('players').update({ squad_role: RED.squad_role }).eq('id', RED.id)
    /* the hand-set ban section 4 needed is cleared, so what is counted
       below is the sending-off this completion imposes and nothing else */
    await db.from('players').update({
      ban_matches: 0, ban_since: null, ban_reason: null, bans: [],
    }).eq('id', RED.id)

    const [tickA, tickB] = await Promise.all([tick(), tick()])
    const blocker = await matchRow(BLOCKER.id as string)
    ok('the earlier result has been through discipline',
      blocker?.discipline_applied === true, String(blocker?.discipline_applied))
    const banned = (await db.from('players').select('ban_matches, bans')
      .eq('id', RED.id).maybeSingle()).data as Row
    ok('his sending-off was imposed ONCE, not once per tick',
      banned.ban_matches === 3, `${String(banned.ban_matches)} ·`
      + ` ${JSON.stringify(banned.bans)}`)

    const started = await matchRow(HELD.id as string)
    ok('the fixture that was waiting has kicked off',
      started?.status === 'live' || started?.status === 'in_progress',
      String(started?.status))
    const playedIn = [tickA, tickB]
      .map((t) => ((t.results ?? []) as { matchId?: string }[])
        .filter((r) => r.matchId === HELD.id).length)
    ok('and exactly one of the two ticks started it',
      playedIn[0] + playedIn[1] === 1, `tick A ${playedIn[0]}, tick B ${playedIn[1]}`)
    /**
     * AND THE RUN THAT LOST THE RACE SAYS SO WITHOUT CALLING IT A FAULT.
     *
     * This is what the first run of this test found: the loser reported
     * "That match is already being played" as a FAILED match, which put it
     * in the failures and would have alerted Ola every time two ticks
     * overlapped on a kickoff -- telling him about the scheduler working.
     * It is now a hold of its own, ANOTHER_RUN_HAS_IT, and no alert.
     */
    const stillWaiting = [tickA, tickB]
      .map((t) => waitingFor(t, HELD.id as string)?.why ?? '-')
    ok('neither tick failed it or awarded it',
      (tickA.failed as number) === 0 && (tickB.failed as number) === 0
      && (tickA.walkovers as number) === 0 && (tickB.walkovers as number) === 0,
      JSON.stringify({ a: tickA.errors, b: tickB.errors }).slice(0, 180))
    ok('the run that lost the race reports a hold, not a fault',
      stillWaiting.filter((w) => w === 'ANOTHER_RUN_HAS_IT').length === 1,
      stillWaiting.join(' / '))
    say(`   the two ticks said: ${stillWaiting.join(' / ')}`
      + ` · played ${String(tickA.played)} and ${String(tickB.played)}`)
    ok('and the man who was sent off was covered out of it',
      ((await db.from('players').select('squad_role').eq('id', RED.id).maybeSingle())
        .data?.squad_role) === 'Reserve',
      String((await db.from('players').select('squad_role').eq('id', RED.id)
        .maybeSingle()).data?.squad_role))
  } finally {
    await restore()
  }

  say()
  say('='.repeat(64))
  if (failures) {
    say(`${passes} passed, ${failures} FAILED`)
    process.exit(1)
  }
  say(`Every check passed (${passes}).`)
})().catch((e: unknown) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})

}
