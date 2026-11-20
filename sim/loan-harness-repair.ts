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
import { JOURNAL, clearJournal, readJournal, restoreFromJournal } from './loanJournal'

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
    const j = readJournal()
    if (!j) {
      say(`   ${JOURNAL} is not on disk, so no run is mid-flight.`)
    } else {
      say(`   ${JOURNAL} is on disk, from a run that started ${j.startedAt}.`)
      say(`   It records ${j.clubs.length} clubs, ${j.managers.length} managers,`
        + ` ${j.players.length} players and ${j.matches.length} matches.`)
      if (!apply) {
        say('   Pass --apply to restore from it.')
      } else {
        for (const line of await restoreFromJournal(c, j)) {
          for (const l of line.split('\n')) say(`   ${l}`)
        }
        clearJournal()
        say(`   ${JOURNAL} removed.`)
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

    rule('WHAT THE HARNESS WILL DO FROM NOW ON')
    say('   Nothing like this again: the committing half writes every row it is')
    say(`   about to change into ${JOURNAL} BEFORE changing it, restores from`)
    say('   that file on a fresh connection, deletes rows by recorded id rather')
    say('   than by a time window, and refuses to start while the file exists.')
    say('')
    if (!apply) say('   REPORT ONLY. Nothing was written. Pass --apply to act.')
    say()
  } finally { await c.end() }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
