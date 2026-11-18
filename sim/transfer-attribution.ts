/**
 * Tactix FM — a card belongs to the man who played the match (099)
 *
 *   npx --yes tsx sim/transfer-attribution.ts
 *   npx --yes tsx sim/transfer-attribution.ts restore     (after a crash)
 *
 * THE DEFECT THIS EXISTS FOR. apply_match_discipline resolved the two squads
 * by the carded player's CURRENT club_id. The pass runs on a tick AFTER the
 * final whistle, so a transfer completing in that gap moved him out of both
 * clubs, the check failed, and `continue` discarded every card he had been
 * shown in that match. No error, no alert, no record: a dismissal simply
 * never happened. Found while verifying rounds 23 and 24 on production, where
 * a real swap landed 142 minutes after a booking -- inside a minute it would
 * have erased the card instead.
 *
 * WHY THIS IS NOT CIRCULAR. The same fixture, the same commentary and the
 * same players are processed TWICE: once with 098's definition installed and
 * once with 099's, swapped on the connection between the two runs. The old
 * definition is required to LOSE the cards and the new one to keep them. A
 * fix that changed nothing would fail here, and so would one that changed the
 * ordinary no-transfer case, which is checked the same way.
 *
 * THE BENCH ONLY (zmbyehqbmvbooxrhxhkw). The address is checked before the
 * client is built and the cluster that answers is checked before the first
 * write. Every row touched -- the match, the players, their clubs, their
 * discipline, the activation row -- is recorded to .transfer-attribution/
 * BEFORE anything is written, restored in a `finally`, on Ctrl-C, or
 * afterwards with `restore`, and read back field by field.
 */
import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const SAVE = '.transfer-attribution/before.json'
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
const j = (v: unknown) => JSON.stringify(v)

/* ------------------------------------------------------------------ *
 *  THE TWO DEFINITIONS, READ FROM THE MIGRATIONS THEMSELVES
 * ------------------------------------------------------------------ */
const FN = 'apply_match_discipline'

function definitionIn(file: string): string | null {
  const t = readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r\n/g, '\n')
  const head = `create or replace function public.${FN}`
  const a = t.indexOf(head)
  if (a < 0) return null
  const b = t.indexOf('\n$fn$;\n', a)
  if (b < 0) return null
  return t.slice(a, b + '\n$fn$;\n'.length)
}

/**
 * THE NEWEST MIGRATION THAT DEFINES IT, not a file named by hand.
 *
 * An earlier harness restored this function from 094 by name. When 098 added
 * the activation guard, every run of that harness silently downgraded the
 * bench to a definition three migrations old, and the next harness to run
 * failed for reasons that had nothing to do with it. So the file is found,
 * never named.
 */
function newestDefining(): { file: string; sql: string } {
  const files = readdirSync('supabase/migrations')
    .filter((f) => f.endsWith('.sql')).sort()
  for (let i = files.length - 1; i >= 0; i--) {
    const sql = definitionIn(files[i])
    if (sql) return { file: files[i], sql }
  }
  throw new Error(`no migration defines ${FN}`)
}

function fileDefining(prefix: string): { file: string; sql: string } {
  const file = readdirSync('supabase/migrations')
    .filter((f) => f.startsWith(prefix) && f.endsWith('.sql')).sort().pop()
  if (!file) throw new Error(`no migration starts with ${prefix}`)
  const sql = definitionIn(file)
  if (!sql) throw new Error(`${file} does not define ${FN}`)
  return { file, sql }
}

/* ------------------------------------------------------------------ *
 *  RECORDING AND PUTTING BACK
 * ------------------------------------------------------------------ */
interface Saved {
  match: Row
  players: Row[]
  activation: Row[]
  unrelated: Row[]
  installed: string
}

const DISC = ['yellows_season', 'ban_matches', 'ban_since', 'ban_reason', 'bans']
const MATCH_FIELDS = ['status', 'discipline_applied', 'commentary', 'match_stats',
  'home_score', 'away_score', 'lineup_before', 'match_date', 'is_friendly', 'league_id']

