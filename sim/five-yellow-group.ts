/**
 * Tactix FM — the five-yellow group, against the bench
 *
 *   npx --yes tsx sim/five-yellow-group.ts
 *   npx --yes tsx sim/five-yellow-group.ts restore
 *
 * THE BENCH ONLY (zmbyehqbmvbooxrhxhkw). The address is checked before a
 * client is built and the server is asked which cluster it is before the
 * first write, so production is never dialled.
 *
 * WHAT IT CHECKS, in the words the work was asked for:
 *
 *   five bookings stay visible until their ban is served, then go
 *   newer bookings survive that clearance
 *   serving an UNRELATED ban does not clear the pending group
 *   a COMBINED sanction keeps its count through every decrement
 *   legacy entries render honestly -- known where known, silent where not
 *   ban lengths, serving order, counters and retries are UNCHANGED
 *   a transfer preserves the information
 *
 * THE LAST OF THOSE IS NOT CHECKED BY ASSERTION, IT IS CHECKED BY DIFFERENCE.
 * The whole scenario is run twice -- once with 099 installed, which is what
 * production runs today, and once with 109 -- and the two sets of player rows
 * are compared with the `fives` key stripped out. Equal means 109 changed
 * nothing but the thing it was written to add. An assertion I chose could
 * miss a field; a diff of every field cannot.
 *
 * RECORDED, THEN PUT BACK. Every row it touches, and the live definition of
 * apply_match_discipline, are written to .five-yellow-group/recorded.json
 * before the first write and restored in a `finally`. `restore` replays that
 * recording on its own if a run is interrupted.
 */
import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { readCards, cardChip, cardLines, type Disciplined } from '../lib/discipline'

const RESTORE_ONLY = process.argv.includes('restore')
const DIR = '.five-yellow-group'
const SAVE = DIR + '/recorded.json'
const M099 = 'supabase/migrations/099_a_card_belongs_to_the_man_who_played.sql'
const M109 = 'supabase/migrations/109_a_five_yellow_group_says_so.sql'

