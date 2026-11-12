/**
 * Tactix FM — the real match journey, with cards on it
 *
 *   1) a dev server on the BENCH:   npx next dev -p 3031
 *   2) npx --yes tsx sim/discipline-journey.ts
 *      npx --yes tsx sim/discipline-journey.ts restore     (after a crash)
 *
 * WHAT THIS IS FOR, AND WHAT sim/discipline-e2e.ts IS NOT.
 *
 * discipline-e2e calls apply_match_discipline and clear_discipline_at_rollover
 * directly and proves the policy. That is not the same as proving the GAME
 * does it. Ola, 11 November: "Verify the actual integration, not just direct
 * calls to the new SQL functions." So nothing below calls the discipline
 * functions to make something happen: the scheduler is driven at
 * /api/simulate-due with the bench's own CRON_SECRET and the rollover at
 * /api/rollover, exactly as the cron does, and the questions are asked of the
 * rows afterwards.
 *
 * The two exceptions are stated where they occur and are both about creating
 * a condition rather than testing one: a concurrency check fires two
 * apply_match_discipline calls at once, because two overlapping HTTP ticks
 * cannot be made to collide on demand, and the permission section asks the
 * database directly because that is where a grant lives.
 *
 * THE BENCH ONLY. The project ref is checked by name before the first write;
 * the dev server is asked through its own routes whether it is on the bench;
 * every row touched is recorded to .discipline-journey/ first and put back in
 * a `finally`, on Ctrl-C, or afterwards with `restore`.
 *
 * WHAT IS RECORDED AND PUT BACK: the club, its players, the opponents'
 * players, the fixtures used, every other fixture that was moved out of
 * reach, the league table rows those fixtures touch, the manager's coins, the
 * closed season's discipline_cleared_at, and the notices the run raises.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { Client } from 'pg'
/* Auto-pick lives in the browser: app/squad/page.tsx calls these two and
   posts the answer, so asking what Auto-pick does with a suspended man
   means calling the same functions and posting the same way. Since 095 he
   CAN be picked -- he may play a friendly -- and these two rank him last,
   so the question here is whether they reach for him while eleven eligible
   men are available. */
import { bestEleven, bestBench, type Candidate } from '../lib/squadShape'
import { FORMATIONS } from '../lib/engine/match-engine'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'

const ROOT = path.join(import.meta.dirname ?? __dirname, '..')
const OUT = process.env.E2E_OUT ?? path.join(ROOT, '.discipline-journey')
const RECORDED = path.join(OUT, 'before.json')
const BASE = process.env.E2E_BASE ?? 'http://localhost:3031'
const command = process.argv.slice(2).find((a) => !a.startsWith('-')) ?? 'run'
const KEEP = process.argv.includes('--keep')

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
const PG = test.TEST_PG ?? ''
if (!SUPA.includes(BENCH_REF) || SUPA.includes(PRODUCTION_REF) || !SECRET || !ANON) {
  console.error(`REFUSING TO RUN: .env.test.local is not the bench (${BENCH_REF}).`)
  process.exit(2)
}
if (!PG.includes(BENCH_REF) || PG.includes(PRODUCTION_REF)) {
  console.error('REFUSING TO RUN: TEST_PG is not the bench.')
  process.exit(2)
}
/* the dev server's own secret, read and never printed */
const CRON = readEnvFile('.env.local').CRON_SECRET ?? ''
const db: SupabaseClient = createClient(SUPA, SECRET, { auth: { persistSession: false } })

type Row = Record<string, unknown>

const MUTABLE = [
  'status', 'started_at', 'full_time_at', 'engine_state', 'commentary', 'match_stats',
  'home_score', 'away_score', 'ht_home_score', 'ht_away_score', 'home_orders', 'away_orders',
  'home_formation', 'away_formation', 'home_queue', 'away_queue', 'home_tactic', 'away_tactic',
  'paused_until', 'pause_requests', 'pause_started_at', 'pause_minute', 'subs_used', 'ready',
  'stats_applied', 'fatigue_applied', 'discipline_applied', 'lineup_before', 'match_date',
  /* section 8 moves a fixture into the closed season on purpose */
  'season_id',
] as const

interface Man {
  id: string; name: string; position: string; plays: string | null
  squad_role: string; overall_rating: number; freshness: number | null
  push: number | null; injured_for: number | null
  yellows_season: number | null; ban_matches: number | null
  ban_since: string | null; ban_reason: string | null
  /** the sanctions he carries, one per offence (092) */
  bans: unknown
}

const PLAYER_COLS =
  'id, name, position, plays, squad_role, overall_rating, freshness, push, injured_for,'
  + ' yellows_season, ban_matches, ban_since, ban_reason, bans'

async function squadOf(clubId: string): Promise<Man[]> {
  const { data, error } = await db.from('players').select(PLAYER_COLS).eq('club_id', clubId)
  if (error) throw new Error(`could not read a squad: ${error.message}`)
  return (data ?? []) as unknown as Man[]
}

interface Parked { id: string; match_date: string }
interface TableRow { league_id: string; club_id: string; row: Row }
interface Saved {
  clubId: string; club: Row
  matches: Row[]
  players: Man[]
  others: Man[]
  otherClubs: string[]
  parked: Parked[]
  table: TableRow[]
  managerId: string | null
  coins: number | null
  season: { id: string; discipline_cleared_at: string | null; aged_at: string | null } | null
  from?: string
}

const TABLE_COLS = ['played', 'won', 'drawn', 'lost', 'forfeited',
  'goals_for', 'goals_against', 'points'] as const

