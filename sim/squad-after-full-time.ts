/**
 * Tactix FM — what the next fixture inherits from the last one
 *
 *   1) a dev server on the BENCH:   npm run dev -- -p 3120
 *   2) npx --yes tsx sim/squad-after-full-time.ts
 *
 * NOT READ-ONLY, AND THE BENCH ONLY. Ola, 10 November, after seeing his own
 * side line up 4-4-2 when his saved squad was a 3-5-2: "Investigate a possible
 * failure to restore the saved squad after a match... Do not assume a carried
 * over formation field when lingering assignments or an unrestored XI could
 * produce the same display."
 *
 * So this plays his sequence twice over, through the real routes and the real
 * scheduler, and asks the question both ways.
 *
 *   PART A: saved 3-5-2, a live change to 4-4-2 and two substitutions, normal
 *   full time, then the next fixture. Does any of it stick?
 *
 *   PART B: nothing tactical at all. Two of the eleven are injured at full
 *   time, which is what apply_match_fatigue does silently, and cover_injuries
 *   puts out a legal side two minutes before the next kickoff. What shape is
 *   the eleven then?
 *
 * The two parts share a stage on purpose: the same squad, the same fixtures,
 * the same processing. Only the cause differs, and only one of them reproduces
 * what Ola photographed.
 *
 * THE SCHEDULER IS THE REAL ONE. /api/simulate-due is driven with the bench's
 * own CRON_SECRET, so kickoff, lineup_before, cover_injuries, restore_lineups
 * and apply_match_fatigue all run exactly as they do in production. A tick
 * plays every bench fixture that is due, not only this club's -- which is
 * another reason this is the bench and nothing else.
 *
 * SAFEGUARDS, as sim/live-manual-sub-e2e.ts: the project ref is checked by
 * name before the first write, the dev server is asked through its own route
 * whether it can see a bench fixture, no credential is in this file, and every
 * row touched is recorded first and put back in a `finally`, on Ctrl-C, or
 * afterwards with `restore`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { Client } from 'pg'
import { shapeFor } from '../lib/lineup'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'

const ROOT = path.join(import.meta.dirname ?? __dirname, '..')
const OUT = process.env.E2E_OUT ?? path.join(ROOT, '.live-sub-e2e')
const RECORDED = path.join(OUT, 'after-full-time.json')
const BASE = process.env.E2E_BASE ?? 'http://localhost:3120'
const command = process.argv.slice(2).find((a) => !a.startsWith('-')) ?? 'run'
const KEEP = process.argv.includes('--keep')

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
let failures = 0
const ok = (name: string, pass: boolean, got = '') => {
  say(`   ${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : '   -- ' + got}`)
  if (!pass) failures++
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
/* the dev server's own secret, read and never printed */
const CRON = readEnvFile('.env.local').CRON_SECRET ?? ''
/* a direct connection, used only to take a grant away and give it back */
const PG = test.TEST_PG ?? ''
if (!PG.includes(BENCH_REF) || PG.includes(PRODUCTION_REF)) {
  console.error('REFUSING TO RUN: TEST_PG is not the bench.')
  process.exit(2)
}
const db: SupabaseClient = createClient(SUPA, SECRET, { auth: { persistSession: false } })

const MUTABLE = [
  'status', 'started_at', 'full_time_at', 'engine_state', 'commentary', 'match_stats',
  'home_score', 'away_score', 'ht_home_score', 'ht_away_score', 'home_orders', 'away_orders',
  'home_formation', 'away_formation', 'home_queue', 'away_queue', 'home_tactic', 'away_tactic',
  'paused_until', 'pause_requests', 'pause_started_at', 'pause_minute', 'subs_used', 'ready',
  'stats_applied', 'fatigue_applied', 'lineup_before', 'match_date',
] as const

interface Man {
  id: string; name: string; position: string; plays: string | null
  squad_role: string; overall_rating: number; freshness: number | null
  push: number | null; injured_for: number | null
}
type Row = Record<string, unknown>
interface Parked { id: string; match_date: string }
interface Saved {
  clubId: string; club: Row; matches: Row[]
  players: Man[]
  /* the opponents in those four fixtures: cover_injuries and
     apply_match_fatigue reach their squads too, so they are recorded */
  others: Man[]
  otherClubs: string[]
  /* every other fixture that could have come due, put out of reach */
  parked: Parked[]
  from?: string
}

