/**
 * Tactix FM — put the bench back after the loan harness
 *
 *   npx --yes tsx sim/loan-harness-repair.ts            report only
 *   npx --yes tsx sim/loan-harness-repair.ts --apply    and do it
 *
 * TWO JOBS, AND THEY ARE DIFFERENT.
 *
 * 1. A CRASHED RUN. If .110-bench/section-u.json is on disk, the committing
 *    half of sim/loans.ts started and did not finish putting things back.
 *    Everything needed is in that file, read off the bench before the first
 *    change, and this restores from it on a fresh connection and then deletes
 *    the file. The harness refuses to start while it is there.
 *
 * 2. THE FIRST VERSION'S LEFTOVERS, which had no journal at all. What it did
 *    is known and what it did not record is known, and those are not the same
 *    thing. This script fixes only what can be ESTABLISHED, and says plainly
 *    what cannot:
 *
 *    THE TRANSFER WINDOW -- establishable. It was replaced with
 *    `select true` outside any transaction, so the bench has been answering
 *    "the window is open" to every caller ever since. The authority for the
 *    real body is migration 076, which sim/bench-catch-up.ts replayed onto
 *    this bench, so the body below is not a guess about what the bench had:
 *    it is the text the bench was built from.
 *
 *    ONE MANAGER'S BALANCE -- establishable, exactly. The phase ran
 *    `update managers set coins = 500000` with no where clause and then
 *    `set coins = 1000 where coins = 500000`. sim/loan-bench-state.ts had
 *    printed all four balances before any of that existed:
 *
 *        1c6d7d6a...  1000
 *        569b67dd...  1000
 *        73b0c675...  1000
 *        05061125...     0      <-- now 1000
 *
 *    so three were put back by luck and the fourth was given a thousand
 *    coins it never had. That one is named below and set back to zero. The
 *    other three are left alone: they are already right.
 *
 *    FOUR MOVED PLAYERS -- NOT establishable, and NOT invented. Two men were
 *    moved out of Club 12 and two out of Club 13 into Clubs 11 and 16, by
 *    `update players set club_id`. That much is arithmetic: every other club
 *    on this bench holds 25 or 18, and these four sit at 23, 23, 27, 27,
 *    which balances exactly. WHICH four men is recoverable from nothing:
 *    `players` has no created_at, no updated_at and no column of any kind
 *    that records a move, a hand-written UPDATE writes no transfers row, and
 *    the ids were never saved. So this script does not touch them. Moving
 *    four arbitrary men back would make the counts look right and the squads
 *    wrong, and would be reported as a restoration that never happened.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import {
  AUDIT, JOURNAL, RestoreFailed, captureInstalled, captureRows, clearJournal, dropCapture,
  findJournals, journalState, restoreFromCapture, restoreRowsOnly,
  type JournalState,
} from './loanJournal'

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let t = ''
    try { t = readFileSync(file, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }

/** 076, verbatim. The body the bench was built from. */
const WINDOW_BODY = `create or replace function public.transfer_window_open()
returns boolean language sql stable set search_path to 'public' as $$
  select public.transfer_window_open_at(now())
$$`

/** the manager the unqualified update made richer, and what it really had */
const GIFTED = { id: '05061125-6624-4ce3-ae09-4ac3a31f63e2', was: 0, became: 1000 }