async function putBack(saved: Saved) {
  await db.from('clubs').update({
    selected_formation: saved.club.selected_formation,
    selected_tactic: saved.club.selected_tactic,
  }).eq('id', saved.clubId)

  for (const p of [...saved.players, ...(saved.others ?? [])]) {
    await db.from('players').update({
      squad_role: p.squad_role, plays: p.plays, push: p.push,
      freshness: p.freshness, injured_for: p.injured_for,
      yellows_season: p.yellows_season ?? 0, ban_matches: p.ban_matches ?? 0,
      ban_since: p.ban_since, ban_reason: p.ban_reason,
      bans: p.bans ?? [],
    }).eq('id', p.id)
  }
  for (const m of saved.matches) {
    const patch: Row = {}
    for (const k of MUTABLE) patch[k] = m[k]
    await db.from('matches').update(patch).eq('id', m.id as string)
  }
  for (const f of saved.parked ?? []) {
    await db.from('matches').update({ match_date: f.match_date }).eq('id', f.id)
  }
  /* the league table those fixtures moved */
  for (const t of saved.table ?? []) {
    const patch: Row = {}
    for (const k of TABLE_COLS) patch[k] = t.row[k]
    await db.from('league_clubs').update(patch)
      .eq('league_id', t.league_id).eq('club_id', t.club_id)
  }
  /* and the coins a completed match paid */
  if (saved.managerId && saved.coins !== null) {
    await db.from('managers').update({ coins: saved.coins }).eq('id', saved.managerId)
  }
  /* the season's watermark, which this run moves on purpose */
  if (saved.season) {
    await db.from('seasons')
      .update({
        discipline_cleared_at: saved.season.discipline_cleared_at,
        /* put the ageing claim back exactly as it was: the run borrows it to
           keep /api/rollover from ageing the whole bench */
        aged_at: saved.season.aged_at,
      })
      .eq('id', saved.season.id)
  }
  if (saved.from) {
    await db.from('notifications').delete()
      .eq('club_id', saved.clubId).eq('kind', 'squad_covered').gte('created_at', saved.from)
  }

  /* ---- read every recorded row back out, field by field ---------------- */
  const seen = new Map<string, Man>()
  for (const id of new Set([saved.clubId, ...(saved.otherClubs ?? [])])) {
    for (const p of await squadOf(id)) seen.set(p.id, p)
  }
  const backAgain = (list: Man[]) => list.filter((p) => {
    const n = seen.get(p.id)
    return !(n && n.squad_role === p.squad_role && (n.plays ?? null) === (p.plays ?? null)
      && (n.injured_for ?? 0) === (p.injured_for ?? 0) && (n.push ?? 0) === (p.push ?? 0)
      && (n.freshness ?? null) === (p.freshness ?? null)
      && (n.yellows_season ?? 0) === (p.yellows_season ?? 0)
      && (n.ban_matches ?? 0) === (p.ban_matches ?? 0)
      && (n.ban_reason ?? null) === (p.ban_reason ?? null)
      && JSON.stringify(n.bans ?? []) === JSON.stringify(p.bans ?? []))
  })
  const offMine = backAgain(saved.players)
  const offTheirs = backAgain(saved.others ?? [])
  say(`   this club: ${saved.players.length} players read back, ${offMine.length} not as recorded`)
  say(`   opponents: ${(saved.others ?? []).length} players read back, ${offTheirs.length} not as recorded`)
  for (const p of [...offMine, ...offTheirs].slice(0, 5)) {
    const n = seen.get(p.id)
    say(`      ${p.name}: role ${n?.squad_role} (was ${p.squad_role}),`
      + ` ban ${n?.ban_matches ?? 0} (was ${p.ban_matches ?? 0}),`
      + ` yellows ${n?.yellows_season ?? 0} (was ${p.yellows_season ?? 0})`)
  }

  let parkedBack = 0
  for (const f of saved.parked ?? []) {
    const { data: r } = await db.from('matches').select('match_date').eq('id', f.id).maybeSingle()
    if (r?.match_date === f.match_date) parkedBack++
  }
  say(`   fixtures put back out of the way and returned: ${parkedBack} of ${(saved.parked ?? []).length}`)

  let tableBack = 0
  for (const t of saved.table ?? []) {
    const { data: r } = await db.from('league_clubs').select('played, won, drawn, lost, forfeited, goals_for, goals_against, points')
      .eq('league_id', t.league_id).eq('club_id', t.club_id).maybeSingle()
    if (r && TABLE_COLS.every((k) => (r as Row)[k] === t.row[k])) tableBack++
  }
  say(`   league table rows back to the recorded value: ${tableBack} of ${(saved.table ?? []).length}`)

  for (const m of saved.matches) {
    const { data: r } = await db.from('matches')
      .select('status, discipline_applied, stats_applied').eq('id', m.id as string).maybeSingle()
    say(`   fixture ${String(m.id).slice(0, 8)} back to ${r?.status}`
      + ` · discipline_applied ${r?.discipline_applied} · stats_applied ${r?.stats_applied}`)
  }

  const good = offMine.length === 0 && offTheirs.length === 0
    && parkedBack === (saved.parked ?? []).length
    && tableBack === (saved.table ?? []).length
  say(`   restored: ${good}`)
  return good
}