function env() {
  for (const f of ['.env.test.local']) {
    let t = ''
    try { t = readFileSync(f, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
let pass = 0
const failed: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  if (cond) { pass++; say('   PASS  ' + what + (detail ? '  (' + detail + ')' : '')) }
  else { failed.push(what + (detail ? ' -- ' + detail : '')); say('   FAIL  ' + what + (detail ? '  (' + detail + ')' : '')) }
}

type Row = Record<string, unknown>
interface Saved {
  functionDef: string | null
  players: Row[]
  matches: Row[]
}

/** The columns this harness writes, and therefore the ones it records. */
const P_COLS = 'id, club_id, squad_role, yellows_season, ban_matches, ban_since, ban_reason, bans'
const M_COLS = 'id, status, match_date, started_at, full_time_at, commentary, lineup_before,'
  + ' discipline_applied, forfeit, is_friendly, league_id, season_id, home_club_id, away_club_id'

/**
 * node-postgres turns a JS ARRAY into Postgres array syntax -- `{}` for an
 * empty one -- which jsonb rejects as "invalid input syntax for type json".
 * An empty `bans` is the commonest value there is, so a restore written
 * without this fails on the first row and leaves the bench as the test left
 * it. Every object and array goes back as text with an explicit ::jsonb.
 */
function bind(v: unknown): { text: boolean; value: unknown } {
  if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
    return { text: true, value: JSON.stringify(v) }
  }
  return { text: false, value: v }
}

async function putBack(c: Client, s: Saved) {
  const restore = async (table: string, rows: Row[]) => {
    for (const row of rows) {
      const { id, ...rest } = row as { id: string }
      const keys = Object.keys(rest)
      if (!keys.length) continue
      const bound = keys.map((k) => bind((rest as Row)[k]))
      await c.query(
        'update ' + table + ' set '
        + keys.map((k, i) => k + ' = $' + (i + 2) + (bound[i].text ? '::jsonb' : '')).join(', ')
        + ' where id = $1',
        [id, ...bound.map((b) => b.value)],
      )
    }
  }
  await restore('players', s.players)
  await restore('matches', s.matches)
  if (s.functionDef) await c.query(s.functionDef)
}

/** A sanction list in a comparable, order-independent, fives-blind shape. */
function stripFives(bans: unknown): unknown {
  if (!Array.isArray(bans)) return bans
  return bans.map((e) => {
    const { fives, ...rest } = (e ?? {}) as Record<string, unknown>
    void fives
    return rest
  })
}

/** What one player row looks like for the differential, fives removed. */
function comparable(p: Row): string {
  return JSON.stringify({
    yellows_season: p.yellows_season,
    ban_matches: p.ban_matches,
    ban_since: p.ban_since instanceof Date ? (p.ban_since as Date).toISOString() : p.ban_since,
    ban_reason: p.ban_reason,
    bans: stripFives(p.bans),
  })
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  /** has THIS run written the recording yet? Nothing is written before it. */
  let recorded = false
  try {
    await requireBenchServer(c, ref)
    say('target: ' + ref + ' (bench)')

    if (RESTORE_ONLY) {
      if (!existsSync(SAVE)) throw new Error('nothing recorded at ' + SAVE)
      await putBack(c, JSON.parse(readFileSync(SAVE, 'utf8')) as Saved)
      say('put back from the recording.')
      return
    }

    // ------------------------------------------------------ 0. the ground
    rule('0. WHAT THIS DATABASE WILL ACTUALLY DO')

    const act = await c.query(
      "select count(*)::int n from information_schema.tables"
      + " where table_schema = 'public' and table_name = 'discipline_activation'")
    const hasAct = (act.rows[0] as { n: number }).n > 0
    let awaiting = false
    if (hasAct) {
      const r = await c.query('select count(*)::int n from discipline_activation where app_live_at is null')
      awaiting = (r.rows[0] as { n: number }).n > 0
    }
    say('   discipline_activation present: ' + hasAct + ', awaiting confirmation: ' + awaiting)
    ok('the discipline pass is not gated off on this database', !awaiting,
      awaiting ? 'a row with app_live_at null would make every call a no-op' : 'no boundary drawn here')
    if (awaiting) throw new Error('refusing to report passes from a function that returns early')

    /**
     * A CLUB TO PLAY FOR, AND SOMEWHERE ELSE TO BE SOLD TO.
     *
     * A CLAIMED club first, because a claimed one has a manager and a saved
     * side and is the realistic case -- but only preferred, not required.
     * This harness asked for two claimed clubs and broke the moment the
     * bench test account was torn down, which took one of the two claims
     * with it: a test that depends on another test's leftovers is a test
     * that fails for a reason that has nothing to do with what it checks.
     * The second club is only somewhere for a transfer to land.
     */
    const club = await c.query(
      'select id, name from clubs'
      + ' order by (claimed_by is null), id limit 2')
    if (club.rows.length < 2) throw new Error('need two clubs on the bench')
    const HOME = (club.rows[0] as { id: string }).id
    const ELSEWHERE = (club.rows[1] as { id: string }).id

    const fx = await c.query(
      'select ' + M_COLS + ' from matches'
      + ' where (home_club_id = $1 or away_club_id = $1)'
      + "   and coalesce(is_friendly, false) = false and league_id is not null"
      + ' order by match_date limit 16', [HOME])
    if (fx.rows.length < 16) throw new Error('need sixteen league fixtures for ' + HOME)
    const SEASON = (fx.rows[0] as { season_id: string }).season_id

    const seas = await c.query('select id, discipline_cleared_at from seasons where id = $1', [SEASON])
    const cleared = (seas.rows[0] as { discipline_cleared_at: unknown }).discipline_cleared_at
    ok('the season has not been cleared by a rollover', cleared === null,
      cleared === null ? 'discipline_cleared_at is null' : 'cleared at ' + String(cleared))
    if (cleared !== null) throw new Error('every call would return SEASON_CLEARED')

    const sq = await c.query(
      'select ' + P_COLS + ', name from players where club_id = $1 order by id limit 6', [HOME])
    if (sq.rows.length < 4) throw new Error('squad too small')
    const men = sq.rows as (Row & { id: string; name: string })[]
    const [A, B, C, D] = men

    /**
     * ----------------------------------------------------------- THE RECORD
     *
     * EVERY PLAYER OF EVERY CLUB IN THESE FIXTURES, not only the four this
     * harness names. The serving pass takes every man of BOTH clubs who is
     * carrying a ban and is not on the team sheet -- so a reserve at the
     * opposing club with a suspension already on the bench database would be
     * served by a fixture of mine and would not be in a recording of four
     * rows. A restore that does not cover what the function touches is not a
     * restore.
     */
    const clubs = new Set<string>([HOME, ELSEWHERE])
    for (const m of fx.rows as { home_club_id: string; away_club_id: string }[]) {
      clubs.add(m.home_club_id)
      clubs.add(m.away_club_id)
    }
    const everyone = await c.query(
      'select ' + P_COLS + ' from players where club_id = any($1::uuid[]) order by id',
      [[...clubs]])

    mkdirSync(DIR, { recursive: true })
    const def = await c.query(
      "select pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace"
      + " where n.nspname = 'public' and p.proname = 'apply_match_discipline'")
    const saved: Saved = {
      functionDef: (def.rows[0] as { d?: string } | undefined)?.d ?? null,
      players: everyone.rows as Row[],
      matches: fx.rows as Row[],
    }
    writeFileSync(SAVE, JSON.stringify(saved, null, 2))
    recorded = true
    say('   ' + clubs.size + ' clubs appear in those fixtures')
    say('   recorded ' + saved.players.length + ' players, ' + saved.matches.length
      + ' fixtures and the live function to ' + SAVE)

    const MATCH = (fx.rows as { id: string }[]).map((m) => m.id)
    /**
     * WHICH SIDE OF THE TEAM SHEET THIS CLUB IS ON, per fixture.
     *
     * took_part() is asked for one side only, chosen by whether the player's
     * club is the fixture's HOME club. Writing every sheet under 'home'
     * therefore leaves the squad absent from its own sheet in every away
     * fixture -- so the serving pass counts those matches as missed, and a
     * man on the pitch serves a ban he should not have served. That is a
     * fault in the harness, not in the function, and it cost eight false
     * failures before it was found.
     */
    const SIDE = (fx.rows as { home_club_id: string }[]).map(
      (m) => (m.home_club_id === HOME ? 'home' : 'away'))
    const base = Date.now() - 40 * 86400000

    /* -------------------------------------------------------------------
       THE SCENARIO, as one function, so it can be run under either
       definition of apply_match_discipline and the results compared.
       It writes every field it depends on, so a second run starts from
       the same place as the first whatever the first one left behind.
    ------------------------------------------------------------------- */

    const wipe = async (ids: string[]) => {
      await c.query(
        "update players set yellows_season = 0, ban_matches = 0, ban_since = null,"
        + " ban_reason = null, bans = '[]'::jsonb, club_id = $2 where id = any($1::uuid[])",
        [ids, HOME])
    }

    /** a team sheet with these men on it, on whichever side this club is */
    const sheetFor = (i: number, ids: string[]) => (SIDE[i] === 'home'
      ? { home: { xi: ids, bench: [] }, away: { xi: [], bench: [] } }
      : { home: { xi: [], bench: [] }, away: { xi: ids, bench: [] } })

    /** put one fixture in a known state and run the pass over it */
    const play = async (i: number, opts: {
      cards?: { pid: string; type: 'yellow_card' | 'red_card'; redKind?: string; minute?: number }[]
      sheet?: string[]
    }) => {
      const when = new Date(base + i * 3600000).toISOString()
      const commentary = (opts.cards ?? []).map((k, j) => ({
        minute: k.minute ?? 20 + j, type: k.type, team: SIDE[i],
        playerId: k.pid, ...(k.redKind ? { redKind: k.redKind } : {}),
      }))
      const lineup = sheetFor(i, opts.sheet ?? [])
      await c.query(
        "update matches set status = 'completed', match_date = $2, started_at = $2,"
        + ' full_time_at = $2, commentary = $3::jsonb, lineup_before = $4::jsonb,'
        + ' discipline_applied = false, forfeit = null where id = $1',
        [MATCH[i], when, JSON.stringify(commentary), JSON.stringify(lineup)])
      const r = await c.query('select apply_match_discipline($1::uuid) as out', [MATCH[i]])
      return (r.rows[0] as { out: Record<string, unknown> }).out
    }

    const read = async (id: string): Promise<Row & Disciplined> => {
      const r = await c.query('select ' + P_COLS + ' from players where id = $1', [id])
      return r.rows[0] as Row & Disciplined
    }

    /** every step's player rows, for the differential */
    type Trace = { step: string; rows: Record<string, string> }[]

    async function scenario(watch: string[]): Promise<Trace> {
      const trace: Trace = []
      const snap = async (step: string) => {
        const rows: Record<string, string> = {}
        for (const id of watch) rows[id] = comparable(await read(id))
        trace.push({ step, rows })
      }

      await wipe(watch)

      // A: four already, then his fifth -- a five-yellow sanction alone
      await c.query('update players set yellows_season = 4 where id = $1', [A.id])
      await play(0, { cards: [{ pid: A.id, type: 'yellow_card' }], sheet: [A.id] })
      await snap('A: fifth booking')

      // B: four already, then a booking AND a straight red in one match --
      // the combined sanction, which `why` alone cannot describe
      await c.query('update players set yellows_season = 4 where id = $1', [B.id])
      await play(1, {
        cards: [
          { pid: B.id, type: 'yellow_card', minute: 20 },
          { pid: B.id, type: 'red_card', redKind: 'straight', minute: 55 },
        ],
        sheet: [B.id],
      })
      await snap('B: booking and a straight red together')

      // B: two more bookings, in a match he played, so nothing is served
      await play(2, {
        cards: [
          { pid: B.id, type: 'yellow_card', minute: 30 },
          { pid: B.id, type: 'yellow_card', minute: 70 },
        ],
        sheet: [B.id],
      })
      await snap('B: two newer bookings')

      // B serves it, one match at a time, off the sheet each time
      for (let k = 0; k < 4; k++) {
        await play(3 + k, { sheet: [] })
        await snap('B: served ' + (k + 1) + ' of 4')
      }

      // C: a straight red FIRST (older), then his fifth booking (newer), so
      // the unrelated sanction is the one served first
      await c.query('update players set yellows_season = 0 where id = $1', [C.id])
      await play(7, {
        cards: [{ pid: C.id, type: 'red_card', redKind: 'straight' }],
        sheet: [C.id],
      })
      await snap('C: straight red')
      await c.query('update players set yellows_season = 4 where id = $1', [C.id])
      await play(8, { cards: [{ pid: C.id, type: 'yellow_card' }], sheet: [C.id] })
      await snap('C: and then his fifth booking')
      for (let k = 0; k < 3; k++) {
        await play(9 + k, { sheet: [] })
        await snap('C: served ' + (k + 1) + ' of the red')
      }

      // D: carded, then sold out of BOTH clubs before the pass runs. 099's
      // fix; it must still attribute, and now also record the group.
      await c.query('update players set yellows_season = 4 where id = $1', [D.id])
      const when = new Date(base + 12 * 3600000).toISOString()
      await c.query(
        "update matches set status = 'completed', match_date = $2, started_at = $2,"
        + ' full_time_at = $2, commentary = $3::jsonb, lineup_before = $4::jsonb,'
        + ' discipline_applied = false, forfeit = null where id = $1',
        [MATCH[12], when,
          JSON.stringify([{ minute: 33, type: 'yellow_card', team: 'home', playerId: D.id }]),
          JSON.stringify({ home: { xi: [D.id], bench: [] }, away: { xi: [], bench: [] } })])
      await c.query('update players set club_id = $2 where id = $1', [D.id, ELSEWHERE])
      await c.query('select apply_match_discipline($1::uuid) as out', [MATCH[12]])
      await snap('D: carded, sold, then disciplined')

      return trace
    }

    const WATCH = [A.id, B.id, C.id, D.id]
    const install = async (file: string) => {
      await c.query(readFileSync(file, 'utf8'))
    }

    // ------------------------------------------- 1. the display, under 109
    await install(M109)
    rule('1. UNDER 109: WHAT THE SCREEN WOULD SHOW AT EACH STEP')

    await wipe(WATCH)
    await c.query('update players set yellows_season = 4 where id = $1', [A.id])
    await play(0, { cards: [{ pid: A.id, type: 'yellow_card' }], sheet: [A.id] })
    const a = await read(A.id)
    let cards = readCards(a)
    say('   A  ' + JSON.stringify(a.bans) + '  yellows_season=' + a.yellows_season)
    say('      row: ' + cardChip(cards))
    ok('a five-yellow sanction records its one group',
      cards.pendingGroups === 1 && cards.unrecorded === 0,
      'fives=' + JSON.stringify((a.bans as Row[])[0]?.fives))
    ok('five bookings are shown as pending, and yellows_season is not 5',
      cards.pendingYellows === 5 && cards.newBookings === 0,
      'pending ' + cards.pendingYellows + ', new ' + cards.newBookings)

    await c.query('update players set yellows_season = 4 where id = $1', [B.id])
    await play(1, {
      cards: [
        { pid: B.id, type: 'yellow_card', minute: 20 },
        { pid: B.id, type: 'red_card', redKind: 'straight', minute: 55 },
      ],
      sheet: [B.id],
    })
    let b = await read(B.id)
    cards = readCards(b)
    say('   B  ' + JSON.stringify(b.bans) + '  yellows_season=' + b.yellows_season)
    say('      row: ' + cardChip(cards))
    ok('A COMBINED SANCTION still shows its five bookings',
      cards.pendingYellows === 5 && cards.unrecorded === 0,
      "why='" + String((b.bans as Row[])[0]?.why) + "', fives="
        + JSON.stringify((b.bans as Row[])[0]?.fives) + ', matches='
        + JSON.stringify((b.bans as Row[])[0]?.matches))
    ok('the ban is still four matches, the two lengths added', b.ban_matches === 4,
      'ban_matches=' + String(b.ban_matches))

    await play(2, {
      cards: [
        { pid: B.id, type: 'yellow_card', minute: 30 },
        { pid: B.id, type: 'yellow_card', minute: 70 },
      ],
      sheet: [B.id],
    })
    b = await read(B.id)
    cards = readCards(b)
    say('      row: ' + cardChip(cards))
    for (const l of cardLines(cards)) say('      panel: ' + l.text)
    ok('THE TWO STATES ARE SEPARATE: five pending, two new, never seven',
      cards.pendingYellows === 5 && cards.newBookings === 2,
      cardChip(cards) ?? '')
    ok('and the row never prints a 7', !(cardChip(cards) ?? '').includes('7'))

    for (let k = 0; k < 3; k++) {
      await play(3 + k, { sheet: [] })
      b = await read(B.id)
      cards = readCards(b)
      ok('served ' + (k + 1) + ' of 4: the group survives the decrement',
        cards.pendingYellows === 5 && cards.newBookings === 2 && b.ban_matches === 3 - k,
        'ban_matches=' + String(b.ban_matches) + ', fives='
          + JSON.stringify((b.bans as Row[])[0]?.fives))
    }
    await play(6, { sheet: [] })
    b = await read(B.id)
    cards = readCards(b)
    say('   B  ' + JSON.stringify(b.bans) + '  yellows_season=' + b.yellows_season)
    say('      row: ' + cardChip(cards))
    ok('SERVED IN FULL: the five leave the display',
      cards.pendingGroups === 0 && cards.pendingYellows === 0,
      'bans=' + JSON.stringify(b.bans))
    ok('and the two newer bookings SURVIVE that clearance', cards.newBookings === 2,
      cardChip(cards) ?? '')
    ok('nothing is left to serve', b.ban_matches === 0)

    // ------------------------------- 2. an unrelated ban clears nothing
    rule('2. SERVING AN UNRELATED BAN DOES NOT CLEAR THE PENDING GROUP')

    await c.query('update players set yellows_season = 0 where id = $1', [C.id])
    await play(7, { cards: [{ pid: C.id, type: 'red_card', redKind: 'straight' }], sheet: [C.id] })
    let cc = await read(C.id)
    ok('a straight red alone records ZERO groups, and says so',
      readCards(cc).pendingGroups === 0 && readCards(cc).unrecorded === 0,
      'fives=' + JSON.stringify((cc.bans as Row[])[0]?.fives))

    await c.query('update players set yellows_season = 4 where id = $1', [C.id])
    await play(8, { cards: [{ pid: C.id, type: 'yellow_card' }], sheet: [C.id] })
    cc = await read(C.id)
    cards = readCards(cc)
    say('   C  ' + JSON.stringify(cc.bans))
    ok('he now carries two sanctions, one of them a five-yellow group',
      cc.ban_matches === 4 && cards.pendingYellows === 5 && cards.sanctions.length === 2,
      'ban_matches=' + String(cc.ban_matches))

    for (let k = 0; k < 3; k++) {
      await play(9 + k, { sheet: [] })
      cc = await read(C.id)
      cards = readCards(cc)
      ok('the red is served, match ' + (k + 1) + ' of 3, and the group is untouched',
        cards.pendingYellows === 5,
        'bans=' + JSON.stringify(cc.bans))
    }
    ok('the OLDEST sanction went first, and it was the red', cc.ban_reason === 'five-yellows',
      'ban_reason=' + String(cc.ban_reason) + ', ban_matches=' + String(cc.ban_matches))
    ok('and one match of the five-yellow ban is still to serve', cc.ban_matches === 1)

    // ------------------------------------------ 3. a transfer, both ways
    rule('3. A TRANSFER PRESERVES THE INFORMATION')

    const beforeMove = JSON.stringify(cc.bans)
    await c.query('update players set club_id = $2 where id = $1', [C.id, ELSEWHERE])
    const moved = await read(C.id)
    ok('the sanction travels with the man, count included',
      JSON.stringify(moved.bans) === beforeMove,
      'bans=' + JSON.stringify(moved.bans))
    ok('and the display is the same after the move as before it',
      readCards(moved).pendingYellows === 5)
    await c.query('update players set club_id = $2 where id = $1', [C.id, HOME])

    await c.query('update players set yellows_season = 4 where id = $1', [D.id])
    const whenD = new Date(base + 12 * 3600000).toISOString()
    await c.query(
      "update matches set status = 'completed', match_date = $2, started_at = $2,"
      + ' full_time_at = $2, commentary = $3::jsonb, lineup_before = $4::jsonb,'
      + ' discipline_applied = false, forfeit = null where id = $1',
      [MATCH[12], whenD,
        JSON.stringify([{ minute: 33, type: 'yellow_card', team: SIDE[12], playerId: D.id }]),
        JSON.stringify(sheetFor(12, [D.id]))])
    await c.query('update players set club_id = $2 where id = $1', [D.id, ELSEWHERE])
    await c.query('select apply_match_discipline($1::uuid) as out', [MATCH[12]])
    const d = await read(D.id)
    cards = readCards(d)
    say('   D  ' + JSON.stringify(d.bans) + '  (sold out of both clubs before the pass ran)')
    ok("099's attribution still holds: the card was not dropped",
      cards.pendingYellows === 5 && d.ban_matches === 1,
      'bans=' + JSON.stringify(d.bans))
    ok('and the group it earned is recorded on a sanction imposed after a transfer',
      (d.bans as Row[])[0]?.fives === 1)
    await c.query('update players set club_id = $2 where id = $1', [D.id, HOME])

    // ------------------------------------------------- 4. a retry is idle
    rule('4. A RETRY CHANGES NOTHING')

    const beforeRetry = comparable(await read(D.id))
    const again = await c.query('select apply_match_discipline($1::uuid) as out', [MATCH[12]])
    const out = (again.rows[0] as { out: Record<string, unknown> }).out
    ok('the second call reports it was already done', out.already === true, JSON.stringify(out))
    ok('and the row is byte-identical', comparable(await read(D.id)) === beforeRetry)

    // --------------------------------------- 5. legacy entries, honestly
    rule('5. LEGACY ENTRIES RENDER HONESTLY')

    const legacy: { what: string; bans: unknown; scalar?: [number, string | null]; groups: number; unrecorded: number }[] = [
      { what: "pre-109, why='five-yellows'", bans: [{ since: null, matches: 1, why: 'five-yellows' }], groups: 1, unrecorded: 0 },
      { what: "pre-109, why='straight-red'", bans: [{ since: null, matches: 4, why: 'straight-red' }], groups: 0, unrecorded: 1 },
      { what: "pre-109, why='second-yellow'", bans: [{ since: null, matches: 1, why: 'second-yellow' }], groups: 0, unrecorded: 1 },
      { what: 'pre-109, no reason at all', bans: [{ since: null, matches: 2, why: null }], groups: 0, unrecorded: 1 },
      { what: "109, why='straight-red', fives=0", bans: [{ since: null, matches: 3, why: 'straight-red', fives: 0 }], groups: 0, unrecorded: 0 },
      { what: "109, why='straight-red', fives=1", bans: [{ since: null, matches: 4, why: 'straight-red', fives: 1 }], groups: 1, unrecorded: 0 },
      { what: 'a scalar ban with no list behind it', bans: [], scalar: [2, 'straight-red'], groups: 0, unrecorded: 1 },
    ]
    for (const l of legacy) {
      await c.query(
        'update players set bans = $2::jsonb, ban_matches = $3, ban_reason = $4,'
        + ' yellows_season = 2 where id = $1',
        [A.id, JSON.stringify(l.bans), l.scalar ? l.scalar[0] : (l.bans as Row[]).reduce((t, e) => t + Number(e.matches ?? 0), 0),
          l.scalar ? l.scalar[1] : ((l.bans as Row[])[0]?.why ?? null)])
      const row = await read(A.id)
      const r = readCards(row)
      const words = cardLines(r).map((x) => x.text).join(' | ')
      say('   ' + l.what.padEnd(36) + ' -> groups ' + r.pendingGroups
        + ', unrecorded ' + r.unrecorded)
      say('      ' + words)
      ok('  ' + l.what, r.pendingGroups === l.groups && r.unrecorded === l.unrecorded,
        'got groups ' + r.pendingGroups + ', unrecorded ' + r.unrecorded)
      if (l.unrecorded > 0) {
        ok('  ...and the panel SAYS the record cannot tell', words.includes('cannot say'))
        ok('  ...while the row stays silent about it',
          !(cardChip(r) ?? '').includes('cannot'))
      }
    }

    // ------------------------- 6. the differential: 099 against 109
    rule('6. 099 AGAINST 109: EVERY FIELD BUT `fives`, AT EVERY STEP')

    await install(M099)
    const underOld = await scenario(WATCH)
    await install(M109)
    const underNew = await scenario(WATCH)

    ok('the same number of steps', underOld.length === underNew.length,
      underOld.length + ' vs ' + underNew.length)
    let same = 0
    const drift: string[] = []
    for (let i = 0; i < Math.min(underOld.length, underNew.length); i++) {
      for (const id of WATCH) {
        if (underOld[i].rows[id] === underNew[i].rows[id]) same++
        else drift.push(underOld[i].step + ' / ' + id.slice(0, 8)
          + '\n        099: ' + underOld[i].rows[id]
          + '\n        109: ' + underNew[i].rows[id])
      }
    }
    say('   ' + same + ' player rows compared across ' + underOld.length + ' steps')
    ok('ban lengths, serving order, counters and derived fields are IDENTICAL',
      drift.length === 0, drift.length ? drift.length + ' differences' : 'nothing moved')
    for (const d of drift) say('      DRIFT  ' + d)

    /**
     * AND THE DIFFERENTIAL IS NOT VACUOUS. Two rows have to disagree once
     * `fives` is put back, or "identical with fives stripped" would also be
     * true of a migration that did nothing at all. D ends the scenario
     * carrying a live sanction, so he is the one to ask.
     */
    const oldD = underOld[underOld.length - 1].rows[D.id]
    const newD = underNew[underNew.length - 1].rows[D.id]
    const liveD = await read(D.id)
    ok('that last step really did leave a sanction to compare',
      Array.isArray(liveD.bans) && (liveD.bans as Row[]).length > 0,
      'D bans=' + JSON.stringify(liveD.bans))
    ok('109 wrote the count 099 does not write',
      JSON.stringify(liveD.bans).includes('"fives"'),
      'D bans=' + JSON.stringify(liveD.bans))
    ok('and stripping it is what made the two runs equal', oldD === newD)

    // ------------------------------------------------------------ the end
    rule('RESULT')
    say('   ' + pass + ' passed, ' + failed.length + ' failed')
    for (const f of failed) say('   FAILED  ' + f)

    await putBack(c, saved)
    say()
    say('   every row and the live function put back from ' + SAVE)
    const check = await read(B.id)
    say('   B after restore: ' + JSON.stringify(check.bans)
      + ' yellows_season=' + check.yellows_season)
    process.exitCode = failed.length ? 1 : 0
  } catch (e) {
    say()
    say('THREW: ' + (e instanceof Error ? e.message : String(e)))
    /**
     * ONLY THIS RUN'S RECORDING. A throw BEFORE anything was written leaves
     * the previous run's file on disk, and replaying that would be writing
     * rows nothing had touched -- harmless while the two runs chose the same
     * clubs, and a silent overwrite the moment they did not. If nothing was
     * recorded, nothing was written either, so there is nothing to undo.
     */
    if (recorded && existsSync(SAVE)) {
      try {
        await putBack(c, JSON.parse(readFileSync(SAVE, 'utf8')) as Saved)
        say('rows and the function put back from the recording.')
      } catch (e2) {
        say('COULD NOT PUT BACK: ' + (e2 instanceof Error ? e2.message : String(e2)))
        say('run: npx --yes tsx sim/five-yellow-group.ts restore')
      }
    }
    process.exitCode = 1
  } finally {
    await c.end()
  }
}

void main()