/**
 * EVERY JSONB VALUE GOES BACK AS TEXT WITH AN EXPLICIT CAST, and that is not
 * tidiness. node-postgres serialises a JavaScript ARRAY as a Postgres array
 * literal, so an empty `bans` of `[]` was written into the jsonb column as
 * `{}` -- an object, not an empty list, which `jsonb_array_length` will not
 * even read. The restore corrupted all 61 recorded rows on its first run and
 * the field-for-field read-back is the only reason anybody knows. A plain
 * object survives because pg falls through to JSON.stringify for those; an
 * array does not. So: stringify, and say ::jsonb.
 *
 * `old_engine_matches` below is a real uuid[] and must NOT be treated this
 * way -- there the array literal is exactly right.
 */
const jsonb = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v))

async function putBack(db: Client, s: Saved) {
  await db.query(
    `update matches set status = $2, discipline_applied = $3,
       commentary = $4::jsonb, match_stats = $5::jsonb, home_score = $6,
       away_score = $7, lineup_before = $8::jsonb, match_date = $9,
       is_friendly = $10, league_id = $11
     where id = $1`,
    [s.match.id, s.match.status, s.match.discipline_applied,
      jsonb(s.match.commentary), jsonb(s.match.match_stats),
      s.match.home_score, s.match.away_score, jsonb(s.match.lineup_before),
      s.match.match_date, s.match.is_friendly, s.match.league_id])

  for (const p of s.players) {
    await db.query(
      `update players set club_id = $2, yellows_season = $3, ban_matches = $4,
         ban_since = $5, ban_reason = $6, bans = $7::jsonb where id = $1`,
      [p.id, p.club_id, p.yellows_season, p.ban_matches, p.ban_since, p.ban_reason,
        jsonb(p.bans)])
  }

  await db.query('delete from discipline_activation where true')
  for (const a of s.activation) {
    const cols = Object.keys(a)
    await db.query(
      `insert into discipline_activation (${cols.join(',')})
       values (${cols.map((_, i) => `$${i + 1}`).join(',')})`,
      cols.map((c) => a[c]))
  }

  /* the definition the bench should be left with: the newest migration's */
  await db.query(newestDefining().sql)
}

/* ------------------------------------------------------------------ *
 *  THE RUN
 * ------------------------------------------------------------------ */
