/**
 * Tactix FM — which match serves which sanction
 *
 *   npx --yes tsx sim/ban-timeline.ts
 *   npx --yes tsx sim/ban-timeline.ts restore     (after a crash)
 *
 * THE DEFECT THIS EXISTS FOR. 091 held one ban_since per player, the date of
 * the LATEST sanction imposed on him, and served a ban only from a match
 * played after it. With two bans overlapping and a completion arriving out
 * of order, a fixture he sat out served nothing, and a sanction outlasted
 * the timeline by a match. I reported that as erring long and therefore
 * harmless. It was not approved and it is not harmless.
 *
 * HOW THIS CHECKS IT, AND WHY IT IS NOT CIRCULAR. The timeline below is
 * written out BY HAND, fixture by fixture, before any code runs: which
 * sanction each match serves and how many matches he is left with after it.
 * Nothing in it is read from the database or derived from the function. The
 * same football is then processed in three different ORDERS and every order
 * is checked against that one table.
 *
 * THE BENCH ONLY. The project ref is checked by name before the first write;
 * every row touched is recorded to .ban-timeline/ first and put back in a
 * `finally`, on Ctrl-C, or afterwards with `restore`, and read back field by
 * field.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs'
import { assertBenchHttpUrl } from './benchOnly'

const SAVE = '.ban-timeline/before.json'
const RESTORE_ONLY = process.argv.includes('restore')

function env() {
  for (const f of ['.env.test.local', '.env.local']) {
    let t = ''
    try { t = readFileSync(f, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
let pass = 0
const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  if (cond) { pass++; say(`   PASS  ${what}${detail ? `  (${detail})` : ''}`) }
  else { fail.push(what); say(`   FAIL  ${what}${detail ? `  (${detail})` : ''}`) }
}

type Row = Record<string, unknown>

/* ====================================================================== *
 *  THE TIMELINE, WRITTEN OUT BEFORE ANYTHING RUNS
 *
 *  Eight league fixtures for one club, dated d1 to d8 in order, and one
 *  player. THE FOOTBALL IS REACHABLE, which the first version of this
 *  table was not: it had him sent off in a fixture he was suspended for.
 *  What actually produces two overlapping bans is a DELAYED COMPLETION --
 *  fixture 2's cards have not been processed yet, so nothing has suspended
 *  him and he plays fixture 3 and is sent off again.
 *
 *    fixture 2   a SECOND-YELLOW dismissal   -> 1 match
 *    fixture 3   a STRAIGHT RED              -> 3 matches
 *
 *  Both are earned before either is served, so his sanctions overlap: four
 *  matches outstanding, the one-match ban the older of the two.
 *
 *  A ban is served by a match he MISSED, and the approved rules say it
 *  begins at the next qualifying match. So:
 * ---------------------------------------------------------------------- *
 *   fixture | he is      | it serves            | left after it
 *   --------|------------|----------------------|---------------
 *      1    | available  | nothing              | 0
 *      2    | sent off   | nothing (it EARNED)  | 1
 *      3    | sent off   | nothing (he PLAYED)  | 4
 *      4    | SUSPENDED  | second-yellow 1 of 1 | 3
 *      5    | SUSPENDED  | straight-red  1 of 3 | 2
 *      6    | SUSPENDED  | straight-red  2 of 3 | 1
 *      7    | SUSPENDED  | straight-red  3 of 3 | 0
 *      8    | available  | nothing              | 0
 *
 *  HE MISSES FOUR MATCHES: fixtures 4, 5, 6 and 7.
 *
 *  Fixture 3's row is the one 092 got wrong. He was sent off in it, so he
 *  was on the pitch for it, so it is not football he missed -- and it must
 *  serve nothing, whichever order the two completions arrive in.
 * ====================================================================== */

