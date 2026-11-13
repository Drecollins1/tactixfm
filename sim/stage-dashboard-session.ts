/**
 * Tactix FM — a bench manager to look at the dashboard with.
 *
 *   npx --yes tsx sim/stage-dashboard-session.ts        stage
 *   npx --yes tsx sim/stage-dashboard-session.ts undo   put it back
 *
 * WHY. The season card's last row only exists on /dashboard, and /dashboard
 * needs a manager's session. A hand-built copy of the row in a fixtures page
 * would show me my own CSS rather than the page -- which is exactly how a
 * paint-order bug got missed once before. So the real page is opened, with a
 * real session, against the BENCH.
 *
 * WHAT IT TOUCHES, and puts back:
 *   - one new auth user and one managers row, both deleted on undo;
 *   - the bench's one human club's claimed_by, selected_formation and
 *     selected_tactic, all recorded to .dashboard-session.json first.
 *
 * The club's real manager keeps his own password; nothing of his is changed
 * except who the club points at, and that goes back.
 */

import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { requireBenchConnection, requireBenchServer, BENCH_REF } from './benchOnly'

const SAVE = '.dashboard-session.json'

function env() {
  for (const f of ['.env.test.local']) {
    for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

async function main() {
  env()
  const undo = process.argv.includes('undo')
  const db = new Client({ connectionString: process.env.TEST_PG })
  await db.connect()
  await requireBenchServer(db, requireBenchConnection(process.env.TEST_PG))

  const url = process.env.TEST_SUPABASE_URL as string
  if (!url.includes(BENCH_REF)) throw new Error('TEST_SUPABASE_URL is not the bench')
  const admin = createClient(url, process.env.TEST_SUPABASE_SECRET_KEY as string, {
    auth: { persistSession: false },
  })

  if (undo) {
    if (!existsSync(SAVE)) throw new Error('nothing recorded to put back')
    const saved = JSON.parse(readFileSync(SAVE, 'utf8')) as {
      clubId: string
      claimedBy: string | null
      formation: string | null
      tactic: string | null
      userId: string
    }
    await db.query(
      'update clubs set claimed_by = $2, selected_formation = $3, selected_tactic = $4 where id = $1',
      [saved.clubId, saved.claimedBy, saved.formation, saved.tactic],
    )
    await db.query('delete from managers where id = $1', [saved.userId])
    await admin.auth.admin.deleteUser(saved.userId)
    const back = (
      await db.query(
        'select claimed_by, selected_formation, selected_tactic from clubs where id = $1',
        [saved.clubId],
      )
    ).rows[0] as { claimed_by: string | null; selected_formation: string; selected_tactic: string }
    console.log('put back:', JSON.stringify(back))
    console.log('matches what was recorded:', back.claimed_by === saved.claimedBy)
    const left = (
      await db.query('select count(*)::text as n from managers where id = $1', [saved.userId])
    ).rows[0] as { n: string }
    console.log('the staged manager is gone:', left.n === '0')
    unlinkSync(SAVE)
    await db.end()
    return
  }

  if (existsSync(SAVE)) throw new Error(`${SAVE} is already there -- run "undo" first`)

  const club = (
    await db.query(
      `select id, name, claimed_by, selected_formation, selected_tactic
         from clubs where claimed_by is not null order by id limit 1`,
    )
  ).rows[0] as {
    id: string
    name: string
    claimed_by: string
    selected_formation: string
    selected_tactic: string
  }
  if (!club) throw new Error('the bench has no managed club')

  const email = `dash-${randomUUID().slice(0, 8)}@tactix.test`
  const password = `Bench-${randomUUID().slice(0, 12)}`
  const made = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (made.error || !made.data.user) throw new Error(`auth user: ${made.error?.message}`)
  const userId = made.data.user.id

  await db.query('insert into managers (id, username, email, coins) values ($1,$2,$3,50000)', [
    userId,
    `dash-${userId.slice(0, 6)}`,
    email,
  ])
  // the LONGEST summary the game can produce, so the row is tested at its
  // widest rather than at its tidiest: a five-part shape and the longest
  // tactic name in the code
  await db.query(
    'update clubs set claimed_by = $2, selected_formation = $3, selected_tactic = $4 where id = $1',
    [club.id, userId, '3-4-2-1', 'counter'],
  )

  writeFileSync(
    SAVE,
    JSON.stringify(
      {
        clubId: club.id,
        claimedBy: club.claimed_by,
        formation: club.selected_formation,
        tactic: club.selected_tactic,
        userId,
      },
      null,
      1,
    ),
  )

  console.log(`club   ${club.name} (${club.id})`)
  console.log(`email  ${email}`)
  console.log(`pass   ${password}`)
  console.log(`recorded to ${SAVE}; run with "undo" to put it all back`)
  await db.end()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