const squadOf = async (clubId: string) => ((await db.from('players')
  .select('id, name, position, plays, squad_role, overall_rating, freshness, push, injured_for')
  .eq('club_id', clubId).order('id')).data ?? []) as unknown as Man[]

const LINE: Record<string, 'GK' | 'D' | 'M' | 'A'> = {
  GK: 'GK', LB: 'D', CB: 'D', RB: 'D', LWB: 'D', RWB: 'D',
  LM: 'M', CM: 'M', CDM: 'M', CAM: 'M', RM: 'M', LW: 'A', RW: 'A', ST: 'A', CF: 'A',
}
/** what the eleven COUNTS to, which is what the engine plays (lib/lineup shapeFor) */
const shapeOfXi = (men: Man[], chosen: string | null) =>
  shapeFor(men.map((p) => ({ position: p.position, plays: p.plays })), chosen)
const lineup = (men: Man[]) => men
  .map((p) => `${p.position}${p.plays && p.plays !== p.position ? '->' + p.plays : ''} ${p.name}`)
  .join(' | ')
const counts = (men: Man[]) => {
  const c = { GK: 0, D: 0, M: 0, A: 0 }
  for (const p of men) c[LINE[p.plays ?? p.position] ?? 'M']++
  return `${c.D}-${c.M}-${c.A}`
}