/** what the hand-written table above says, as data */
interface Step {
  /** 1-based fixture number in date order */
  fixture: number
  /** the sanction this fixture serves, or null */
  serves: 'second-yellow' | 'straight-red' | null
  /** matches still to serve once this fixture has been processed */
  left: number
  /** was he on the team sheet? */
  played: boolean
}
const TIMELINE: Step[] = [
  { fixture: 1, serves: null,            left: 0, played: true },
  { fixture: 2, serves: null,            left: 1, played: true },
  { fixture: 3, serves: null,            left: 4, played: true },
  { fixture: 4, serves: 'second-yellow', left: 3, played: false },
  { fixture: 5, serves: 'straight-red',  left: 2, played: false },
  { fixture: 6, serves: 'straight-red',  left: 1, played: false },
  { fixture: 7, serves: 'straight-red',  left: 0, played: false },
  { fixture: 8, serves: null,            left: 0, played: true },
]
/** read off the table, not counted by the code under test */
const MISSED = ['4', '5', '6', '7']
const TOTAL_IMPOSED = 1 + 3

/**
 * THE TRAJECTORY WHEN COMPLETIONS ARRIVE OUT OF ORDER.
 *
 * The same football and the same four matches missed, but fixture 2 is
 * processed after fixture 3 -- so "left after it" differs while the
 * processing catches up, and is written out separately rather than fudged
 * with a loose assertion. Keyed by fixture number.
 */
const LEFT_WHEN_F2_IS_LATE: Record<number, number> = {
  1: 0,   // nothing yet
  3: 3,   // the straight red is imposed first; he played it, so it serves nothing
  2: 4,   // and now the second yellow, earned earlier, is added
  4: 3,   // serves the older sanction
  5: 2,
  6: 1,
  7: 0,
  8: 0,
}

interface Saved { matches: Row[]; players: Row[]; seasons: Row[] }

async function putBack(db: SupabaseClient, s: Saved) {
  for (const m of s.matches) {
    const { id, ...rest } = m as { id: string }
    await db.from('matches').update(rest).eq('id', id)
  }
  for (const p of s.players) {
    const { id, ...rest } = p as { id: string }
    await db.from('players').update(rest).eq('id', id)
  }
  for (const se of s.seasons) {
    const { id, ...rest } = se as { id: string }
    await db.from('seasons').update(rest).eq('id', id)
  }
  /* and read it back, field by field */
  let off = 0
  for (const m of s.matches) {
    const { id, ...rest } = m as { id: string }
    const { data } = await db.from('matches')
      .select('status, commentary, discipline_applied, match_date, forfeit, is_friendly, lineup_before')
      .eq('id', id).maybeSingle()
    for (const k of Object.keys(rest)) {
      const want = JSON.stringify((rest as Row)[k] ?? null)
      const got = JSON.stringify((data as Row | null)?.[k] ?? null)
      if (k in (data ?? {}) && want !== got) off++
    }
  }
  for (const p of s.players) {
    const { id, ...rest } = p as { id: string }
    const { data } = await db.from('players')
      .select('yellows_season, ban_matches, ban_since, ban_reason, bans')
      .eq('id', id).maybeSingle()
    for (const k of Object.keys(rest)) {
      const want = JSON.stringify((rest as Row)[k] ?? null)
      const got = JSON.stringify((data as Row | null)?.[k] ?? null)
      if (want !== got) off++
    }
  }
  say(`   ${s.matches.length} matches and ${s.players.length} players read back,`
    + ` ${off} field(s) not as recorded`)
  return off === 0
}