if (command === 'restore') {
  void (async () => {
    if (!fs.existsSync(RECORDED)) { console.error('nothing to restore'); process.exit(1) }
    const good = await putBack(JSON.parse(fs.readFileSync(RECORDED, 'utf8')) as Saved)
    if (good) fs.rmSync(RECORDED, { force: true })
    process.exit(good ? 0 : 1)
  })()
} else {

void (async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const startedAt = new Date().toISOString()
  say(`THE REAL MATCH JOURNEY, WITH CARDS ON IT   ${new Date().toISOString()}`)
  say(`   project ${new URL(SUPA).hostname.split('.')[0]} (the bench) · server ${BASE}`)

  /* ---- the dev server is on the bench, asked of the server ------------- */
  const hostPage = await fetch(`${BASE}/dev/host`).then((r) => r.text())
    .catch((e: Error) => { throw new Error(`no dev server at ${BASE}: ${e.message}`) })
  if (hostPage.includes(PRODUCTION_REF)) {
    console.error('REFUSING TO RUN: that dev server is on PRODUCTION. Nothing was written.')
    process.exit(2)
  }
  if (!hostPage.includes(BENCH_REF)) {
    console.error(`REFUSING TO RUN: ${BASE}/dev/host did not name the bench. Nothing was written.`)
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
    .select('id, name, selected_formation, selected_tactic, claimed_by, manager_id')
    .eq('manager_id', signed.session.user.id).maybeSingle()
  if (!club) throw new Error('that test manager has no club on the bench')
  say(`   ${club.name} · claimed, so repairAiLineups never touches it`)

  /* ---- three home fixtures, and nothing else may kick off -------------- */
  const { data: fixtures } = await db.from('matches')
    .select('*').eq('home_club_id', club.id).eq('status', 'scheduled')
    .order('match_date').limit(3)
  if (!fixtures || fixtures.length < 3) {
    throw new Error('needs three scheduled home fixtures on the bench')
  }
  const [A, B, C] = fixtures as Row[]
  for (const f of [A, B, C]) {
    if (f.league_id === null || f.is_friendly === true) {
      throw new Error('this needs LEAGUE fixtures: a friendly neither generates nor serves')
    }
  }
  say(`   fixtures: A ${String(A.id).slice(0, 8)} · B ${String(B.id).slice(0, 8)}`
    + ` · C ${String(C.id).slice(0, 8)}`)

  const reach = new Date(Date.now() + 2 * 24 * 3600_000).toISOString()
  const ours = new Set([A, B, C].map((f) => String(f.id)))
  const { data: dueSoon } = await db.from('matches')
    .select('id, match_date').eq('status', 'scheduled').lte('match_date', reach)
  const parked: Parked[] = (dueSoon ?? [])
    .filter((m) => !ours.has(String(m.id)))
    .map((m) => ({ id: String(m.id), match_date: String(m.match_date) }))

  const otherClubs = [...new Set([A, B, C]
    .flatMap((f) => [String(f.home_club_id), String(f.away_club_id)])
    .filter((id) => id !== String(club.id)))]
  const others: Man[] = []
  for (const id of otherClubs) others.push(...await squadOf(id))

  /* the league table rows those fixtures move, and the coins they pay */
  const table: TableRow[] = []
  for (const f of [A, B, C]) {
    for (const cid of [String(f.home_club_id), String(f.away_club_id)]) {
      if (table.some((t) => t.league_id === String(f.league_id) && t.club_id === cid)) continue
      const { data: r } = await db.from('league_clubs').select('played, won, drawn, lost, forfeited, goals_for, goals_against, points')
        .eq('league_id', f.league_id as string).eq('club_id', cid).maybeSingle()
      if (r) table.push({ league_id: String(f.league_id), club_id: cid, row: r as Row })
    }
  }
  const managerId = (club.manager_id as string | null) ?? null
  const { data: mgr } = managerId
    ? await db.from('managers').select('coins').eq('id', managerId).maybeSingle()
    : { data: null }

  /**
   * THE CLOSED SEASON, for the rollover section.
   *
   * /api/rollover calls ageIfDue BESIDE the discipline clear, and the bench's
   * newest closed season has never been aged. Left alone, one GET would age
   * every player in the game: new ratings, retirements, youth players
   * generated -- an enormous side effect for a card test, and one no record
   * here could put back.
   *
   * So the ageing claim is BORROWED. aged_at is recorded, set, and put back
   * in the `finally`, which makes seasonToAge answer null and ageIfDue do
   * nothing. The bench's pending ageing is suppressed for the length of the
   * run and is exactly as it was afterwards. The alternative -- letting it
   * age -- would test nothing about cards and could not be undone.
   */
  const { data: closed } = await db.from('seasons')
    .select('id, season_number, aged_at, discipline_cleared_at')
    .eq('is_active', false).order('season_number', { ascending: false }).limit(1).maybeSingle()
  if (!closed) throw new Error('the bench has no closed season to roll over')

  const before = await squadOf(club.id as string)
  const saved: Saved = {
    clubId: club.id as string, club: club as Row,
    matches: [A, B, C], players: before, others, otherClubs, parked, table,
    managerId, coins: (mgr?.coins as number | null) ?? null,
    season: {
      id: String(closed.id),
      discipline_cleared_at: (closed.discipline_cleared_at as string | null) ?? null,
      aged_at: (closed.aged_at as string | null) ?? null,
    },
    from: startedAt,
  }
  fs.writeFileSync(RECORDED, JSON.stringify(saved, null, 1))
  say(`   recorded: the club, 3 fixtures, ${before.length} players, ${others.length} opponents',`
    + ` ${parked.length} fixture date(s), ${table.length} table row(s), the manager's coins`
    + ` and season ${closed.season_number}'s watermark`)

  const outOfReach = new Date(Date.now() + 30 * 24 * 3600_000).toISOString()
  for (const f of parked) {
    await db.from('matches').update({ match_date: outOfReach }).eq('id', f.id)
  }
  say(`   ${parked.length} other fixture(s) moved out of reach for the run`)

  let restored = false
  const restore = async () => {
    if (restored || KEEP) return
    restored = true
    rule('PUTTING THE BENCH BACK')
    const good = await putBack(saved)
    if (good) fs.rmSync(RECORDED, { force: true })
    else say(`   LEFT ${RECORDED} IN PLACE: put it back with "restore"`)
  }
  process.on('SIGINT', () => { void restore().then(() => process.exit(130)) })

  /* ---- the real scheduler, and the real rollover ----------------------- */
  const tick = async () => {
    const r = await fetch(`${BASE}/api/simulate-due`, {
      method: 'POST', headers: { Authorization: `Bearer ${CRON}` },
    })
    if (!r.ok) throw new Error(`the scheduler refused: ${r.status}`)
    return r.json() as Promise<Row>
  }
  const rollover = async () => {
    const r = await fetch(`${BASE}/api/rollover`, { headers: { Authorization: `Bearer ${CRON}` } })
    if (!r.ok) throw new Error(`the rollover route refused: ${r.status}`)
    return r.json() as Promise<Row>
  }
  const squad = async () => (await fetch(`${BASE}/api/squad`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then((r) => r.json())) as Row
  const postSquad = async (body: Row) => {
    const r = await fetch(`${BASE}/api/squad`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    return { status: r.status, ...(await r.json().catch(() => ({}))) } as Row
  }
  const postMatch = async (body: Row) => {
    const r = await fetch(`${BASE}/api/match`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    return { status: r.status, ...(await r.json().catch(() => ({}))) } as Row
  }
  const manOf = async (id: string) => {
    const { data } = await db.from('players').select(PLAYER_COLS).eq('id', id).maybeSingle()
    return data as unknown as Man
  }
  const matchRow = async (id: string) => (await db.from('matches')
    .select('status, discipline_applied, stats_applied, full_time_at, match_date, forfeit')
    .eq('id', id).maybeSingle()).data as Row | null
  const far = (mins: number) => new Date(Date.now() + mins * 60_000).toISOString()

  /** a card, shaped as the engine writes it since chat 93/94 */
  const card = (minute: number, kind: 'yellow_card' | 'red_card', p: Man,
                redKind?: 'straight' | 'second-yellow') => ({
    minute, type: kind, team: 'home', player: p.name, playerId: p.id,
    ...(redKind ? { redKind } : {}),
    commentary: `${p.name} is ${kind === 'yellow_card' ? 'booked' : 'sent off'}.`,
  })

  try {
    /* =================================================== 0. the stage === */
    rule('0. A CLEAN SQUAD, AND THREE FIXTURES OUT OF THE WAY')
    const used = new Set<string>()
    const take = (n: number, ...want: string[]) => {
      const got = before.filter((p) => want.includes(p.position) && !used.has(p.id))
        .sort((a, b) => b.overall_rating - a.overall_rating).slice(0, n)
      if (got.length < n) throw new Error(`the bench club has only ${got.length} ${want.join('/')} of ${n}`)
      for (const p of got) used.add(p.id)
      return got
    }
    const eleven = [
      ...take(1, 'GK'), ...take(4, 'CB', 'LB', 'RB'),
      ...take(4, 'CM', 'CDM', 'CAM', 'LM', 'RM'),
      ...take(2, 'ST', 'CF', 'LW', 'RW'),
    ]
    /* a bench with a spare keeper and a midfielder, so cover has a man of
       the right line to choose and the keeper rule is never the thing that
       fails */
    const bench = [
      ...take(1, 'GK'), ...take(1, 'CM', 'CDM', 'CAM', 'LM', 'RM'),
      ...take(2, 'CB', 'LB', 'RB'), ...take(1, 'ST', 'CF', 'LW', 'RW'),
    ]
    const inXi = new Set(eleven.map((p) => p.id))
    const onBench = new Set(bench.map((p) => p.id))
    for (const p of before) {
      await db.from('players').update({
        squad_role: inXi.has(p.id) ? 'Starting XI' : onBench.has(p.id) ? 'Bench' : 'Reserve',
        plays: null, push: 0, freshness: 100, injured_for: 0,
        yellows_season: 0, ban_matches: 0, ban_since: null, ban_reason: null,
        bans: [],
      }).eq('id', p.id)
    }
    /* the opponents' bans cleared too: a ban of theirs would be served by
       these fixtures and muddy every count below */
    for (const p of others) {
      await db.from('players').update({
        yellows_season: 0, ban_matches: 0, ban_since: null, ban_reason: null,
        bans: [],
      }).eq('id', p.id)
    }

    /* THE MEN THIS IS ABOUT. A midfielder, so the bench holds his like. */
    const RED = eleven.find((p) => ['CM', 'CDM', 'CAM', 'LM', 'RM'].includes(p.position))!
    const YEL = eleven.find((p) => p.id !== RED.id && p.position !== 'GK')!
    const LEGAL = bench.find((p) => p.position !== 'GK')!   // announced at the stage only
    say(`   sent off:   ${RED.name} (${RED.position})`)
    say(`   five cards: ${YEL.name} (${YEL.position})`)
    say(`   a legal substitute: ${LEGAL.name} (${LEGAL.position})`)

    /**
     * FIXTURE C IS PUT OUT OF REACH UNTIL SECTION 4 ASKS FOR IT.
     *
     * Its own date was close enough that the ticks in sections 1 to 3 covered
     * it -- the scheduler covers anything due inside two minutes, which is
     * the behaviour being tested, just three sections early. The suspended
     * man was quietly taken out of the eleven before the section that was
     * meant to watch it happen, and forcing him back in then made a side of
     * twelve. Staged here instead, once, where it is wanted.
     */
    await db.from('matches').update({
      status: 'scheduled', match_date: far(60 * 24),
      started_at: null, full_time_at: null,
      stats_applied: false, fatigue_applied: false, discipline_applied: false,
      commentary: [], engine_state: null, lineup_before: null, subs_used: {},
      ready: {}, pause_requests: {}, paused_until: null,
      home_queue: {}, away_queue: {},
    }).eq('id', C.id as string)

    /* the closed season's watermark is lifted so the rollover has discipline
       to clear, and its ageing claim is borrowed so the same call does not
       age the bench. Both are recorded above and put back in the finally. */
    await db.from('seasons').update({
      discipline_cleared_at: null,
      aged_at: closed.aged_at ?? new Date().toISOString(),
    }).eq('id', closed.id)
    say(`   season ${closed.season_number}: watermark lifted`
      + `${closed.aged_at ? '' : ", ageing claim borrowed so nothing ages"}`)

    /* =============================== 1. completion applies discipline === */
    rule('1. THE MATCH ENDS AND THE CARDS BECOME SUSPENSIONS, UNASKED')
    /**
     * Fixture A is staged as a live match that has reached full time, with
     * the cards already in its commentary -- which is where the engine puts
     * them and the only place discipline reads them from. Nothing is told to
     * apply anything: ONE TICK of the real scheduler does restoreFinished,
     * finish_matches and then the discipline pass.
     */
    await db.from('matches').update({
      status: 'live', match_date: far(-180), started_at: far(-120), full_time_at: far(-30),
      stats_applied: false, fatigue_applied: false, discipline_applied: false,
      forfeit: null, lineup_before: null, subs_used: {}, ready: {}, pause_requests: {},
      home_score: 1, away_score: 0,
      commentary: [
        card(12, 'yellow_card', YEL), card(24, 'yellow_card', YEL),
        card(38, 'yellow_card', YEL), card(55, 'yellow_card', YEL),
        card(61, 'yellow_card', YEL),
        card(70, 'yellow_card', RED), card(70, 'red_card', RED, 'straight'),
      ],
    }).eq('id', A.id as string)

    const t1 = await tick()
    const a = await matchRow(A.id as string)
    ok('fixture A is completed by the scheduler', a?.status === 'completed', String(a?.status))
    ok('and the scheduler says it disciplined a match', Number(t1.disciplined ?? 0) >= 1,
      JSON.stringify(t1.disciplined))
    ok('the match is marked as disciplined', a?.discipline_applied === true, String(a?.discipline_applied))

    let red = await manOf(RED.id)
    let yel = await manOf(YEL.id)
    ok('the straight red is three matches', (red.ban_matches ?? 0) === 3, String(red.ban_matches))
    ok('and it says why', red.ban_reason === 'straight-red', String(red.ban_reason))
    ok('the yellow before it still counted', (red.yellows_season ?? 0) === 1, String(red.yellows_season))
    ok('five yellows is one match', (yel.ban_matches ?? 0) === 1, String(yel.ban_matches))
    ok('and it says why', yel.ban_reason === 'five-yellows', String(yel.ban_reason))
    ok('and the count restarted rather than stopping at five',
      (yel.yellows_season ?? 0) === 0, String(yel.yellows_season))

    /* ----- 1b. and the match that earned the ban did not serve it ------- */
    rule('2. A BAN IS NOT SERVED BY THE MATCH THAT EARNED IT')
    ok('the man sent off in A still has all three matches to miss',
      (red.ban_matches ?? 0) === 3, String(red.ban_matches))
    ok('and the man who reached five still has his one',
      (yel.ban_matches ?? 0) === 1, String(yel.ban_matches))

    /* ----- 2b. a LATE completion cannot serve a ban earned after it ----- */
    /**
     * Fixture B is dated BEFORE fixture A and completed afterwards: the
     * delayed tick, which is the ordinary way this happens. Its serving pass
     * must leave the ban A earned alone, because B's football was played
     * before the offence existed.
     */
    await db.from('matches').update({
      status: 'live', match_date: far(-600), started_at: far(-540), full_time_at: far(-480),
      stats_applied: false, fatigue_applied: false, discipline_applied: false,
      forfeit: null, lineup_before: null, subs_used: {}, ready: {}, pause_requests: {},
      commentary: [],
    }).eq('id', B.id as string)

    await tick()
    const b = await matchRow(B.id as string)
    red = await manOf(RED.id)
    yel = await manOf(YEL.id)
    ok('the older fixture B completes and is disciplined',
      b?.status === 'completed' && b?.discipline_applied === true,
      `${b?.status}/${b?.discipline_applied}`)
    ok('but it serves nothing of the ban fixture A earned',
      (red.ban_matches ?? 0) === 3, String(red.ban_matches))
    ok('nor the accumulation ban', (yel.ban_matches ?? 0) === 1, String(yel.ban_matches))

    /* ===================== 4. retries and concurrent processing ========= */
    rule('3. RETRIES AND TWO TICKS AT ONCE CHANGE NOTHING')
    const twoTicks = await Promise.all([tick(), tick()])
    red = await manOf(RED.id)
    ok('two overlapping scheduler ticks leave the ban alone',
      (red.ban_matches ?? 0) === 3, String(red.ban_matches))
    ok('and neither claims to have disciplined the same match again',
      twoTicks.every((t) => Number(t.disciplined ?? 0) === 0),
      twoTicks.map((t) => String(t.disciplined)).join('/'))

    /**
     * AND THE TIGHTER VERSION, which is one of this file's two direct calls.
     * Two HTTP ticks cannot be made to collide inside the claiming UPDATE on
     * demand; two rpc calls fired together can. Fixture A's claim is lifted
     * first so there is real work for exactly one of them to do.
     */
    await db.from('matches').update({ discipline_applied: false }).eq('id', A.id as string)
    const bothAtOnce = await Promise.all([
      db.rpc('apply_match_discipline', { p_match: A.id }),
      db.rpc('apply_match_discipline', { p_match: A.id }),
    ])
    const already = bothAtOnce.filter((r) => (r.data as Row | null)?.already === true).length
    red = await manOf(RED.id)
    ok('fired together, exactly one did the work',
      already === 1, `${already} of 2 said "already"`)
    /**
     * SIX, NOT NINE, and six is the right answer here.
     *
     * The claim was lifted deliberately a few lines up, so this match is
     * genuinely unprocessed as far as the database is concerned and the
     * three matches ARE imposed again -- by one of the two callers. What is
     * being measured is that the other one did nothing, so the ban went up
     * by three and not by six.
     */
    ok('the ban was imposed by one caller only, so +3 and not +6',
      (red.ban_matches ?? 0) === 6, String(red.ban_matches))

    /**
     * AND THE COUNTER IS PUT BACK TO WHERE THE FOOTBALL LEFT IT.
     *
     * Nothing below is about this section: it is about a man with a
     * three-match ban, and the number the sections below read must be the
     * one the match gave him, not the one this experiment doubled. The claim
     * goes back on the fixture too.
     */
    /* the list is set back with the counters, or the two would disagree:
       since 092 the counters are DERIVED from it */
    const sanction = (n: number, why: string) => [{ since: null, matches: n, why }]
    await db.from('players').update({
      ban_matches: 3, ban_reason: 'straight-red', yellows_season: 1,
      bans: sanction(3, 'straight-red'),
    }).eq('id', RED.id)
    await db.from('players').update({
      ban_matches: 1, ban_reason: 'five-yellows', yellows_season: 0,
      bans: sanction(1, 'five-yellows'),
    }).eq('id', YEL.id)
    await db.from('matches').update({ discipline_applied: true }).eq('id', A.id as string)
    say('   the counters are set back to what fixture A actually gave them')

    /* ============ 5. the pre-kickoff cover, with nobody watching ======== */
    rule('4. NO MANAGER ACTION BETWEEN FIXTURES')
    /**
     * Fixture C kicks off in a minute, inside the scheduler's two-minute
     * cover window. The suspended man is left exactly where his manager left
     * him -- in the eleven -- and nobody touches a screen. Nothing here asks
     * whether the manager is online, because the game must not.
     */
    /**
     * THE SIDE IS PUT BACK AS THE MANAGER PICKED IT, because two fixtures
     * have been played since and apply_match_fatigue injures people: an
     * injury left in place means cover_injuries makes a change of its own
     * and the question "who covered the suspension" stops having one answer.
     * Everyone fit, the eleven and the bench as staged.
     */
    for (const p of before) {
      await db.from('players').update({
        squad_role: inXi.has(p.id) ? 'Starting XI' : onBench.has(p.id) ? 'Bench' : 'Reserve',
        plays: null, push: 0, freshness: 100, injured_for: 0,
      }).eq('id', p.id)
    }
    /* and fixture C comes due inside the scheduler's two-minute window */
    await db.from('matches').update({
      status: 'scheduled', match_date: far(1), started_at: null, full_time_at: null,
      stats_applied: false, fatigue_applied: false, discipline_applied: false,
      commentary: [], engine_state: null, lineup_before: null, subs_used: {},
      ready: {}, pause_requests: {}, paused_until: null,
      home_queue: {}, away_queue: {},
    }).eq('id', C.id as string)
    ok('the suspended man is in the eleven, as his manager left him',
      (await manOf(RED.id)).squad_role === 'Starting XI')

    await tick()
    const afterCover = await squadOf(club.id as string)
    const redNow = afterCover.find((p) => p.id === RED.id)!
    const xiNow = afterCover.filter((p) => p.squad_role === 'Starting XI')
    ok('the suspended man is out of the eleven', redNow.squad_role !== 'Starting XI',
      redNow.squad_role)
    ok('and not on the bench either, so he cannot come on',
      redNow.squad_role === 'Reserve', redNow.squad_role)
    ok('his suspension was not cleared to make room',
      (redNow.ban_matches ?? 0) === 3, String(redNow.ban_matches))
    ok('the side is still eleven', xiNow.length === 11, String(xiNow.length))
    ok('still exactly one goalkeeper',
      xiNow.filter((p) => p.position === 'GK').length === 1,
      String(xiNow.filter((p) => p.position === 'GK').length))
    /**
     * BOTH suspended men were in that eleven, which is an ordinary enough
     * week and was the first thing this section got wrong: it looked for
     * "the" replacement, found whichever of the two came in first, and
     * then asked whether a centre back was a midfielder.
     *
     * So each man is followed separately, and the notice -- which is what
     * the manager actually reads -- is the thing asked who came in for whom.
     */
    const cameIn = xiNow.filter((p) => onBench.has(p.id))
    ok('men from his own squad came in', cameIn.length >= 1,
      cameIn.length ? cameIn.map((p) => p.name).join(', ') : 'nobody')
    ok('the other suspended man is out of the eleven too',
      (afterCover.find((p) => p.id === YEL.id)!).squad_role === 'Reserve',
      (afterCover.find((p) => p.id === YEL.id)!).squad_role)
    for (const p of cameIn) say(`   in: ${p.name} (${p.position})`)

    /* ----- and the manager is told who, why, and for how long ----------- */
    const { data: notes } = await db.from('notifications')
      .select('body, kind, subject_id').eq('club_id', club.id).eq('kind', 'squad_covered')
      .gte('created_at', startedAt).order('created_at', { ascending: false })
    const note = (notes ?? []).find((n) => String(n.subject_id) === String(C.id))
    const body = String(note?.body ?? '')
    ok('he is told, once, against that fixture', Boolean(note), JSON.stringify(notes))
    ok('the notice names the suspended man', body.includes(RED.name), body)
    ok('and says how many matches remain', /3 more matches/.test(body), body)
    ok('and why he is out', /straight red/.test(body), body)
    for (const p of cameIn) ok(`and who came in (${p.name})`, body.includes(p.name), body)
    say(`   "${body}"`)

    /**
     * AND THE SHAPE IS KEPT WHERE THE SQUAD ALLOWS IT.
     *
     * Read out of the notice by name, because that sentence is the manager's
     * only account of it: the midfielder who was banned is replaced by the
     * midfielder on the bench, which is what leaves his formation standing.
     */
    /* the capture allows a full stop, and the name is matched literally.
       Every name in this game is of the form "F. Keita", so a capture of
       [^,.] could never match one -- which is what failed here first. */
    const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, (m) => '\\' + m)
    const forRed = new RegExp(`${esc(RED.name)} is suspended[^.]*?so (.+?) comes in`).exec(body)
    const redsReplacement = forRed
      ? afterCover.find((q) => q.name === forRed[1].trim())
      : undefined
    const MID = ['CM', 'CDM', 'CAM', 'LM', 'RM']
    ok('the banned midfielder is replaced by a midfielder, so the shape holds',
      Boolean(redsReplacement) && MID.includes(redsReplacement!.position),
      redsReplacement ? `${redsReplacement.position} for ${RED.position}` : `unnamed in "${body}"`)

    /* ----- he cannot be put back by hand, or by Auto-pick -------------- */
    rule('5. AND HE CANNOT BE PUT BACK')
    const sq = await squad() as {
      players?: { id: string; ban_matches?: number | null; ban_reason?: string | null }[]
      club?: { formation?: string }
    }
    const sqClub = sq.club ?? {}
    const shown = (sq.players ?? []).find((p) => p.id === RED.id)
    ok('the squad screen is told he is suspended', (shown?.ban_matches ?? 0) === 3,
      JSON.stringify(shown?.ban_matches))
    ok('and why', shown?.ban_reason === 'straight-red', String(shown?.ban_reason))

    /**
     * MANUAL SELECTION: his manager puts him straight back in the eleven,
     * AND THAT IS NOW ALLOWED (095, approved by Ola 12 November).
     *
     * This section used to assert the opposite, and the assertion was
     * mine: 091 refused any eleven containing him and I reported that as
     * following from the approved policy. It did not. A league suspension
     * keeps him out of LEAGUE matches, and he may play a friendly, so
     * set_lineup -- which is squad-wide and has no fixture to ask about --
     * cannot be the thing that refuses. What enforces the ban is the
     * fixture: the pre-kickoff cover for a league match, which section 4
     * above has just shown and section 6 below shows again.
     */
    const legalXi = xiNow.map((p) => p.id)
    /* his own place taken back from whoever came in for him */
    const gaveWay = cameIn[0]?.id
    const withHim = [RED.id, ...legalXi.filter((id) => id !== gaveWay)].slice(0, 11)
    const benchIds = afterCover.filter((p) => p.squad_role === 'Bench').map((p) => p.id)
    const byHand = await postSquad({ startingXI: withHim, bench: benchIds })
    ok('a hand-picked eleven containing him SAVES now, which 091 refused',
      byHand.status === 200, JSON.stringify(byHand).slice(0, 200))
    const pickedHim = await squadOf(club.id as string)
    ok('and he really is in the eleven his manager chose',
      pickedHim.find((p) => p.id === RED.id)?.squad_role === 'Starting XI',
      pickedHim.find((p) => p.id === RED.id)?.squad_role ?? 'gone')
    ok('with the suspension still against his name, and its reason',
      (pickedHim.find((p) => p.id === RED.id)?.ban_matches ?? 0) === 3
      && pickedHim.find((p) => p.id === RED.id)?.ban_reason === 'straight-red',
      String(pickedHim.find((p) => p.id === RED.id)?.ban_matches))

    /* ON THE BENCH: and as a substitute, for the same reason */
    const asSub = await postSquad({
      startingXI: legalXi, bench: [RED.id, ...benchIds].slice(0, 7),
    })
    ok('and he may be named among the substitutes',
      asSub.status === 200, JSON.stringify(asSub).slice(0, 160))

    /**
     * AUTO-PICK, as the button actually works: the page computes the
     * strongest eleven in the browser and posts it. So this computes it the
     * same way, from the same squad rows the page is given, and then posts
     * it -- which tests both halves at once. If bestEleven chose him the
     * assertion below fails; if it did not, the POST proves the eleven it
     * chose is one the server will accept.
     */
    const shape = FORMATIONS[(sqClub.formation ?? '4-4-2')]?.shape
      ?? FORMATIONS['4-4-2'].shape
    const squadForPick = (sq.players ?? []) as unknown as Candidate[]
    const autoXi = bestEleven(squadForPick, shape)
    const autoBench = bestBench(squadForPick.filter((p) => !autoXi.includes(p.id)))
    ok('Auto-pick does not reach for him while eleven eligible men remain',
      !autoXi.includes(RED.id),
      autoXi.includes(RED.id) ? 'he was picked' : `${autoXi.length} picked`)
    ok('nor among the substitutes it names', !autoBench.includes(RED.id),
      autoBench.includes(RED.id) ? 'he was named' : `${autoBench.length} named`)

    /* AND THE ELEVEN IT CHOSE SAVES, which is the other half of the test:
       a refusal that also refuses every legal side is not enforcement. */
    const auto = await postSquad({ startingXI: autoXi, bench: autoBench })
    ok("Auto-pick's own eleven saves", auto.status === 200,
      JSON.stringify(auto).slice(0, 200))
    const afterAuto = await squadOf(club.id as string)
    const redAfterAuto = afterAuto.find((p) => p.id === RED.id)!
    ok('and he is still out of the side afterwards',
      redAfterAuto.squad_role === 'Reserve', redAfterAuto.squad_role)
    ok('his suspension survived the save',
      (redAfterAuto.ban_matches ?? 0) === 3, String(redAfterAuto.ban_matches))

    /* ----- and not through a substitution either ----------------------- */
    rule('6. NOR THROUGH THE BENCH OR A QUEUED SUBSTITUTION')
    /* its kickoff is brought forward: a fixture due in a minute is covered
       by the scheduler but not started by it, and the section above needed
       the first of those while this one needs the second */
    await db.from('matches').update({ match_date: far(-2) }).eq('id', C.id as string)
    await tick()                     // kickoff: fixture C is now due
    const c = await matchRow(C.id as string)
    ok('fixture C is live', c?.status === 'live', String(c?.status))

    /**
     * HE IS PUT ON THE BENCH BY HAND to reach the server's own refusal.
     *
     * By this point cover_suspensions has him in the reserves, and
     * make_sub's own 'NOT_A_SUBSTITUTE' would refuse him for a reason that
     * has nothing to do with his ban -- which would prove the cover works
     * and leave the refusal untested. So the row is moved directly, which is
     * the worst case a direct server request can arrange.
     */
    await db.from('players').update({ squad_role: 'Bench' }).eq('id', RED.id)
    const liveXi = (await squadOf(club.id as string))
      .filter((p) => p.squad_role === 'Starting XI' && p.position !== 'GK')
    const offMan = liveXi[0]

    /* /api/match refuses 'sub' unless play is stopped -- NOT_PAUSED -- which
       is the manager's own experience of it: substitutions are made at a
       break. The pause is set directly rather than waiting for half time. */
    await db.from('matches')
      .update({ paused_until: new Date(Date.now() + 5 * 60_000).toISOString() })
      .eq('id', C.id as string)

    const bringOn = await postMatch({
      action: 'sub', id: C.id, playerOff: offMan.id, playerOn: RED.id,
    })
    ok('bringing him on is refused by the server',
      bringOn.status !== 200 && /suspend/i.test(JSON.stringify(bringOn)),
      JSON.stringify(bringOn).slice(0, 200))

    const queued = await postMatch({
      action: 'queue', id: C.id, subs: [{ off: offMan.id, on: RED.id }],
    })
    ok('and queueing him is refused when the plan is confirmed',
      queued.status !== 200 && /suspend/i.test(JSON.stringify(queued)),
      JSON.stringify(queued).slice(0, 200))

    /**
     * AND WHOEVER IS ON THE BENCH NOW, not the man chosen at the start.
     *
     * The substitute picked in section 0 was brought into the eleven by the
     * pre-kickoff cover two sections ago -- which is the cover working --
     * so asking for him here answered "already on the pitch" and read as a
     * legal substitution being refused.
     */
    const onTheBench = (await squadOf(club.id as string))
      .find((q) => q.squad_role === 'Bench' && q.position !== 'GK' && q.id !== RED.id)
    const legalSub = onTheBench ? await postMatch({
      action: 'sub', id: C.id, playerOff: offMan.id, playerOn: onTheBench.id,
    }) : { status: 0, error: 'no fit substitute left on the bench' } as Row
    const legalWorked = legalSub.status === 200
      || /SENT_OFF|NO_SUBS_LEFT|NEED_ONE_KEEPER/.test(JSON.stringify(legalSub))
    ok('a legal substitution of somebody else still goes through',
      legalSub.status === 200,
      `${onTheBench?.name ?? 'nobody'}: ${JSON.stringify(legalSub).slice(0, 180)}`)
    if (!legalWorked) say(`   (the legal substitution answered ${legalSub.status})`)

    /* =========================== 7. the rollover, at its own point ====== */
    rule('7. THE ROLLOVER CLEARS EVERY CARD, THROUGH THE REAL ROUTE')
    const beforeRollover = await manOf(RED.id)
    ok('he is still suspended going into it', (beforeRollover.ban_matches ?? 0) > 0,
      String(beforeRollover.ban_matches))

    const roll = await rollover()
    const clearedOut = roll.cleared as Row | null
    ok('the rollover route ran the discipline clear', Boolean(clearedOut),
      JSON.stringify(roll).slice(0, 200))
    ok('and it did not roll a season over to do it', roll.rolled !== true,
      String(roll.rolled))

    red = await manOf(RED.id)
    yel = await manOf(YEL.id)
    ok('the red-card ban is gone', (red.ban_matches ?? 0) === 0, String(red.ban_matches))
    ok('its reason with it', red.ban_reason === null, String(red.ban_reason))
    ok('the accumulation ban is gone', (yel.ban_matches ?? 0) === 0, String(yel.ban_matches))
    ok('and the yellows are cleared', (red.yellows_season ?? 0) === 0, String(red.yellows_season))

    /* THE RECORD IS NOT TOUCHED */
    const { data: aRow } = await db.from('matches').select('commentary').eq('id', A.id as string).maybeSingle()
    const cards = ((aRow?.commentary ?? []) as Row[])
      .filter((e) => e.type === 'yellow_card' || e.type === 'red_card')
    ok('every card is still in the match record', cards.length === 7, String(cards.length))

    const twice = await rollover()
    ok('a second rollover tick clears nothing again',
      (twice.cleared as Row | null) === null
      || (twice.cleared as Row | null)?.result === undefined
      || ((twice.cleared as Row | null)?.result as Row | undefined)?.already === true,
      JSON.stringify(twice.cleared))

    /* ----- and an old match reprocessed afterwards brings nothing back -- */
    rule('8. A LATE RETRY OF AN OLD MATCH CANNOT REINSTATE A LIFTED BAN')
    /**
     * FIXTURE A IS MOVED INTO THE SEASON THAT WAS JUST CLEARED, which is
     * where this case actually lives: the match whose discipline is retried
     * weeks late belongs to the season the rollover has closed and wiped.
     *
     * The first run of this harness asserted it without moving the fixture,
     * and the ban duly came back -- because A belongs to the ACTIVE season
     * and the rollover cleared the closed one. The protection reads the
     * watermark of the match's OWN season, and that is correct; it was the
     * staging that did not describe the case.
     */
    await db.from('matches')
      .update({ season_id: closed.id, discipline_applied: false })
      .eq('id', A.id as string)
    const late = await tick()
    red = await manOf(RED.id)
    yel = await manOf(YEL.id)
    ok('the scheduler processed it', Number(late.disciplined ?? 0) >= 1, String(late.disciplined))
    ok('and no ban came back', (red.ban_matches ?? 0) === 0, String(red.ban_matches))
    ok('nor any accumulated yellow', (red.yellows_season ?? 0) === 0, String(red.yellows_season))
    ok('and none for the other man either', (yel.ban_matches ?? 0) === 0, String(yel.ban_matches))

    /* ========================== 9. who may execute any of this ========= */
    rule('9. THE NEW FUNCTIONS ARE REACHABLE BY service_role AND NOBODY ELSE')
    const pg = new Client({ connectionString: PG })
    await pg.connect()
    try {
      const sigs = [
        'public.apply_match_discipline(uuid)',
        'public.apply_due_discipline(integer)',
        'public.clear_discipline_at_rollover(uuid)',
        'public.cover_suspensions(uuid)',
        'public.is_suspended(uuid)',
        'public.ban_summary(jsonb)',
        'public.took_part(jsonb, text, uuid)',
      ]
      for (const sig of sigs) {
        const { rows } = await pg.query(
          `select has_function_privilege('anon',          $1, 'EXECUTE') as anon,
                  has_function_privilege('authenticated', $1, 'EXECUTE') as auth,
                  has_function_privilege('public',        $1, 'EXECUTE') as pub,
                  has_function_privilege('service_role',  $1, 'EXECUTE') as svc`, [sig])
        const r = rows[0] as { anon: boolean; auth: boolean; pub: boolean; svc: boolean }
        ok(`${sig.replace('public.', '')}: service_role only`,
          r.svc === true && r.anon === false && r.auth === false && r.pub === false,
          `anon ${r.anon} · authenticated ${r.auth} · PUBLIC ${r.pub} · service_role ${r.svc}`)
      }
    } finally {
      await pg.end()
    }

    /* AND THE ANON KEY CANNOT REACH THEM OVER HTTP, which is the thing the
       grant is for. PostgREST answers 404 for a function it will not expose. */
    const overHttp = await fetch(`${SUPA}/rest/v1/rpc/apply_due_discipline`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: ANON, Authorization: `Bearer ${ANON}` },
      body: JSON.stringify({ p_max: 1 }),
    })
    ok('the anon key cannot call the discipline pass over HTTP',
      overHttp.status === 404 || overHttp.status === 401 || overHttp.status === 403,
      String(overHttp.status))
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