async function main() {
  env()
  const PG = process.env.TEST_PG
  const ref = requireBenchConnection(PG)
  const db = new Client({ connectionString: PG })
  await db.connect()
  await requireBenchServer(db, ref)

  if (RESTORE_ONLY) {
    if (!existsSync(SAVE)) { say('nothing recorded to put back'); await db.end(); return }
    await putBack(db, JSON.parse(readFileSync(SAVE, 'utf8')) as Saved)
    say('put back from the recording')
    await db.end()
    return
  }

  let saved: Saved | null = null
  const restore = async () => {
    if (saved) { await putBack(db, saved); say('\nput back.') }
  }
  process.on('SIGINT', async () => { await restore(); await db.end(); process.exit(130) })

  try {
    /* ---------------- choose the football ---------------- */
    rule('the fixture, the squads and the third club')

    const mres = await db.query(
      `select m.* from matches m
        join seasons s on s.id = m.season_id
       where m.status = 'completed'
         and m.league_id is not null
         and coalesce(m.is_friendly, false) = false
         and s.discipline_cleared_at is null
       order by m.match_date desc limit 1`)
    if (!mres.rows.length) throw new Error('no completed league fixture to work with')
    const M = mres.rows[0] as Row
    const H = M.home_club_id as string
    const A = M.away_club_id as string

    /**
     * THE TEAM SHEET IS STAGED, because the bench's completed fixtures were
     * written as data and never played, so none of them carries one. On
     * production lineup_before is written by playMatch at kickoff and never
     * cleared; here it is built from the two squads, recorded as null, and
     * put back. The shape is the one playMatch writes:
     *   { home: { xi: [...], bench: [...] }, away: { ... } }
     */
    const squadOf = async (club: string) => (await db.query(
      'select id from players where club_id = $1 order by id limit 18', [club]))
      .rows.map((r) => r.id as string)
    const homeSquad = await squadOf(H)
    const awaySquad = await squadOf(A)
    if (homeSquad.length < 13 || awaySquad.length < 12) {
      throw new Error(`squads too small: home ${homeSquad.length}, away ${awaySquad.length}`)
    }
    const STAGED_LINEUP = {
      home: { xi: homeSquad.slice(0, 11), bench: homeSquad.slice(11, 18) },
      away: { xi: awaySquad.slice(0, 11), bench: awaySquad.slice(11, 18) },
    }
    const P_START = STAGED_LINEUP.home.xi[0]
    const P_RED = STAGED_LINEUP.home.xi[1]
    const P_SUB = STAGED_LINEUP.home.bench[0]

    const third = await db.query(
      'select id, name from clubs where id <> $1 and id <> $2 order by id limit 1', [H, A])
    const C = third.rows[0].id as string

    const outsider = await db.query(
      `select id, name from players where club_id = $1
        and id not in ($2,$3,$4) order by id limit 1`, [C, P_START, P_RED, P_SUB])
    const P_OUT = outsider.rows[0].id as string
    const P_OUT_NAME = outsider.rows[0].name as string

    say(`   fixture   ${String(M.id)}  ${String(M.match_date)}`)
    say(`   home ${H}   away ${A}   third club ${C}`)
    say(`   starter ${P_START}`)
    say(`   bench   ${P_SUB}`)
    say(`   red     ${P_RED}`)
    say(`   outsider (neither club, not on the sheet) ${P_OUT}`)

    /* ---------------- record, before any write ---------------- */
    const cast = [P_START, P_RED, P_SUB, P_OUT]
    const playersBefore = (await db.query(
      `select id, club_id, ${DISC.join(',')} from players
        where club_id = any($1::uuid[]) or id = any($2::uuid[])`,
      [[H, A, C], cast])).rows as Row[]
    const unrelated = (await db.query(
      `select id, club_id, ${DISC.join(',')} from players
        where club_id not in ($1,$2,$3) order by id limit 40`, [H, A, C])).rows as Row[]
    const activation = (await db.query('select * from discipline_activation')).rows as Row[]
    const installed = (await db.query(
      `select p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = $1`, [FN])).rows[0]?.prosrc as string

    saved = { match: M, players: playersBefore, activation, unrelated, installed }
    mkdirSync('.transfer-attribution', { recursive: true })
    writeFileSync(SAVE, JSON.stringify(saved, null, 1))
    say(`   recorded ${playersBefore.length} player row(s), the fixture and the`
      + ` activation row(s) to ${SAVE}`)

    /* ---------------- the staging ---------------- */
    const COMMENTARY = [
      { minute: 12, type: 'yellow_card', team: 'home', playerId: P_START,
        player: 'starter', commentary: 'Into the book.' },
      { minute: 31, type: 'yellow_card', team: 'home', playerId: P_SUB,
        player: 'substitute', commentary: 'Into the book.' },
      { minute: 55, type: 'red_card', redKind: 'straight', team: 'home',
        playerId: P_RED, player: 'red', commentary: 'Straight red.' },
      { minute: 70, type: 'yellow_card', team: 'home', playerId: P_SUB,
        player: 'substitute', commentary: 'A second yellow.' },
      { minute: 70, type: 'red_card', redKind: 'second-yellow', team: 'home',
        playerId: P_SUB, player: 'substitute', commentary: 'And off he goes.' },
      { minute: 80, type: 'yellow_card', team: 'away', playerId: P_OUT,
        player: 'outsider', commentary: 'A card for a man who was not here.' },
    ]

    /* the activation guard must not swallow the pass: no boundary, no guard */
    const clearActivation = async () => {
      await db.query('delete from discipline_activation where true')
    }

    const zero = async () => {
      await db.query(
        `update players set yellows_season = 0, ban_matches = 0, ban_since = null,
           ban_reason = null, bans = '[]'::jsonb
         where club_id = any($1::uuid[]) or id = any($2::uuid[])`, [[H, A, C], cast])
    }
    const homeAgain = async () => {
      await db.query('update players set club_id = $2 where id = any($1::uuid[])',
        [[P_START, P_RED, P_SUB], H])
      await db.query('update players set club_id = $2 where id = $1', [P_OUT, C])
    }
    const moveToThirdClub = async () => {
      await db.query('update players set club_id = $2 where id = any($1::uuid[])',
        [[P_START, P_RED, P_SUB], C])
    }
    const arm = async () => {
      await db.query(
        `update matches set commentary = $2::jsonb, discipline_applied = false,
           status = 'completed', lineup_before = $3::jsonb where id = $1`,
        [M.id, JSON.stringify(COMMENTARY), JSON.stringify(STAGED_LINEUP)])
    }
    const run = async () => (await db.query(
      `select ${FN}($1) as r`, [M.id])).rows[0].r as Record<string, unknown>
    const discOf = async (id: string) => (await db.query(
      `select ${DISC.join(',')} from players where id = $1`, [id])).rows[0] as Row

    /**
     * THE OLD SIDE IS THE BODY PRODUCTION IS RUNNING, not the migration that
     * is believed to match it. sim/live-apply-match-discipline.sql was read
     * out of the Supabase SQL editor on 18 November and parsed from its CSV
     * export; its code is byte identical to 098 between the dollar quotes,
     * which is why the two agree -- but the harness installs the CAPTURED
     * text, so the reproduction is of production and not of a belief about
     * it. If the capture is missing it falls back to 098 and says so.
     */
    const CAPTURE = 'sim/live-apply-match-discipline.sql'
    const OLD = existsSync(CAPTURE)
      ? { file: CAPTURE + ' (production, read 18 Nov)',
          sql: readFileSync(CAPTURE, 'utf8').slice(
                 readFileSync(CAPTURE, 'utf8').indexOf('CREATE OR REPLACE FUNCTION')) }
      : fileDefining('098')
    const NEW = fileDefining('099')
    say(`\n   old definition from ${OLD.file}`)
    say(`   new definition from ${NEW.file}`)

    await clearActivation()

    /* ============================================================ *
     * 1. THE DEFECT, UNDER THE DEFINITION THAT IS LIVE TODAY
     * ============================================================ */
    rule('1. 098, with the three men transferred out before the tick')
    await db.query(OLD.sql)
    await zero(); await homeAgain(); await arm()
    await moveToThirdClub()
    const r098 = await run()
    const s098 = await discOf(P_START)
    const u098 = await discOf(P_SUB)
    const d098 = await discOf(P_RED)
    say(`   the pass returned ${j(r098)}`)
    ok('098 LOSES the starter\'s yellow', Number(s098.yellows_season) === 0,
      `yellows ${s098.yellows_season}`)
    ok('098 LOSES the substitute\'s dismissal', Number(u098.ban_matches) === 0,
      `ban ${u098.ban_matches}`)
    ok('098 LOSES the straight red', Number(d098.ban_matches) === 0,
      `ban ${d098.ban_matches}`)
    say('   -> this is the defect, reproduced. Three sanctions silently gone.')

    /* ============================================================ *
     * 2. THE SAME FOOTBALL UNDER 099
     * ============================================================ */
    rule('2. 099, the same fixture, the same transfer')
    await db.query(NEW.sql)
    await zero(); await homeAgain(); await arm()
    await moveToThirdClub()
    const r099 = await run()
    const s099 = await discOf(P_START)
    const u099 = await discOf(P_SUB)
    const d099 = await discOf(P_RED)
    const o099 = await discOf(P_OUT)
    say(`   the pass returned ${j(r099)}`)
    ok('the starter keeps his yellow', Number(s099.yellows_season) === 1,
      `yellows ${s099.yellows_season}`)
    ok('the substitute is banned for the second yellow',
      Number(u099.ban_matches) === 1 && u099.ban_reason === 'second-yellow',
      `ban ${u099.ban_matches}, ${String(u099.ban_reason)}`)
    ok('and the two yellows that dismissed him are not also banked',
      Number(u099.yellows_season) === 0, `yellows ${u099.yellows_season}`)
    ok('the straight red is three matches',
      Number(d099.ban_matches) === 3 && d099.ban_reason === 'straight-red',
      `ban ${d099.ban_matches}, ${String(d099.ban_reason)}`)
    ok('each man holds exactly one sanction',
      (u099.bans as unknown[]).length === 1 && (d099.bans as unknown[]).length === 1,
      `sub ${(u099.bans as unknown[]).length}, red ${(d099.bans as unknown[]).length}`)
    ok('a card for a man who was at neither club and on no sheet is still ignored',
      Number(o099.yellows_season) === 0 && Number(o099.ban_matches) === 0,
      `yellows ${o099.yellows_season}, ban ${o099.ban_matches}`)

    /* ============================================================ *
     * 3. NO DUPLICATES ON A SECOND TICK
     * ============================================================ */
    rule('3. the pass runs again, as a retry would')
    const again = await run()
    const s3 = await discOf(P_START)
    const u3 = await discOf(P_SUB)
    const d3 = await discOf(P_RED)
    say(`   the pass returned ${j(again)}`)
    ok('the second run claims nothing', again.already === true)
    ok('the starter is unchanged', Number(s3.yellows_season) === 1)
    ok('the substitute is unchanged',
      Number(u3.ban_matches) === 1 && (u3.bans as unknown[]).length === 1)
    ok('the dismissed man is unchanged',
      Number(d3.ban_matches) === 3 && (d3.bans as unknown[]).length === 1)

    /* ============================================================ *
     * 4. A TRANSFER AFTER PROCESSING CHANGES NOTHING
     * ============================================================ */
    rule('4. the transfer lands AFTER the pass has run')
    await zero(); await homeAgain(); await arm()
    await run()                                   /* processed while still at home */
    const beforeMove = [await discOf(P_START), await discOf(P_SUB), await discOf(P_RED)]
    await moveToThirdClub()                       /* now he leaves */
    const afterMove = [await discOf(P_START), await discOf(P_SUB), await discOf(P_RED)]
    ok('the record follows the player out of the club',
      j(beforeMove) === j(afterMove))
    ok('and it is the right record',
      Number(afterMove[0].yellows_season) === 1
      && Number(afterMove[1].ban_matches) === 1
      && Number(afterMove[2].ban_matches) === 3,
      `${afterMove[0].yellows_season}, ${afterMove[1].ban_matches}, ${afterMove[2].ban_matches}`)

    /* ============================================================ *
     * 4b. A BAN IS STILL SERVED AFTER THE MAN HAS MOVED
     * ============================================================ *
     * 099 changes the IMPOSING loop only. The SERVING loop still resolves
     * squads by current club, which is correct -- a ban travels with the
     * player and is served wherever he is. Nothing above proves that,
     * because every fixture there serves nobody, so this asks it directly
     * and asks it of BOTH definitions.
     *
     * The outsider earns a two-match ban at his old club the day before
     * this fixture, then transfers into the home club. He is not on the
     * team sheet, so he missed the match -- and a match he missed serves
     * one of it (093).
     */
    rule("4b. a ban earned elsewhere is served by the new club's fixture")
    const earned = new Date(new Date(String(M.match_date)).getTime() - 86400000).toISOString()
    const armBanned = async () => {
      await zero(); await homeAgain(); await arm()
      await db.query(
        `update players set ban_matches = 2, ban_since = $2::timestamptz,
           ban_reason = 'straight-red',
           bans = jsonb_build_array(jsonb_build_object('since', $2::timestamptz,
             'matches', 2, 'why', 'straight-red'))
         where id = $1`, [P_OUT, earned])
      /* and only now does he join a club that is playing */
      await db.query('update players set club_id = $2 where id = $1', [P_OUT, H])
    }
    await db.query(OLD.sql); await armBanned(); await run()
    const served098 = await discOf(P_OUT)
    await db.query(NEW.sql); await armBanned(); await run()
    const served099 = await discOf(P_OUT)
    ok('the captured production body serves one match of it',
      Number(served098.ban_matches) === 1, `ban ${served098.ban_matches}`)
    ok('099 serves exactly the same',
      Number(served099.ban_matches) === 1, `ban ${served099.ban_matches}`)
    ok('and the reason and list survive the serving',
      served099.ban_reason === 'straight-red'
      && JSON.stringify(served099.bans).includes('"matches": 1')
        || JSON.stringify(served099.bans).includes('"matches":1'),
      `${served099.ban_reason} ${JSON.stringify(served099.bans)}`)
    await homeAgain()
    /* ============================================================ *
     * 5. THE ORDINARY CASE IS UNTOUCHED
     * ============================================================ */
    rule('5. nobody transfers: 098 and 099 must agree exactly')
    await db.query(OLD.sql)
    await zero(); await homeAgain(); await arm()
    await run()
    const plain098 = [await discOf(P_START), await discOf(P_SUB), await discOf(P_RED),
      await discOf(P_OUT)]
    await db.query(NEW.sql)
    await zero(); await homeAgain(); await arm()
    await run()
    const plain099 = [await discOf(P_START), await discOf(P_SUB), await discOf(P_RED),
      await discOf(P_OUT)]
    ok('the two definitions produce identical discipline with no transfer',
      j(plain098) === j(plain099))
    say(`      098: ${j(plain098.map((x) => [x.yellows_season, x.ban_matches, x.ban_reason]))}`)
    say(`      099: ${j(plain099.map((x) => [x.yellows_season, x.ban_matches, x.ban_reason]))}`)

    /* ============================================================ *
     * 6. A FIXTURE WITH NO TEAM SHEET FALLS BACK TO THE CLUB
     * ============================================================ */
    rule('6. a fixture with no team sheet at all')
    await zero(); await homeAgain(); await arm()
    await db.query('update matches set lineup_before = null where id = $1', [M.id])
    await run()
    const noSheet = await discOf(P_START)
    ok('with no sheet, the club test still attributes the card',
      Number(noSheet.yellows_season) === 1, `yellows ${noSheet.yellows_season}`)

    /* ============================================================ *
     * 6b. A CARD IS MATCHED BY ROW, NEVER BY NAME
     * ============================================================ *
     * The generator repeats surnames heavily -- three C. Asantes and four
     * K. Adeyemis are in the game today -- so a pass that fell back to the
     * NAME in an event would discipline whichever of them it found first.
     * Both definitions key on playerId, and this is what holds them to it:
     * the dismissal event carries the OUTSIDER'S NAME with the RED MAN'S
     * id. The sanction must land on the id, and the namesake at a third
     * club must be untouched.
     */
    rule("6b. the card event carries another man's name, and the right id")
    await zero(); await homeAgain(); await arm()
    await db.query(
      `update matches set commentary = $2::jsonb where id = $1`,
      [M.id, JSON.stringify([
        { minute: 55, type: 'red_card', redKind: 'straight', team: 'home',
          playerId: P_RED, player: P_OUT_NAME,
          commentary: 'Straight red, under a name he shares.' },
      ])])
    await run()
    {
      const red = await discOf(P_RED)
      const twin = await discOf(P_OUT)
      ok('the man whose ID it was carries the sanction',
        Number(red.ban_matches) === 3 && red.ban_reason === 'straight-red',
        `ban ${red.ban_matches} ${red.ban_reason}`)
      ok('and the namesake at another club is untouched',
        Number(twin.ban_matches) === 0 && Number(twin.yellows_season) === 0,
        `ban ${twin.ban_matches}, yellows ${twin.yellows_season}`)
      say(`   the event named ${JSON.stringify(P_OUT_NAME)} and carried the red man's id`)
    }
    /* the fixture as the pass found it, to prove the pass changed none of it */
    await zero(); await homeAgain(); await arm()
    const preRun = (await db.query(
      `select ${MATCH_FIELDS.join(',')} from matches where id = $1`, [M.id])).rows[0] as Row
    await run()

    /* ============================================================ *
     * 7. NOTHING ELSE MOVED
     * ============================================================ */
    rule('7. the match, and everybody not involved')
    const now = (await db.query(
      `select ${MATCH_FIELDS.join(',')} from matches where id = $1`, [M.id])).rows[0] as Row
    const changed = MATCH_FIELDS.filter((f) => f !== 'discipline_applied'
      && j(now[f]) !== j(preRun[f]))
    ok('the pass changed nothing on the fixture but its own claim',
      changed.length === 0, changed.length ? changed.join(', ') : 'score, status, '
        + 'commentary, statistics, sheet and date all identical')
    ok('and the claim is the one thing it did change',
      now.discipline_applied === true && preRun.discipline_applied === false)
    const unrelatedNow = (await db.query(
      `select id, club_id, ${DISC.join(',')} from players
        where id = any($1::uuid[]) order by id`,
      [unrelated.map((p) => p.id)])).rows as Row[]
    ok('no player outside the three clubs was touched',
      j(unrelatedNow) === j([...unrelated].sort((a, b) =>
        String(a.id) < String(b.id) ? -1 : 1)),
      `${unrelated.length} checked`)

    /* ============================================================ *
     * 8. WHAT IS INSTALLED WHEN THIS FINISHES
     * ============================================================ */
    rule('8. the definition this leaves on the bench')
    const newest = newestDefining()
    await db.query(newest.sql)
    const live = (await db.query(
      `select p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = $1`, [FN])).rows[0].prosrc as string
    const wanted = newest.sql.slice(newest.sql.indexOf('as $fn$') + 'as $fn$'.length,
      newest.sql.lastIndexOf('$fn$;'))
    ok(`the bench is left running ${newest.file}`, live === wanted,
      live === wanted ? newest.file : 'the installed body differs from the migration')
  } finally {
    await restore()
    /* read it back rather than trusting the writes */
    if (saved) {
      const m = (await db.query(
        `select ${MATCH_FIELDS.join(',')} from matches where id = $1`,
        [saved.match.id])).rows[0] as Row
      const back = MATCH_FIELDS.every((f) => j(m[f]) === j(saved!.match[f]))
      ok('the fixture is back as it was, field for field', back,
        back ? '' : MATCH_FIELDS.filter((f) => j(m[f]) !== j(saved!.match[f])).join(', '))
      const ps = (await db.query(
        `select id, club_id, ${DISC.join(',')} from players where id = any($1::uuid[])
          order by id`, [saved.players.map((p) => p.id)])).rows as Row[]
      const sorted = [...saved.players].sort((a, b) => String(a.id) < String(b.id) ? -1 : 1)
      ok('every recorded player is back as they were', j(ps) === j(sorted),
        `${sorted.length} player row(s)`)
    }
    await db.end()
  }

  say()
  say(fail.length === 0
    ? `ALL ${pass} CHECKS PASSED.`
    : `${pass} passed, ${fail.length} FAILED:\n  - ${fail.join('\n  - ')}`)
  process.exit(fail.length === 0 ? 0 : 1)
}

main().catch((e) => { console.error('\nFAILED:', e); process.exit(1) })