async function main() {
  env()
  const URL = process.env.TEST_SUPABASE_URL
  const SECRET = process.env.TEST_SUPABASE_SECRET_KEY
  if (!URL || !SECRET) throw new Error('.env.test.local is incomplete')
  const ref = assertBenchHttpUrl(URL)
  const db = createClient(URL, SECRET, { auth: { persistSession: false } })
  say(`WHICH MATCH SERVES WHICH SANCTION   ${new Date().toISOString()}`)
  say(`   target: ${ref} (bench)`)

  if (RESTORE_ONLY) {
    if (!existsSync(SAVE)) throw new Error(`nothing recorded at ${SAVE}`)
    const good = await putBack(db, JSON.parse(readFileSync(SAVE, 'utf8')) as Saved)
    say(good ? 'put back from the recording.' : 'PUT BACK INCOMPLETE')
    process.exit(good ? 0 : 1)
  }

  /* ----------------------------------------------------- the stage ---- */
  const { data: club } = await db.from('clubs')
    .select('id, name').not('claimed_by', 'is', null).order('id').limit(1).maybeSingle()
  if (!club) throw new Error('no claimed club on the bench')

  /* nine, because order C needs one extra fixture dated between two others */
  const { data: fixtures } = await db.from('matches')
    .select('*')
    .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
    .eq('is_friendly', false).not('league_id', 'is', null)
    .order('match_date').limit(9)
  if (!fixtures || fixtures.length < 9) {
    throw new Error(`need nine league fixtures for ${club.name}, found ${fixtures?.length ?? 0}`)
  }

  const { data: squad } = await db.from('players')
    .select('id, name, yellows_season, ban_matches, ban_since, ban_reason, bans')
    .eq('club_id', club.id).order('id')
  if (!squad || squad.length < 1) throw new Error('that club has no players')
  const HIM = squad[0] as { id: string; name: string }

  const seasonId = fixtures[0].season_id as string
  const { data: seasonRow } = await db.from('seasons')
    .select('id, discipline_cleared_at').eq('id', seasonId).maybeSingle()

  mkdirSync('.ban-timeline', { recursive: true })
  const saved: Saved = {
    matches: (fixtures as Row[]).map((m) => ({
      id: m.id, status: m.status, commentary: m.commentary, is_friendly: m.is_friendly,
      forfeit: m.forfeit, discipline_applied: m.discipline_applied, match_date: m.match_date,
      lineup_before: m.lineup_before,
    })),
    players: (squad as Row[]).map((p) => ({
      id: p.id, yellows_season: p.yellows_season, ban_matches: p.ban_matches,
      ban_since: p.ban_since, ban_reason: p.ban_reason, bans: p.bans,
    })),
    seasons: seasonRow ? [{ id: seasonRow.id, discipline_cleared_at: seasonRow.discipline_cleared_at }] : [],
  }
  writeFileSync(SAVE, JSON.stringify(saved, null, 1))
  say(`   ${club.name} · ${HIM.name} · 9 fixtures and ${squad.length} players recorded`)

  let restored = false
  const restore = async () => {
    if (restored) return
    restored = true
    rule('PUTTING THE BENCH BACK')
    const good = await putBack(db, saved)
    if (good) rmSync(SAVE, { force: true })
    else say(`   LEFT ${SAVE} IN PLACE: put it back with "restore"`)
    return good
  }
  process.on('SIGINT', () => { void restore().then(() => process.exit(130)) })

  /* ------------------------------------------------------- helpers ---- */
  const side = (m: Row) => (m.home_club_id === club.id ? 'home' : 'away')
  const card = (minute: number, m: Row, type: string, redKind?: string) => ({
    minute, type, team: side(m), player: HIM.name, playerId: HIM.id,
    ...(redKind ? { redKind } : {}),
    commentary: `${HIM.name}.`,
  })

  /**
   * A team sheet with him on it, or without.
   *
   * Eleven other ids are needed either way -- restore_lineups refuses a
   * snapshot that is not eleven different players of that club -- so the
   * sheet is built from the squad, and he takes a place in it or does not.
   */
  const others = (squad as { id: string }[]).filter((q) => q.id !== HIM.id).map((q) => q.id)
  const sheet = (m: Row, withHim: boolean) => {
    const mine = withHim ? [HIM.id, ...others.slice(0, 10)] : others.slice(0, 11)
    const subsOf = others.slice(11, 16)
    const ours = { xi: mine, bench: subsOf }
    const theirs = { xi: [] as string[], bench: [] as string[] }
    return side(m) === 'home' ? { home: ours, away: theirs } : { home: theirs, away: ours }
  }

  /** day d of the run, so the dates are strictly ordered and controllable */
  const D0 = Date.UTC(2026, 0, 1, 15, 0, 0)
  const day = (d: number) => new Date(D0 + d * 24 * 3600_000).toISOString()

  /**
   * THE SAME FOOTBALL EVERY TIME, and every fixture carries a TEAM SHEET.
   *
   * lineup_before is what playMatch writes at kickoff and what 093 reads to
   * decide whether a match is one he missed. Staging it is not decoration:
   * without it every fixture looks like one he sat out, which is the state
   * the first version of this test was silently asserting against.
   *
   * Fixtures 1, 2, 3 and 8 have him on the sheet. Fixtures 4 to 7 do not --
   * he was suspended and the pre-kickoff cover had taken him out, which is
   * the row the table above describes.
   */
  const stage = async (withExtra: boolean) => {
    for (const p of squad as Row[]) {
      await db.from('players').update({
        yellows_season: 0, ban_matches: 0, ban_since: null, ban_reason: null,
        bans: [],
      }).eq('id', p.id as string)
    }
    await db.from('seasons').update({ discipline_cleared_at: null }).eq('id', seasonId)

    const f = fixtures as Row[]
    for (let i = 0; i < 8; i++) {
      const commentary =
        i === 1 ? [card(40, f[i], 'yellow_card'), card(70, f[i], 'yellow_card'),
                   card(70, f[i], 'red_card', 'second-yellow')]
        : i === 2 ? [card(55, f[i], 'red_card', 'straight')]
        : []
      await db.from('matches').update({
        status: 'completed', is_friendly: false, forfeit: null,
        discipline_applied: false, commentary, match_date: day(i + 1),
        lineup_before: sheet(f[i], TIMELINE[i].played),
      }).eq('id', f[i].id as string)
    }
    /* the ninth, dated between fixtures 3 and 4, and he played it: it is
       used only by order C, where it arrives late */
    await db.from('matches').update({
      status: 'completed', is_friendly: false, forfeit: null,
      discipline_applied: !withExtra, commentary: [], match_date: day(3.5),
      lineup_before: sheet(f[8], true),
    }).eq('id', f[8].id as string)
  }

  /** process one fixture and report what it served */
  const process1 = async (i: number) => {
    const { data, error } = await db.rpc('apply_match_discipline',
      { p_match: (fixtures as Row[])[i].id })
    if (error) throw new Error(`fixture ${i + 1}: ${error.message}`)
    const out = data as {
      served?: number
      servedDetail?: { name?: string; why?: string; earned?: string | null; left?: number }[]
      banned?: { why?: string; matches?: number; earned?: string }[]
      played?: string
    }
    const mine = (out.servedDetail ?? []).filter((d) => d.name === HIM.name)
    const left = (await db.from('players').select('ban_matches, bans')
      .eq('id', HIM.id).maybeSingle()).data as { ban_matches: number; bans: Row[] }
    return {
      servedWhy: mine[0]?.why ?? null,
      earned: mine[0]?.earned ?? null,
      played: out.played ?? null,
      left: left.ban_matches ?? 0,
      list: left.bans ?? [],
      imposed: out.banned ?? [],
    }
  }

  const label = ['1', '2', '3', '4', '5', '6', '7', '8', '3b']

  /**
   * ONE ORDER, CHECKED AGAINST THE HAND-WRITTEN TABLE.
   *
   * `order` is the processing order as fixture indexes. The timeline is
   * indexed by fixture NUMBER, so a late completion is checked against its
   * own row in the table and not against where it happened to be processed.
   */
  const runOrder = async (
    name: string, order: number[], strict: boolean, extra = false,
    expect?: Record<number, number>,
  ) => {
    rule(name)
    await stage(extra)
    let servedTotal = 0
    const servedBy: Record<string, string[]> = {}
    const ordering: string[] = []

    for (const i of order) {
      const r = await process1(i)
      ordering.push(label[i])
      if (r.servedWhy) {
        servedTotal++
        ;(servedBy[r.servedWhy] ??= []).push(label[i])
        /* THE INVARIANT THAT HOLDS IN EVERY ORDER: no match serves a
           sanction earned after that football was played. */
        if (r.earned && r.played && !(new Date(r.earned) < new Date(r.played))) {
          ok(`fixture ${label[i]} served nothing earned after it`, false,
            `earned ${r.earned} is not before ${r.played}`)
        }
      }
      if (strict) {
        const step = TIMELINE.find((t) => t.fixture === i + 1)!
        /* the table's own "left after it" in order, and the separately
           written-out trajectory when fixture 2 is late */
        const want = expect ? expect[i + 1] : step.left
        ok(`fixture ${step.fixture}: serves ${step.serves ?? 'nothing'}, ${want} left`,
          r.servedWhy === step.serves && r.left === want,
          `served ${r.servedWhy ?? 'nothing'}, ${r.left} left`)
      }
    }
    say(`   processed: ${ordering.join(' ')}`)

    /* THE THREE THINGS THAT MUST HOLD WHATEVER THE ORDER */
    ok('every imposed match was served, no more and no fewer',
      servedTotal === TOTAL_IMPOSED, `${servedTotal} of ${TOTAL_IMPOSED}`)
    const after = (await db.from('players').select('ban_matches, bans')
      .eq('id', HIM.id).maybeSingle()).data as { ban_matches: number; bans: Row[] }
    ok('nothing is left outstanding at the end of the run',
      (after.ban_matches ?? 0) === 0 && (after.bans ?? []).length === 0,
      `${after.ban_matches} left, list ${JSON.stringify(after.bans)}`)
    ok('the one-match sanction was served exactly once',
      (servedBy['second-yellow'] ?? []).length === 1,
      (servedBy['second-yellow'] ?? []).join(',') || 'never')
    ok('the three-match sanction was served exactly three times',
      (servedBy['straight-red'] ?? []).length === 3,
      (servedBy['straight-red'] ?? []).join(',') || 'never')
    for (const [why, by] of Object.entries(servedBy)) {
      say(`   ${why} served by fixture(s) ${by.join(', ')}`)
    }
    return servedBy
  }

  try {
    /* ---------------------------------------------------------------- */
    const inOrder = await runOrder(
      'A. IN ORDER, AS THE SCHEDULER DOES IT WHEN NOTHING IS LATE',
      [0, 1, 2, 3, 4, 5, 6, 7], true)
    ok('and the matches that served are the four the table names',
      JSON.stringify([...(inOrder['second-yellow'] ?? []), ...(inOrder['straight-red'] ?? [])])
        === JSON.stringify(MISSED),
      JSON.stringify([...(inOrder['second-yellow'] ?? []), ...(inOrder['straight-red'] ?? [])]))
    ok('and the fixture he was sent off in served nothing, because he played it',
      !Object.values(inOrder).flat().includes('3'),
      JSON.stringify(inOrder))

    /* ---------------------------------------------------------------- */
    /**
     * B. THE DELAYED COMPLETION, WHICH IS WHAT MAKES TWO BANS OVERLAP.
     *
     * Fixture 2's completion is processed AFTER fixture 3's -- the delay
     * that let him play fixture 3 in the first place. So the three-match
     * ban is imposed before the one-match ban that was earned earlier, and
     * he carries both.
     *
     * 091 finished this run with a match still outstanding: its single
     * ban_since had been moved to the later sanction, so the fixture that
     * should have served the earlier one served nothing. 092 fixed the
     * count. 093 is what stops fixture 3 -- which he played -- serving
     * anything at all.
     */
    const outOfOrder = await runOrder(
      'B. FIXTURE 2 COMPLETED LATE, AFTER FIXTURE 3 (two bans overlapping)',
      [0, 2, 1, 3, 4, 5, 6, 7], true, false, LEFT_WHEN_F2_IS_LATE)
    ok('the first fixture he missed served the OLDER sanction',
      (outOfOrder['second-yellow'] ?? [])[0] === '4',
      (outOfOrder['second-yellow'] ?? []).join(',') || 'never')
    ok('and the newer sanction was served by the three fixtures after it',
      JSON.stringify(outOfOrder['straight-red'] ?? []) === JSON.stringify(['5', '6', '7']),
      JSON.stringify(outOfOrder['straight-red'] ?? []))
    ok('the fixture he played while the ban was in the post served nothing',
      !Object.values(outOfOrder).flat().includes('3'),
      JSON.stringify(outOfOrder))
    ok('and the matches that served are the same four as in order A',
      JSON.stringify([...(outOfOrder['second-yellow'] ?? []), ...(outOfOrder['straight-red'] ?? [])])
        === JSON.stringify(MISSED),
      JSON.stringify([...(outOfOrder['second-yellow'] ?? []), ...(outOfOrder['straight-red'] ?? [])]))

    /* ---------------------------------------------------------------- */
    /**
     * C. A THIRD FIXTURE HE PLAYED, ARRIVING LAST OF ALL.
     *
     * A ninth fixture at d3.5 -- after both offences in date terms but
     * before any of the matches he missed -- which he also played, and
     * whose completion arrives last. Under 092 this was the clearest form
     * of the fault: a fixture he had played would take a match off a ban,
     * and the one left over would be served by fixture 8, a week after the
     * suspension should have ended.
     *
     * The four matches that serve must still be exactly fixtures 4 to 7.
     */
    const chain = await runOrder(
      'C. AND A FIXTURE HE PLAYED ARRIVING LAST OF ALL',
      [0, 2, 1, 3, 4, 5, 6, 8], false, true)
    ok('the fixture he played serves nothing, however late it arrives',
      !Object.values(chain).flat().includes('3b'),
      JSON.stringify(chain))
    ok('and the four that served are the four he missed',
      JSON.stringify([...(chain['second-yellow'] ?? []), ...(chain['straight-red'] ?? [])])
        === JSON.stringify(MISSED),
      JSON.stringify([...(chain['second-yellow'] ?? []), ...(chain['straight-red'] ?? [])]))

    /* ---------------------------------------------------------------- */
    rule('D. AND A BAN SET BY HAND, WITH NO LIST BEHIND IT, STILL SERVES')
    /**
     * The column is new, so a row can carry ban_matches with an empty list:
     * anything written before 092, and anything set at the SQL editor. If
     * that served nothing his suspension would be permanent.
     */
    await stage(false)
    await db.from('players').update({
      ban_matches: 2, ban_reason: 'straight-red', ban_since: null, bans: [],
    }).eq('id', HIM.id)
    /* two fixtures he was not part of, with nothing in their commentary, so
       the only thing either can do is serve */
    for (const i of [0, 7]) {
      await db.from('matches').update({
        discipline_applied: false, commentary: [],
        lineup_before: sheet((fixtures as Row[])[i], false),
      }).eq('id', (fixtures as Row[])[i].id as string)
    }
    const hand1 = await process1(0)
    ok('a hand-set ban of 2 is served down to 1', hand1.left === 1, String(hand1.left))
    ok('and it now has a list behind it', (hand1.list ?? []).length === 1,
      JSON.stringify(hand1.list))
    const hand2 = await process1(7)
    ok('and the next match he missed serves the last of it',
      hand2.left === 0, String(hand2.left))
  } finally {
    await restore()
  }

  say()
  say('='.repeat(64))
  if (fail.length) {
    say(`${pass} passed, ${fail.length} FAILED`)
    for (const f of fail) say('  FAIL  ' + f)
    process.exit(1)
  }
  say(`Every check passed (${pass}).`)
}

main().catch((e: unknown) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
