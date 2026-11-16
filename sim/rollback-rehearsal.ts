/**
 * Tactix FM — the rollback rehearsal for PR #21, on the bench
 *
 *   npx --yes tsx sim/rollback-rehearsal.ts new     with the NEW build up
 *   npx --yes tsx sim/rollback-rehearsal.ts old     with the OLD build up
 *   npx --yes tsx sim/rollback-rehearsal.ts compare read-only, either build
 *   npx --yes tsx sim/rollback-rehearsal.ts tidy    drop the snapshot tables
 *
 * THE BENCH ONLY, migration 107 left applied, and both phases go through the
 * app's own routes with a real manager's token -- never a direct write.
 *
 * WHAT IT IS FOR. The release package says a rollback keeps every saved
 * choice and that the game ignores it. That is read from the code on `main`.
 * This plays it out: the new build writes `press` and `bringout` into
 * `players.instruction` AND into a live match's orders, the snapshot of
 * section 3b is taken, and then the CURRENT PRODUCTION CODE is put in front
 * of exactly that state and asked to do ordinary things.
 *
 * For each stored value it records what the old build actually does --
 * ignores it, preserves it, or clears it -- including when the manager saves
 * an order that has nothing to do with instructions.
 *
 * `new` leaves .rollback-rehearsal.json so `old` works on the same men.
 */
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const BASE = process.env.TACTIX_BASE ?? 'http://localhost:3100'
const CRON = process.env.CRON_SECRET ?? 'bench-only-not-a-secret'
const STATE = '.rollback-rehearsal.json'
const STAGED = '.live-instruction.json'

const MID = ['CDM', 'CM', 'CAM', 'LM', 'RM']
const DEF = ['CB', 'LB', 'RB']

type Man = { id: string; name: string; position: string; plays: string | null }
type State = {
  matchId: string; clubId: string; email: string; password: string
  savedPress: Man; savedBring: Man; livePress: Man; liveBring: Man; bystander: Man
}

let failures = 0
function note(what: string, ok: boolean | null, detail = '') {
  if (ok === false) failures++
  const mark = ok === null ? '--  ' : ok ? 'ok  ' : 'FAIL'
  console.log(`   ${mark}  ${what}${detail ? `  -- ${detail}` : ''}`)
}

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