async function putBack(saved: Saved) {
  await db.from('clubs').update({
    selected_formation: saved.club.selected_formation,
    selected_tactic: saved.club.selected_tactic,
  }).eq('id', saved.clubId)
  for (const p of [...saved.players, ...(saved.others ?? [])]) {
    await db.from('players').update({
      squad_role: p.squad_role, plays: p.plays, push: p.push,
      freshness: p.freshness, injured_for: p.injured_for,
    }).eq('id', p.id)
  }
  for (const m of saved.matches) {
    const patch: Row = {}
    for (const k of MUTABLE) patch[k] = m[k]
    await db.from('matches').update(patch).eq('id', m.id as string)
  }
  /* and every fixture that was moved out of the harness's way */
  for (const f of saved.parked ?? []) {
    await db.from('matches').update({ match_date: f.match_date }).eq('id', f.id)
  }
  /* and the notices this run raised, which are its rows too */
  if (saved.from) {
    await db.from('notifications').delete()
      .eq('club_id', saved.clubId).eq('kind', 'squad_covered').gte('created_at', saved.from)
  }
  /* read every recorded row back out, field by field */
  const seen = new Map<string, Man>()
  for (const id of new Set([saved.clubId, ...(saved.otherClubs ?? [])])) {
    for (const p of await squadOf(id)) seen.set(p.id, p)
  }
  const backAgain = (list: Man[]) => list.every((p) => {
    const n = seen.get(p.id)
    return Boolean(n) && n!.squad_role === p.squad_role && (n!.plays ?? null) === (p.plays ?? null)
      && (n!.injured_for ?? 0) === (p.injured_for ?? 0) && (n!.push ?? 0) === (p.push ?? 0)
      && (n!.freshness ?? null) === (p.freshness ?? null)
  })
  const same = backAgain(saved.players)
  const othersSame = backAgain(saved.others ?? [])
  say(`   this club's ${saved.players.length} players back to the recorded value: ${same}`)
  say(`   the opponents' ${(saved.others ?? []).length} players back to the recorded value: ${othersSame}`)

  let parkedBack = 0
  for (const f of saved.parked ?? []) {
    const { data: r } = await db.from('matches').select('match_date').eq('id', f.id).maybeSingle()
    if (r?.match_date === f.match_date) parkedBack++
  }
  say(`   fixtures put back out of the way and returned: ${parkedBack} of ${(saved.parked ?? []).length}`)
  for (const m of saved.matches) {
    const { data: r } = await db.from('matches')
      .select('status, subs_used, home_formation, lineup_before').eq('id', m.id as string).maybeSingle()
    say(`   fixture ${String(m.id).slice(0, 8)} back to ${r?.status}`
      + ` · subs_used ${JSON.stringify(r?.subs_used)} · formation ${JSON.stringify(r?.home_formation)}`
      + ` · snapshot ${r?.lineup_before === null ? 'null' : 'set'}`)
  }
  return same && othersSame && parkedBack === (saved.parked ?? []).length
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
  say(`WHAT THE NEXT FIXTURE INHERITS   ${new Date().toISOString()}`)
  say(`   project ${new URL(SUPA).hostname.split('.')[0]} (the bench) · server ${BASE}`)

  const who = readEnvFile('.bench-test-account.local')
  const pub = createClient(SUPA, ANON, { auth: { persistSession: false } })
  const { data: signed, error: bad } = await pub.auth
    .signInWithPassword({ email: who.EMAIL ?? '', password: who.PASSWORD ?? '' })
  if (bad || !signed.session) throw new Error('the bench test account could not sign in')
  const token = signed.session.access_token
  const { data: club } = await db.from('clubs')
    .select('id, name, selected_formation, selected_tactic, claimed_by')
    .eq('manager_id', signed.session.user.id).maybeSingle()
  if (!club) throw new Error('that test manager has no club on the bench')
  say(`   ${club.name} · claimed, so repairAiLineups never touches it`)

  const { data: fixtures } = await db.from('matches')
    .select('*').eq('home_club_id', club.id).eq('status', 'scheduled').order('match_date').limit(4)
  if (!fixtures || fixtures.length < 4) throw new Error('needs four scheduled home fixtures on the bench')
  const [A, B, C, D] = fixtures as Row[]
  say(`   fixtures: A ${String(A.id).slice(0, 8)} · B ${String(B.id).slice(0, 8)}`
    + ` · C ${String(C.id).slice(0, 8)} · D ${String(D.id).slice(0, 8)}`)

  const probe = await fetch(`${BASE}/api/match?id=${A.id}`, { headers: { Authorization: `Bearer ${token}` } })
    .catch((e: Error) => { throw new Error(`no dev server at ${BASE}: ${e.message}`) })
  const answer = await probe.json().catch(() => ({})) as { error?: string }
  if (probe.status === 404 || /does not exist/i.test(answer.error ?? '')) {
    console.error('REFUSING TO RUN: that dev server is not on the bench. Nothing was written.')
    process.exit(2)
  }

  /**
   * THE BENCH IS NOT PRODUCTION, and this is the column it was missing. Its
   * notifications table predates migration 057 -- manager_id and url, no
   * club_id -- so the first run of part B asserted against a table the insert
   * could never reach. Said plainly here rather than discovered there.
   */
  const { error: noTable } = await db.from('notifications').select('club_id').limit(1)
  if (noTable) {
    console.error('REFUSING TO RUN: this bench\'s notifications table is not production\'s.'
      + `\n   ${noTable.message}`
      + '\n   It needs migration 057\'s columns: club_id, href, subject_id, read_at,'
      + '\n   plus the notifications_once unique index on (club_id, kind, subject_id).')
    process.exit(2)
  }

  /**
   * NOTHING ELSE MAY KICK OFF (Ola, 10 November: "Ensure its calls cannot
   * start unrelated fixtures, including fixtures becoming due during the
   * run").
   *
   * /api/simulate-due is the real scheduler, so a tick plays EVERY bench
   * fixture whose time has come -- and the first version of this harness
   * duly started one of the club's own later fixtures, which came due while
   * the run was in progress and was not in the recorded set. So every other
   * scheduled fixture that is due, or could fall due within two days, is
   * moved a month out of reach first. Each one's own match_date is recorded
   * before it is touched and put back at the end, and the run finishes by
   * checking that nothing outside its four fixtures was started.
   */
  const reach = new Date(Date.now() + 2 * 24 * 3600_000).toISOString()
  const ours = new Set([A, B, C, D].map((f) => String(f.id)))
  const { data: dueSoon } = await db.from('matches')
    .select('id, match_date').eq('status', 'scheduled').lte('match_date', reach)
  const parked: Parked[] = (dueSoon ?? [])
    .filter((m) => !ours.has(String(m.id)))
    .map((m) => ({ id: String(m.id), match_date: String(m.match_date) }))
  /* nothing is moved yet: the list is written to the recorded file first,
     so a run killed outright can still be put back by `restore` */

  /* the opponents' squads: cover_injuries and apply_match_fatigue reach them */
  const otherClubs = [...new Set([A, B, C, D]
    .flatMap((f) => [String(f.home_club_id), String(f.away_club_id)])
    .filter((id) => id !== String(club.id)))]
  const others: Man[] = []
  for (const id of otherClubs) others.push(...await squadOf(id))
  say(`   recorded ${otherClubs.length} opponent club(s), ${others.length} players`)

  const before = await squadOf(club.id as string)
  const saved: Saved = {
    clubId: club.id as string, club: club as Row,
    matches: [A, B, C, D], players: before, others, otherClubs, parked, from: startedAt,
  }
  fs.writeFileSync(RECORDED, JSON.stringify(saved, null, 1))
  say(`   recorded the club, four fixtures, ${before.length} players,`
    + ` ${others.length} opponents' players and ${parked.length} fixture date(s)`)

  /* now that every row is written down, move the others out of reach */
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

  const tick = async () => {
    const r = await fetch(`${BASE}/api/simulate-due`, {
      method: 'POST', headers: { Authorization: `Bearer ${CRON}` },
    })
    if (!r.ok) throw new Error(`the scheduler refused: ${r.status}`)
    return r.json() as Promise<Row>
  }
  const post = async (body: Row) => {
    const r = await fetch(`${BASE}/api/match`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    return { status: r.status, ...(await r.json().catch(() => ({}))) } as Row
  }
  const matchRow = async (id: string) => (await db.from('matches')
    .select('status, home_formation, home_orders, home_queue, subs_used, lineup_before, engine_state, full_time_at')
    .eq('id', id).maybeSingle()).data as Row | null
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const xiOf = async () => (await squadOf(club.id as string)).filter((p) => p.squad_role === 'Starting XI')

  try {
    /* ------------------------------------------------------------- stage */
    rule('0. A SAVED 3-5-2, AND A BENCH WITH ONE MIDFIELDER ON IT')
    const used = new Set<string>()
    const take = (n: number, ...want: string[]) => {
      const got = before.filter((p) => want.includes(p.position) && !used.has(p.id))
        .sort((a, b) => b.overall_rating - a.overall_rating).slice(0, n)
      if (got.length < n) throw new Error(`the bench club has only ${got.length} ${want.join('/')} of ${n}`)
      for (const p of got) used.add(p.id)
      return got
    }
    /* an eleven that COUNTS to 3-5-2 by natural position, with no `plays` set
       anywhere -- which is how Ola's own squad is stored */
    const eleven = [
      ...take(1, 'GK'), ...take(3, 'CB'),
      ...take(5, 'CM', 'CDM', 'CAM', 'LM', 'RM'),
      ...take(2, 'ST', 'CF', 'LW', 'RW'),
    ]
    /**
     * AND ONE MIDFIELDER AMONG THE SEVEN SUBSTITUTES. This is the condition
     * that matters in part B and it is Ola's own: his bench held exactly one
     * midfielder, so the first injury could be covered in kind and the second
     * fell through cover_injuries' last resort -- "then anyone" -- to a
     * defender, which is what changed the shape.
     */
    const bench = [
      ...take(1, 'CM', 'CDM', 'CAM', 'LM', 'RM'),
      ...take(1, 'GK'), ...take(3, 'CB', 'LB', 'RB'), ...take(2, 'ST', 'CF', 'LW', 'RW'),
    ]
    const inXi = new Set(eleven.map((p) => p.id))
    const onBench = new Set(bench.map((p) => p.id))
    for (const p of before) {
      await db.from('players').update({
        squad_role: inXi.has(p.id) ? 'Starting XI' : onBench.has(p.id) ? 'Bench' : 'Reserve',
        plays: null, push: 0, freshness: 100, injured_for: 0,
      }).eq('id', p.id)
    }
    await db.from('clubs').update({ selected_formation: '3-5-2', selected_tactic: 'balanced' })
      .eq('id', club.id)
    const far = (mins: number) => new Date(Date.now() + mins * 60_000).toISOString()
    for (const [f, when] of [[A, -1], [B, 600], [C, 900]] as [Row, number][]) {
      await db.from('matches').update({
        status: 'scheduled', match_date: far(when), started_at: null, full_time_at: null,
        engine_state: null, commentary: [], match_stats: null, home_score: 0, away_score: 0,
        ht_home_score: null, ht_away_score: null, home_orders: {}, away_orders: {},
        home_formation: null, away_formation: null, home_queue: {}, away_queue: {},
        ready: {}, subs_used: {}, stats_applied: false, fatigue_applied: false,
        lineup_before: null, paused_until: null, pause_requests: {},
        pause_started_at: null, pause_minute: null,
      }).eq('id', f.id as string)
    }
    const savedXi = await xiOf()
    const savedIds = new Set(savedXi.map((p) => p.id))
    ok('the saved eleven counts to a 3-5-2', counts(savedXi) === '3-5-2', counts(savedXi))
    ok('and the club has picked 3-5-2', shapeOfXi(savedXi, '3-5-2') === '3-5-2', shapeOfXi(savedXi, '3-5-2'))
    ok('nobody has an assigned position saved', savedXi.every((p) => p.plays === null))
    say(`   eleven: ${lineup(savedXi)}`)
    say(`   bench:  ${lineup(bench)}`)

    /* ------------------------------------------------- PART A: his sequence */
    rule('A1. THE FIRST FIXTURE KICKS OFF (the real scheduler)')
    await tick()
    let a = await matchRow(A.id as string)
    ok('fixture A is live', a?.status === 'live', String(a?.status))
    const snapA = (a?.lineup_before as Row | null)?.home as { xi: string[]; bench: string[] } | undefined
    ok('its snapshot is the saved eleven',
      Boolean(snapA) && snapA!.xi.length === 11 && snapA!.xi.every((id) => savedIds.has(id)),
      JSON.stringify(snapA?.xi?.length))

    rule('A2. HE CHANGES SHAPE TO 4-4-2 DURING THE MATCH')
    const changed = await post({ id: A.id, action: 'formation', formation: '4-4-2' })
    ok('the route accepted it', changed.ok === true, JSON.stringify(changed).slice(0, 160))
    a = await matchRow(A.id as string)
    ok('the match row records 4-4-2', a?.home_formation === '4-4-2', String(a?.home_formation))
    ok('and it wrote orders onto the MATCH', Object.keys((a?.home_orders ?? {}) as Row).length > 0)
    const during = await squadOf(club.id as string)
    ok('no player row has an assigned position', during.every((p) => p.plays === null),
      JSON.stringify(during.filter((p) => p.plays !== null).map((p) => [p.name, p.plays])))
    const { data: clubNow } = await db.from('clubs').select('selected_formation').eq('id', club.id).maybeSingle()
    ok('the saved squad still says 3-5-2', clubNow?.selected_formation === '3-5-2',
      String(clubNow?.selected_formation))

    rule('A3. AND MAKES TWO SUBSTITUTIONS')
    const offs = (await xiOf()).filter((p) => p.position !== 'GK').slice(0, 2)
    const ons = (await squadOf(club.id as string))
      .filter((p) => p.squad_role === 'Bench' && p.position !== 'GK').slice(0, 2)
    const queued = await post({
      id: A.id, action: 'queue',
      subs: offs.map((p, i) => ({ off: p.id, on: ons[i].id })),
    })
    ok('the two changes are queued', queued.ok === true, JSON.stringify(queued).slice(0, 160))
    say(`   ${offs.map((p, i) => `${p.name} -> ${ons[i].name}`).join(', ')}`)
    let made = false
    for (let i = 0; i < 40 && !made; i++) {
      await wait(3000)
      await fetch(`${BASE}/api/match?id=${A.id}`, { headers: { Authorization: `Bearer ${token}` } })
      const m = await matchRow(A.id as string)
      made = ((m?.subs_used as { home?: number } | null)?.home ?? 0) >= 2
    }
    ok('both were made at the engine\'s own stoppage', made, 'they never happened')
    const mid = await squadOf(club.id as string)
    ok('the two who came off are Used',
      offs.every((p) => mid.find((x) => x.id === p.id)?.squad_role === 'Used'))
    ok('and the two who came on are in the eleven',
      ons.every((p) => mid.find((x) => x.id === p.id)?.squad_role === 'Starting XI'))

    rule('A4. FULL TIME, PROCESSED NORMALLY')
    /* the only clock the harness moves: a bench match is six minutes long and
       this brings its whistle forward. Nothing else about full time changes. */
    await db.from('matches').update({ full_time_at: new Date(Date.now() - 1000).toISOString() })
      .eq('id', A.id as string)
    await tick()
    await wait(1500)
    await tick()
    const after = await squadOf(club.id as string)
    const xiAfter = after.filter((p) => p.squad_role === 'Starting XI')
    ok('the saved eleven is back, man for man',
      xiAfter.length === 11 && xiAfter.every((p) => savedIds.has(p.id)),
      `${xiAfter.length}: ${lineup(xiAfter)}`)
    ok('nobody is left marked Used', after.every((p) => p.squad_role !== 'Used'),
      JSON.stringify(after.filter((p) => p.squad_role === 'Used').map((p) => p.name)))
    ok('no assigned position was left behind on any player',
      after.every((p) => p.plays === null),
      JSON.stringify(after.filter((p) => p.plays !== null).map((p) => [p.name, p.plays])))
    const { data: club2 } = await db.from('clubs').select('selected_formation').eq('id', club.id).maybeSingle()
    ok('the club still says 3-5-2', club2?.selected_formation === '3-5-2', String(club2?.selected_formation))
    ok('and the eleven still counts to a 3-5-2', counts(xiAfter) === '3-5-2', counts(xiAfter))

    rule('A5. THE NEXT FIXTURE')
    await db.from('matches').update({ match_date: new Date(Date.now() - 1000).toISOString() })
      .eq('id', B.id as string)
    await tick()
    const b = await matchRow(B.id as string)
    ok('fixture B is live', b?.status === 'live', String(b?.status))
    ok('it carries no formation of its own', b?.home_formation === null, String(b?.home_formation))
    ok('and no orders', Object.keys((b?.home_orders ?? {}) as Row).length === 0,
      JSON.stringify(b?.home_orders))
    const xiB = await xiOf()
    ok('its eleven is the saved eleven', xiB.every((p) => savedIds.has(p.id)), lineup(xiB))
    ok('which the engine plays as 3-5-2', shapeOfXi(xiB, '3-5-2') === '3-5-2', shapeOfXi(xiB, '3-5-2'))
    say('   >> a live change to 4-4-2, with substitutions, left NOTHING behind.')

    /* ------------------------------------------------- PART B: the other way */
    rule('B1. THE SAME SQUAD, AND NOT ONE TACTICAL CHANGE')
    await db.from('matches').update({ full_time_at: new Date(Date.now() - 1000).toISOString() })
      .eq('id', B.id as string)
    await tick()
    await wait(1500)
    await tick()
    const restB = await xiOf()
    ok('fixture B restored the saved eleven too', restB.every((p) => savedIds.has(p.id)), lineup(restB))

    rule('B2. TWO OF THE ELEVEN ARE HURT AT FULL TIME')
    /**
     * apply_match_fatigue injures a man of the eleven on a roll of its own
     * (migration 023) -- no event, no notification, nothing in the
     * commentary. Here two midfielders are marked injured directly, which is
     * the same column by the same rule, so that the next step is reached in
     * one run rather than on the engine's dice.
     */
    const twoMids = restB.filter((p) => LINE[p.position] === 'M').slice(0, 2)
    for (const p of twoMids) {
      await db.from('players').update({ injured_for: 3 }).eq('id', p.id)
    }
    say(`   hurt: ${twoMids.map((p) => `${p.position} ${p.name}`).join(', ')}`)

    rule('B3. COVER_INJURIES PUTS OUT A LEGAL SIDE BEFORE THE NEXT KICKOFF')
    await db.from('matches').update({ match_date: new Date(Date.now() + 60_000).toISOString() })
      .eq('id', C.id as string)
    await tick()          // coverInjuriesSoon runs for anything due within two minutes
    const coveredXi = await xiOf()
    ok('both injured men are out of the eleven',
      twoMids.every((p) => !coveredXi.some((x) => x.id === p.id)), lineup(coveredXi))
    ok('the eleven is still eleven', coveredXi.length === 11, String(coveredXi.length))
    const camein = coveredXi.filter((p) => !savedIds.has(p.id))
    say(`   came in: ${lineup(camein)}`)
    const brokeLine = camein.filter((p) => LINE[p.position] !== 'M')
    ok('with one midfielder on the bench, the second cover came from another line',
      brokeLine.length > 0, JSON.stringify(camein.map((p) => p.position)))
    const nowShape = shapeOfXi(coveredXi, '3-5-2')
    ok('so the eleven no longer counts to the chosen 3-5-2', counts(coveredXi) !== '3-5-2', counts(coveredXi))
    const { data: club3 } = await db.from('clubs').select('selected_formation').eq('id', club.id).maybeSingle()
    ok('while the club still says 3-5-2', club3?.selected_formation === '3-5-2', String(club3?.selected_formation))
    ok('nobody has an assigned position saved', coveredXi.every((p) => p.plays === null))
    say(`   >> the club picked 3-5-2; the eleven makes ${counts(coveredXi)};`
      + ` shapeFor hands the engine ${nowShape}.`)
    say('   >> that is the screen Ola photographed, from injuries alone.')

    rule('B4. AND HE IS TOLD, WHICH IS THE REPAIR')
    /**
     * Before 10 November nothing was raised at all: cover_injuries has
     * returned `changes` since migration 024 and the scheduler threw them
     * away. This is the whole of the fix -- the same man is still chosen to
     * come in -- so these four lines are the regression.
     */
    const { data: notes } = await db.from('notifications')
      .select('kind, title, body, href, subject_id, created_at').eq('club_id', club.id)
      .eq('kind', 'squad_covered').gte('created_at', startedAt)
    const note = (notes ?? [])[0]
    ok('a notice was raised about the change to the eleven', Boolean(note), JSON.stringify(notes))
    ok('exactly one, for this fixture', (notes ?? []).length === 1 && note?.subject_id === C.id,
      JSON.stringify((notes ?? []).map((n) => n.subject_id)))
    ok('it names both injured men and both who came in',
      twoMids.every((p) => String(note?.body ?? '').includes(p.name))
      && camein.every((p) => String(note?.body ?? '').includes(p.name)), String(note?.body))
    ok('and it says what became of his shape',
      String(note?.body ?? '').includes(counts(coveredXi)) && String(note?.body ?? '').includes('3-5-2'),
      String(note?.body))
    ok('with somewhere to go and fix it', note?.href === '/squad', String(note?.href))
    say(`   "${note?.title}" -- ${note?.body}`)

    /* a second tick must not announce it twice */
    await tick()
    const { data: again } = await db.from('notifications')
      .select('id').eq('club_id', club.id).eq('kind', 'squad_covered').gte('created_at', startedAt)
    ok('a second scheduler tick does not announce it again', (again ?? []).length === 1,
      String((again ?? []).length))

    /* ------------------------------- PART C: when the notice cannot be written */
    rule('C1. THE COVER SUCCEEDS AND THE NOTICE FAILS')
    /**
     * Ola, 10 November: "verify one failure case: cover_injuries succeeds,
     * but inserting the notification fails."
     *
     * Made to fail for real rather than mocked: service_role loses INSERT on
     * the table for the length of one scheduler tick, so the insert is
     * refused by the database exactly as a permission or schema fault would
     * refuse it. The grant is put back in the `finally` below whatever
     * happens.
     */
    const pg = new Client({ connectionString: PG })
    await pg.connect()
    let revoked = false
    try {
      const spare = (await xiOf()).find((p) => LINE[p.position] === 'M' && !twoMids.some((m) => m.id === p.id))
      if (!spare) throw new Error('no midfielder left in the eleven to injure')
      await db.from('players').update({ injured_for: 3 }).eq('id', spare.id)
      say(`   hurt: ${spare.position} ${spare.name}`)

      await pg.query('revoke insert on public.notifications from service_role')
      revoked = true
      await db.from('matches').update({ match_date: new Date(Date.now() + 60_000).toISOString() })
        .eq('id', D.id as string)
      const xiBefore = (await xiOf()).map((p) => p.id).sort().join(',')
      await tick()

      const coveredAgain = await xiOf()
      ok('the replacement still happened', !coveredAgain.some((p) => p.id === spare.id),
        lineup(coveredAgain))
      ok('and the eleven is still eleven', coveredAgain.length === 11, String(coveredAgain.length))
      const { data: none } = await db.from('notifications')
        .select('id').eq('club_id', club.id).eq('kind', 'squad_covered').eq('subject_id', D.id as string)
      ok('but no notice was written', (none ?? []).length === 0, JSON.stringify(none))
      ok('and the eleven did change, so this is the case we meant to make',
        xiBefore !== coveredAgain.map((p) => p.id).sort().join(','))

      rule('C2. THE NEXT SCHEDULER RUN, WITH THE WRITE WORKING AGAIN')
      await pg.query('grant insert on public.notifications to service_role')
      revoked = false
      const xiNow = (await xiOf()).map((p) => p.id).sort().join(',')
      await tick()
      const { data: late } = await db.from('notifications')
        .select('id, body').eq('club_id', club.id).eq('kind', 'squad_covered')
        .eq('subject_id', D.id as string)
      /**
       * THE ANSWER, AND IT IS NO. cover_injuries is idempotent: on this tick
       * it looks for injured men IN THE ELEVEN, finds none because it moved
       * them last time, and returns an empty `changes`. The pairing it
       * returned lives only in the failed request's memory, so there is
       * nothing left to announce. The notice for this fixture is lost.
       *
       * Recovering it means remembering the pairing somewhere that survives
       * the request -- which is the migration described in the PR, not a
       * retry.
       */
      ok('the lost notice is NOT recovered on the next run', (late ?? []).length === 0,
        JSON.stringify(late))
      ok('the squad is not changed a second time',
        (await xiOf()).map((p) => p.id).sort().join(',') === xiNow)

      rule('C3. AND THE MATCH KICKS OFF REGARDLESS')
      await db.from('matches').update({ match_date: new Date(Date.now() - 1000).toISOString() })
        .eq('id', D.id as string)
      await tick()
      const d = await matchRow(D.id as string)
      ok('fixture D is live', d?.status === 'live', String(d?.status))
      const snapD = (d?.lineup_before as Row | null)?.home as { xi: string[] } | undefined
      ok('with the covered eleven, eleven men',
        snapD?.xi?.length === 11, JSON.stringify(snapD?.xi?.length))
      ok('a failed notice never stood between a side and its kickoff', d?.status === 'live')

      rule('C4. AND NOTHING ELSE ON THE BENCH WAS PLAYED')
      /* the isolation this harness owes the rest of the database, measured
         rather than assumed: the real scheduler plays everything due, so the
         only fixtures it may have started are the four this run recorded */
      const { data: started } = await db.from('matches')
        .select('id, status, started_at, home_club_id, away_club_id')
        .gte('started_at', startedAt)
      const strays = (started ?? []).filter((m) => !ours.has(String(m.id)))
      ok('no fixture outside this run\'s four was started',
        strays.length === 0,
        JSON.stringify(strays.map((m) => [String(m.id).slice(0, 8), m.started_at])))
      say(`   fixtures started by this run: ${(started ?? []).length}, all of them its own`)
    } finally {
      if (revoked) await pg.query('grant insert on public.notifications to service_role')
      const { rows } = await pg.query(
        "select has_table_privilege('service_role', 'public.notifications', 'INSERT') as ins")
      say(`   service_role can insert again: ${rows[0].ins}`)
      await pg.end()
    }
  } catch (e) {
    failures++
    say()
    say('THE RUN DID NOT FINISH:')
    say('   ' + String(e instanceof Error ? e.stack ?? e.message : e).split('\n').join('\n   '))
  } finally {
    await restore()
  }

  say()
  say(failures === 0 ? 'ALL CHECKS PASSED.' : `${failures} FAILED.`)
  process.exit(failures === 0 ? 0 : 1)
})()

}