async function main() {
  const apply = process.argv.includes('--apply')
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    const val = async (sql: string, p: unknown[] = []) => {
      const r = await c.query(sql, p)
      return Object.values((r.rows[0] ?? {}) as Record<string, unknown>)[0]
    }

    /* ---- 1. a crashed run, if there is one ---------------------------- */
    rule('1. A CRASHED RUN OF THE COMMITTING HALF')
    /**
     * "RESTORED" HERE MEANS ONE THING ONLY: every row the capture recorded
     * is identical, column by column, to the state it was in when THAT RUN
     * started. It says nothing about damage done before that run -- sections
     * 2, 3 and 4 below are a different question, and section 4 is explicit
     * that part of it cannot be answered at all.
     */
    /**
     * EVERY JOURNAL IN .110-bench, not just the harness's. A browser journey
     * keeps journey.json; looking only for section-u.json found "no file",
     * saw rows in the capture table, and took the rows-only path -- which
     * restores the rows and leaves the window stub, with a complete journal
     * sitting next to it. Found by doing it.
     */
    const found = findJournals()
    if (found.length > 0) {
      say(`   journals on disk: ${found.map((f) => `${f.file} (${f.state.kind})`).join(', ')}`)
    }
    if (found.length > 1) {
      say('')
      say('   MORE THAN ONE JOURNAL. Two staged runs cannot be told apart by')
      say('   this script -- the capture table holds one set of rows and each')
      say('   journal claims a different run id. Deal with them one at a time:')
      for (const f of found) {
        const r = f.state.kind === 'present' ? f.state.journal.runId : '(unreadable)'
        say(`     ${f.file}  run ${r}`)
      }
      say('   Nothing has been written.')
      process.exit(2)
    }
    const st: JournalState = found[0]?.state ?? journalState()
    const file = found[0]?.file ?? JOURNAL
    const held = await captureRows(c)
    const live = await captureInstalled(c)
    say(`   ${file}: ${st.kind}${st.kind === 'malformed' ? ` -- ${st.why}` : ''}`)
    say(`   public.${AUDIT}: ${held === null ? 'not there' : `${held} captured rows`}`)
    say(`   capture trigger: ${live.length === 0 ? 'not installed'
      : `LIVE on ${live.length} tables (${live.join(', ')})`}`)
    if (st.kind === 'malformed') {
      say('')
      say('   REFUSING TO GUESS. A journal that cannot be parsed is not an')
      say('   absent one: the function definitions it recorded are gone, so a')
      say('   restore from it would put back rows and leave the window stub.')
      say(`   The captured rows in public.${AUDIT} are still there and still`)
      say('   hold the whole old row of everything the run changed. Read them')
      say('   by hand, or if this bench is expendable, re-run')
      say('   sim/bench-catch-up.ts. Nothing is being written.')
      process.exit(2)
    }
    if (st.kind === 'absent' && (held ?? 0) === 0) {
      if (live.length === 0 && held === null) {
        say('   No run is mid-flight.')
      } else {
        say('')
        say('   Nothing was captured, but the apparatus is still installed --')
        say('   a run that died before its first write. Left alone, the trigger')
        say('   would quietly record every other harness\'s writes into a table')
        say('   nobody reads.')
        if (!apply) {
          say('   Pass --apply to take it off.')
        } else {
          await dropCapture(c)
          say(`   removed: trigger off ${live.length} tables,`
            + ` public.${AUDIT} and the helper functions dropped`)
          say(`   trigger now: ${(await captureInstalled(c)).length === 0
            ? 'not installed' : 'STILL THERE'}`)
        }
      }
    } else if (st.kind === 'absent') {
      say('')
      say(`   The file is gone but public.${AUDIT} holds ${held} rows, so a run`)
      say('   DID change the bench. Without the file the function definitions')
      say('   are unrecorded. Restoring the rows only:')
      if (!apply) {
        say('   pass --apply.')
      } else {
        const rows = await restoreRowsOnly(c)
        for (const l of rows) say(`   ${l}`)
      }
    } else {
      const j = st.journal
      say(`   from a run that started ${j.startedAt};`
        + ` ${j.functions.length} function definition(s) recorded`)
      if (!apply) {
        say('   Pass --apply to restore from it.')
      } else {
        try {
          for (const line of await restoreFromCapture(c, j)) {
            for (const l of line.split('\n')) say(`   ${l}`)
          }
          await dropCapture(c, j)
          clearJournal(file)
          say(`   ${file} and public.${AUDIT} removed.`)
        } catch (e) {
          if (e instanceof RestoreFailed) {
            for (const l of e.lines) say(`   ${l}`)
          } else {
            say(`   RESTORE FAILED: ${String((e as Error).message ?? e)}`)
          }
          say('')
          say('   NOTHING WAS CLEARED. The journal and the capture table are')
          say('   where they were, which is the only reason another attempt is')
          say('   possible at all.')
          process.exit(1)
        }
      }
    }

    /* ---- 2. the transfer window -------------------------------------- */
    rule('2. THE TRANSFER WINDOW')
    const def = String(await val(
      `select coalesce(pg_get_functiondef(p.oid), '') from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname='public' and p.proname='transfer_window_open'`) ?? '')
    const stubbed = /select\s+true/i.test(def) && !/transfer_window_open_at/.test(def)
    if (!stubbed) {
      say('   The real rule is installed (it delegates to transfer_window_open_at).')
      say(`   open right now: ${String(await val('select transfer_window_open()'))}`)
    } else {
      say('   CLOBBERED: the installed body is the harness\'s `select true`, so every')
      say('   caller on this bench has been told the window is open.')
      if (!apply) {
        say('   Pass --apply to put 076\'s body back.')
      } else {
        await c.query(WINDOW_BODY)
        const now = String(await val(
          `select pg_get_functiondef(p.oid) from pg_proc p
             join pg_namespace n on n.oid = p.pronamespace
            where n.nspname='public' and p.proname='transfer_window_open'`))
        const good = /transfer_window_open_at/.test(now) && !/select\s+true/i.test(now)
        say(good
          ? '   RESTORED: the body now delegates to transfer_window_open_at(now()).'
          : `   PUT BACK BUT NOT AS EXPECTED -- read it:\n${now}`)
        say(`   open right now: ${String(await val('select transfer_window_open()'))}`)
        say(`   and at a known Wednesday: ${String(await val(
          "select transfer_window_open_at('2026-11-18T12:00:00Z'::timestamptz)"))}`
          + ' (Wednesday is outside both windows, so false is right)')
      }
    }

    /* ---- 3. the manager who was given a thousand coins ---------------- */
    rule('3. THE BALANCE THE RESTORE INVENTED')
    const has = Number(await val('select coins from managers where id=$1', [GIFTED.id]))
    say(`   ${GIFTED.id}`)
    say(`     recorded before the run: ${GIFTED.was}`)
    say(`     on the bench now:        ${has}`)
    if (has === GIFTED.was) {
      say('   Already right; nothing to do.')
    } else if (has !== GIFTED.became) {
      say(`   It is neither ${GIFTED.was} nor ${GIFTED.became}, so something else has`)
      say('   changed it since. NOT touching it: this script only reverses the one')
      say('   thing it can establish.')
    } else if (!apply) {
      say(`   Pass --apply to set it back to ${GIFTED.was}.`)
    } else {
      await c.query('update managers set coins=$2 where id=$1', [GIFTED.id, GIFTED.was])
      const now = Number(await val('select coins from managers where id=$1', [GIFTED.id]))
      say(now === GIFTED.was
        ? `   RESTORED: it reads ${now}, the balance recorded before the run.`
        : `   FAILED: it reads ${now}.`)
    }
    say('   The other three managers were recorded at 1000 and hold 1000; the')
    say('   unqualified update happened to land them back where they started.')

    /* ---- 4. what cannot be put back ---------------------------------- */
    rule('4. THE FOUR MOVED PLAYERS: NOT RESTORED, AND NOT INVENTED')
    const counts = (await c.query(
      `select c.name, count(p.id)::int as n
         from clubs c left join players p on p.club_id = c.id
        group by c.id, c.name order by n desc, c.name`)).rows as { name: string; n: number }[]
    const odd = counts.filter((r) => r.n !== 25 && r.n !== 18)
    say(`   squad sizes on the bench: ${[...new Set(counts.map((r) => r.n))]
      .sort((a, b) => b - a).join(', ')}`)
    for (const r of odd) say(`     ${r.name}: ${r.n}`)
    const moved = odd.filter((r) => r.n > 25).reduce((t, r) => t + (r.n - 25), 0)
    say(`   so ${moved} men are at a club that is not the one they started at,`)
    say('   and the same number are missing from two others.')
    say('')
    say('   WHICH men cannot be established. players has no created_at, no')
    say('   updated_at and no column recording a move; a hand-written UPDATE')
    say('   writes no transfers row; and the ids were never saved. Putting four')
    say('   arbitrary men back would fix the counts, leave the squads wrong, and')
    say('   be reported as a restoration that did not happen. So: left alone,')
    say('   and written down here instead.')

    rule('WHAT THE HARNESS DOES NOW, SO THIS CANNOT RECUR')
    say('   The DATABASE keeps the record. For the length of the committing')
    say(`   half, a trigger on every table in play writes into public.${AUDIT}`)
    say('   the id of each row the test touches and, for a change, the WHOLE')
    say('   OLD ROW. First write per row wins, so what is stored is the state')
    say('   before the test reached it.')
    say('')
    say('   Nothing is therefore inferred: the rows it created are known by id')
    say('   whoever else was writing at the time, the rows it changed are the')
    say('   only ones put back, every side effect in every watched table is')
    say('   covered whatever its type, and EVERY COLUMN is compared afterwards.')
    say('   A single difference throws and keeps both the file and the capture')
    say('   table -- the first version collected mismatches into a list and')
    say('   cleared the journal anyway.')
    say('')
    say('   "Restored" means identical to the state recorded at the start of')
    say('   THAT run. It is not a claim about section 4 above, which is older')
    say('   damage and cannot be undone at all.')
    say('')
    say('   sim/capture-selftest.ts tests all of that, including that a restore')
    say('   which cannot succeed does throw: a clean-up nobody checks is not a')
    say('   check.')
    say('')
    if (!apply) say('   REPORT ONLY. Nothing was written. Pass --apply to act.')
    say()
  } finally { await c.end() }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