async function main() {
  env()
  const phase = process.argv[2] ?? 'compare'
  const conn = process.env.TEST_PG as string
  const ref = requireBenchConnection(conn)
  const db = new Client({ connectionString: conn })
  await db.connect()
  try {
    await requireBenchServer(db, ref)

    /* ------------------------------------------------ who we are working on */

    let state: State
    if (phase === 'new') {
      const staged = JSON.parse(readFileSync(STAGED, 'utf8')) as
        { clubId: string; matchId: string; email: string }
      // the password is printed by the staging harness; it is also the only
      // thing not recorded, so it is read back out of the recording folder
      const password = process.env.BENCH_LIVE_PASSWORD ?? ''
      if (!password) throw new Error('set BENCH_LIVE_PASSWORD to the password the staging harness printed')
      const xi = (await db.query(
        `select id, name, position, plays from players
          where club_id = $1 and squad_role = 'Starting XI' order by position, id`,
        [staged.clubId])).rows as Man[]
      const mids = xi.filter((p) => MID.includes((p.plays ?? p.position)))
      const defs = xi.filter((p) => DEF.includes((p.plays ?? p.position)))
      if (mids.length < 2 || defs.length < 2) {
        throw new Error(`that eleven has ${mids.length} midfielders and ${defs.length} defenders`)
      }
      state = {
        matchId: staged.matchId, clubId: staged.clubId, email: staged.email, password,
        savedPress: mids[0], livePress: mids[1],
        savedBring: defs[0], liveBring: defs[1],
        bystander: xi.find((p) => !['GK'].includes(p.position)
          && ![mids[0].id, mids[1].id, defs[0].id, defs[1].id].includes(p.id))!,
      }
      writeFileSync(STATE, JSON.stringify(state, null, 1))
    } else {
      if (!existsSync(STATE)) throw new Error(`${STATE} is not here; run the "new" phase first`)
      state = JSON.parse(readFileSync(STATE, 'utf8')) as State
    }

    const anon = createClient(
      process.env.TEST_SUPABASE_URL as string,
      process.env.TEST_SUPABASE_ANON_KEY as string,
      { auth: { persistSession: false } },
    )
    const signed = await anon.auth.signInWithPassword({
      email: state.email, password: state.password,
    })
    const token = signed.data.session?.access_token
    if (!token) throw new Error(`could not sign in as ${state.email}: ${signed.error?.message}`)

    const post = async (path: string, body: unknown) => {
      const r = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      })
      let json: { ok?: boolean; error?: string } = {}
      try { json = (await r.json()) as typeof json } catch { /* html */ }
      return { status: r.status, ok: json.ok === true, error: json.error ?? '' }
    }
    const get = async (path: string) => {
      const r = await fetch(`${BASE}${path}`, { headers: { authorization: `Bearer ${token}` } })
      const text = await r.text()
      return { status: r.status, text }
    }

    const savedOf = async (id: string) =>
      ((await db.query('select instruction from players where id = $1', [id]))
        .rows[0] as { instruction: string | null } | undefined)?.instruction ?? null
    const slotOf = async (id: string) => {
      const r = (await db.query('select position, plays from players where id = $1', [id]))
        .rows[0] as { position: string; plays: string | null }
      return r.plays ?? r.position
    }
    const bagOf = async (id: string) => {
      const r = (await db.query('select home_orders from matches where id = $1', [state.matchId]))
        .rows[0] as { home_orders: Record<string, { plays?: string | null; push?: number; instruction?: string | null }> }
      return (r.home_orders ?? {})[id]
    }

    /* =================================================== PHASE: NEW BUILD */

    if (phase === 'new') {
      console.log('THE NEW BUILD WRITES WHAT A MANAGER WOULD HAVE SAVED\n')

      let r = await post('/api/squad', {
        action: 'player', playerId: state.savedPress.id, instruction: 'press',
      })
      note(`saved press on ${state.savedPress.name} (${await slotOf(state.savedPress.id)})`,
        r.ok && (await savedOf(state.savedPress.id)) === 'press', r.error || `${r.status}`)

      r = await post('/api/squad', {
        action: 'player', playerId: state.savedBring.id, instruction: 'bringout',
      })
      note(`saved bringout on ${state.savedBring.name} (${await slotOf(state.savedBring.id)})`,
        r.ok && (await savedOf(state.savedBring.id)) === 'bringout', r.error || `${r.status}`)

      r = await post('/api/match', {
        id: state.matchId, action: 'orders', playerId: state.livePress.id, instruction: 'press',
      })
      note(`LIVE press on ${state.livePress.name} (${await slotOf(state.livePress.id)})`,
        r.ok && (await bagOf(state.livePress.id))?.instruction === 'press', r.error || `${r.status}`)

      r = await post('/api/match', {
        id: state.matchId, action: 'orders', playerId: state.liveBring.id, instruction: 'bringout',
      })
      note(`LIVE bringout on ${state.liveBring.name} (${await slotOf(state.liveBring.id)})`,
        r.ok && (await bagOf(state.liveBring.id))?.instruction === 'bringout', r.error || `${r.status}`)

      console.log('\nTHE SNAPSHOT OF RELEASE.md SECTION 3b, run as written')
      await db.query(`create table if not exists players_instruction_snapshot_107 as
        select id, club_id, instruction, plays, squad_role, now() as taken_at
          from players where instruction in ('press', 'bringout')`)
      await db.query(`create table if not exists match_orders_snapshot_107 as
        select id, status, home_orders, away_orders, now() as taken_at
          from matches
         where home_orders::text like '%instruction%' or away_orders::text like '%instruction%'`)
      const counts = (await db.query(
        `select (select count(*) from players_instruction_snapshot_107) as players,
                (select count(*) from match_orders_snapshot_107) as matches`)).rows[0] as
        { players: string; matches: string }
      note(`snapshot: ${counts.players} player row(s), ${counts.matches} match row(s)`,
        Number(counts.players) === 2 && Number(counts.matches) === 1)
      console.log(`\nwritten to ${STATE}. Now put the OLD build on ${BASE} and run the "old" phase.`)
    }

    /* =================================================== PHASE: OLD BUILD */

    if (phase === 'old') {
      console.log('THE OLD BUILD, IN FRONT OF THAT STATE\n')
      console.log('1. IT STILL WORKS')

      let g = await get('/api/squad')
      note('GET /api/squad answers', g.status === 200, `${g.status}`)
      const squadSees = g.text.includes('"instruction"')
      note(`the squad payload ${squadSees ? 'carries' : 'omits'} the instruction field`, null,
        squadSees ? 'it is selected and sent, and the old UI draws no row for it' : 'not sent')

      g = await get(`/api/match?id=${state.matchId}`)
      note('GET /api/match answers', g.status === 200, `${g.status}`)

      const minuteBefore = Number(((await db.query(
        'select engine_state from matches where id = $1', [state.matchId]))
        .rows[0] as { engine_state: { fromMinute: number } }).engine_state.fromMinute)
      const tick = await fetch(`${BASE}/api/simulate-due`, {
        method: 'POST', headers: { authorization: `Bearer ${CRON}` },
      })
      const tickBody = await tick.text()
      const after = (await db.query(
        'select status, engine_state from matches where id = $1', [state.matchId]))
        .rows[0] as { status: string; engine_state: { fromMinute: number } | null }
      const minuteAfter = Number(after.engine_state?.fromMinute ?? 999)
      note(`the live match advances: minute ${minuteBefore} -> ${minuteAfter} (${after.status})`,
        tick.status === 200 && minuteAfter > minuteBefore,
        tick.status === 200 ? '' : tickBody.slice(0, 120))

      console.log('\n2. ORDINARY ORDERS, WITH THE NEW VALUES SITTING THERE')

      let r = await post('/api/match', {
        id: state.matchId, action: 'orders', playerId: state.livePress.id, push: 1,
      })
      const afterPush = await bagOf(state.livePress.id)
      note(`push on the man holding a LIVE press: ${r.ok ? 'saved' : 'REFUSED'}`, r.ok, r.error)
      note(`   his live press afterwards: ${JSON.stringify(afterPush?.instruction ?? null)}`,
        afterPush?.instruction === 'press')

      r = await post('/api/match', {
        id: state.matchId, action: 'orders', playerId: state.bystander.id, push: -1,
      })
      note(`push on an UNRELATED man: ${r.ok ? 'saved' : 'REFUSED'}`, r.ok, r.error)
      note(`   the live press on the other man: ${JSON.stringify((await bagOf(state.livePress.id))?.instruction ?? null)}`,
        (await bagOf(state.livePress.id))?.instruction === 'press')
      note(`   the live bringout: ${JSON.stringify((await bagOf(state.liveBring.id))?.instruction ?? null)}`,
        (await bagOf(state.liveBring.id))?.instruction === 'bringout')

      r = await post('/api/squad', { action: 'player', playerId: state.savedPress.id, push: 1 })
      note(`push on the SQUAD page for the man holding a saved press: ${r.ok ? 'saved' : 'REFUSED'}`,
        r.ok, r.error)
      note(`   his saved press afterwards: ${JSON.stringify(await savedOf(state.savedPress.id))}`,
        (await savedOf(state.savedPress.id)) === 'press')

      r = await post('/api/squad', { action: 'player', playerId: state.bystander.id, push: 1 })
      note(`push on the squad page for an UNRELATED man: ${r.ok ? 'saved' : 'REFUSED'}`, r.ok, r.error)
      note(`   the saved press: ${JSON.stringify(await savedOf(state.savedPress.id))}`,
        (await savedOf(state.savedPress.id)) === 'press')
      note(`   the saved bringout: ${JSON.stringify(await savedOf(state.savedBring.id))}`,
        (await savedOf(state.savedBring.id)) === 'bringout')

      console.log('\n3. IT WILL NOT WRITE A NEW VALUE ITSELF')
      r = await post('/api/squad', {
        action: 'player', playerId: state.bystander.id, instruction: 'press',
      })
      note(`squad route refuses "press": ${r.status}`, !r.ok && r.status === 400, r.error)
      r = await post('/api/match', {
        id: state.matchId, action: 'orders', playerId: state.bystander.id, instruction: 'press',
      })
      note(`match route refuses "press": ${r.status}`, !r.ok && r.status === 400, r.error)

      console.log('\n4. A FORMATION CHANGE IN PLAY')
      const bringSlotWas = (await bagOf(state.liveBring.id))?.plays ?? await slotOf(state.liveBring.id)
      r = await post('/api/match', { id: state.matchId, action: 'formation', formation: '4-4-2' })
      const bringAfter = await bagOf(state.liveBring.id)
      note(`formation 4-4-2: ${r.ok ? 'saved' : 'REFUSED'}`, r.ok, r.error)
      note(`   the live bringout afterwards: ${JSON.stringify(bringAfter?.instruction ?? null)}`
        + `  (slot ${bringSlotWas} -> ${bringAfter?.plays ?? '(own)'})`,
        bringAfter?.instruction === 'bringout')

      console.log('\n5. THE TWO PATHS THAT DO CLEAR IT (deliberately, last)')
      const slotNow = await slotOf(state.savedPress.id)
      const line: Record<string, string[]> = {
        CDM: ['CM', 'CAM'], CM: ['CDM', 'CAM'], CAM: ['CM', 'CDM'], LM: ['RM', 'CM'], RM: ['LM', 'CM'],
      }
      const moveTo = (line[slotNow] ?? ['CM'])[0]
      r = await post('/api/squad', {
        action: 'player', playerId: state.savedPress.id, plays: moveTo,
      })
      note(`squad page: moving him ${slotNow} -> ${moveTo}: ${r.ok ? 'saved' : 'REFUSED'}`, r.ok, r.error)
      const clearedSaved = await savedOf(state.savedPress.id)
      note(`   his saved press afterwards: ${JSON.stringify(clearedSaved)}`
        + (clearedSaved === null ? '  CLEARED, and he is not told' : ''), null)

      const liveSlot = (await bagOf(state.livePress.id))?.plays ?? await slotOf(state.livePress.id)
      const liveTo = (line[liveSlot] ?? ['CM'])[0]
      r = await post('/api/match', {
        id: state.matchId, action: 'orders', playerId: state.livePress.id, plays: liveTo,
      })
      note(`live panel: moving him ${liveSlot} -> ${liveTo}: ${r.ok ? 'saved' : 'REFUSED'}`, r.ok, r.error)
      const clearedLive = await bagOf(state.livePress.id)
      note(`   his live press afterwards: ${JSON.stringify(clearedLive?.instruction ?? null)}`
        + (clearedLive?.instruction == null ? '  CLEARED' : ''), null)

      console.log('\n6. AND IT IS STILL PLAYING')
      const t2 = await fetch(`${BASE}/api/simulate-due`, {
        method: 'POST', headers: { authorization: `Bearer ${CRON}` },
      })
      const end = (await db.query('select status, engine_state from matches where id = $1',
        [state.matchId])).rows[0] as { status: string; engine_state: { fromMinute: number } | null }
      note(`another tick: minute ${minuteAfter} -> ${end.engine_state?.fromMinute ?? 'done'} (${end.status})`,
        t2.status === 200)
    }

    /* ==================================================== PHASE: ADVANCE */

    /**
     * The first tick found the match stopped at 47 and left it there, which
     * is not a stall: SECONDS_PER_MINUTE is 4, so it had already run from
     * minute 1 to half time under this build, and half time waits for the
     * manager. This resumes it the way he would and plays it out.
     */
    if (phase === 'advance') {
      console.log('THE OLD BUILD PLAYS THE REST OF IT\n')
      const before = (await db.query('select status, engine_state from matches where id = $1',
        [state.matchId])).rows[0] as { status: string; engine_state: { fromMinute: number; halfTimeDone: boolean } }
      console.log(`   at minute ${before.engine_state.fromMinute}, half time done: ${before.engine_state.halfTimeDone}`)

      const r = await post('/api/match', { id: state.matchId, action: 'halftime' })
      note(`resume from half time: ${r.ok ? 'ok' : 'REFUSED'}`, r.ok, r.error)

      for (let i = 0; i < 4; i++) {
        const t = await fetch(`${BASE}/api/simulate-due`, {
          method: 'POST', headers: { authorization: `Bearer ${CRON}` },
        })
        if (t.status !== 200) { note(`tick ${i + 1}`, false, `${t.status}`); break }
        const row = (await db.query('select status, engine_state, home_score, away_score from matches where id = $1',
          [state.matchId])).rows[0] as
          { status: string; engine_state: { fromMinute: number } | null; home_score: number | null; away_score: number | null }
        console.log(`   tick ${i + 1}: minute ${row.engine_state?.fromMinute ?? '-'} status ${row.status}`
          + (row.status === 'finished' ? `  ${row.home_score}-${row.away_score}` : ''))
        if (row.status === 'finished') break
      }
      const end = (await db.query('select status, home_orders::text as t from matches where id = $1',
        [state.matchId])).rows[0] as { status: string; t: string }
      note(`the match got past minute ${before.engine_state.fromMinute}`,
        Number(((await db.query('select engine_state from matches where id = $1', [state.matchId]))
          .rows[0] as { engine_state: { fromMinute: number } | null }).engine_state?.fromMinute ?? 999)
          > before.engine_state.fromMinute || end.status === 'finished')
      note(`live orders at the end: ${end.t.length > 2 ? 'still there' : 'empty'}`, null, end.t.slice(0, 120))
    }

    /* ==================================================== PHASE: COMPARE */

    if (phase === 'old' || phase === 'compare') {
      console.log('\n7. AGAINST THE SNAPSHOT -- read only, no restore')
      const rows = (await db.query(
        `select s.id, p.name, s.plays as slot_then, p.plays as slot_now,
                s.instruction as his_choice, p.instruction as now_holds, p.squad_role
           from players_instruction_snapshot_107 s
           join players p on p.id = s.id
          order by p.name`)).rows as Record<string, string | null>[]
      for (const r of rows) {
        console.log(`   ${String(r.name).padEnd(22)} chose ${String(r.his_choice).padEnd(9)}`
          + `now ${String(r.now_holds ?? 'null').padEnd(9)}`
          + `slot ${String(r.slot_then ?? '(own)')} -> ${String(r.slot_now ?? '(own)')}`)
      }
      const snap = (await db.query(
        `select home_orders::text as t from match_orders_snapshot_107 limit 1`)).rows[0] as
        { t: string } | undefined
      const now = (await db.query(
        `select home_orders::text as t from matches where id = $1`, [state.matchId])).rows[0] as
        { t: string }
      console.log(`   live orders then: ${(snap?.t ?? '(none)').slice(0, 200)}`)
      console.log(`   live orders now : ${now.t.slice(0, 200)}`)
      console.log('   NOTHING WAS RESTORED. The snapshot is read, not applied.')
    }

    /* ======================================================= PHASE: TIDY */

    if (phase === 'tidy') {
      await db.query('drop table if exists players_instruction_snapshot_107')
      await db.query('drop table if exists match_orders_snapshot_107')
      note('snapshot tables dropped', true)
    }

    console.log(`\n${failures === 0 ? 'NOTHING UNEXPECTED' : `${failures} UNEXPECTED RESULT(S)`}`)
    if (failures) process.exitCode = 1
  } finally {
    await db.end()
  }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
