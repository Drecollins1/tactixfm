/**
 * Tactix FM — put the bench club into the shape of Ola's recording
 *
 *   npx --yes tsx sim/stage-recording-lineup.ts        arrange
 *   npx --yes tsx sim/stage-recording-lineup.ts undo   put it back
 *
 * THE BENCH ONLY, and it goes through the REAL squad route with the test
 * manager's own token -- not a direct write -- so the eleven it leaves
 * behind is one the game itself would accept.
 *
 * WHY THIS SHAPE. The recording shows four at the back, a left midfielder
 * and four attacking midfielders, and one winger up front: the pattern that
 * leaves nine of the ten outfielders with nothing to be told today. Checking
 * the panel against a tidy 4-4-2 would not be checking it against the thing
 * that was complained about.
 *
 * Everything it changes is written to .recording-lineup.json first.
 */
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { requireBenchConnection } from './benchOnly'

const SAVE = '.recording-lineup.json'
const BASE = process.env.TACTIX_BASE ?? 'http://localhost:3100'

const test: Record<string, string> = {}
for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  test[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}
const creds: Record<string, string> = {}
for (const line of readFileSync('.bench-test-account.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  creds[line.slice(0, at).trim()] = line.slice(at + 1).trim()
}

/** the slot each man of the XI is to play, in the order the recording shows */
const WANT: string[] = ['GK', 'CB', 'CB', 'RB', 'LB', 'LM', 'CAM', 'CAM', 'CAM', 'CAM', 'LW']

async function main() {
  const undo = process.argv[2] === 'undo'
  requireBenchConnection(test.TEST_PG)   // the gate: it returns the ref, not the string
  const db = new Client({ connectionString: test.TEST_PG })
  await db.connect()

  const anon = createClient(test.TEST_SUPABASE_URL, test.TEST_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  })
  const signed = await anon.auth.signInWithPassword({ email: creds.EMAIL, password: creds.PASSWORD })
  const token = signed.data.session?.access_token
  if (!token) throw new Error(`could not sign in: ${signed.error?.message}`)

  const post = async (body: unknown) => {
    const r = await fetch(`${BASE}/api/squad`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    return { status: r.status, json: (await r.json()) as { ok?: boolean; error?: string } }
  }

  const manager = signed.data.user!.id
  const club = (await db.query('select id, name from clubs where claimed_by = $1', [manager])).rows[0] as
    { id: string; name: string }
  if (!club) throw new Error('that manager has no club')

  if (undo) {
    if (!existsSync(SAVE)) throw new Error('nothing recorded to put back')
    const was = JSON.parse(readFileSync(SAVE, 'utf8')) as { id: string; plays: string | null }[]
    for (const p of was) await db.query('update players set plays = $2 where id = $1', [p.id, p.plays])
    unlinkSync(SAVE)
    console.log(`put ${was.length} men back where they were`)
    await db.end()
    return
  }

  const xi = (await db.query(
    `select id, name, position, plays from players
      where club_id = $1 and squad_role = 'Starting XI' order by position, overall_rating desc`,
    [club.id])).rows as { id: string; name: string; position: string; plays: string | null }[]
  if (xi.length !== 11) throw new Error(`the eleven has ${xi.length} men in it`)
  if (!existsSync(SAVE)) {
    writeFileSync(SAVE, JSON.stringify(xi.map((p) => ({ id: p.id, plays: p.plays })), null, 1))
  }

  // the keeper stays in goal; everyone else is dealt the remaining slots in
  // the order that keeps men nearest their own line
  const keeper = xi.find((p) => p.position === 'GK')!
  const rest = xi.filter((p) => p.id !== keeper.id)
  const LINE: Record<string, number> = {
    GK: 0, CB: 1, LB: 1, RB: 1, LWB: 1, RWB: 1,
    CDM: 2, CM: 2, CAM: 2, LM: 2, RM: 2, LW: 3, RW: 3, ST: 3, CF: 3,
  }
  const slots = WANT.filter((s) => s !== 'GK')
  const byLine = [...rest].sort((a, b) => LINE[a.position] - LINE[b.position])
  const want: { playerId: string; plays: string | null }[] = [{ playerId: keeper.id, plays: null }]
  slots.forEach((slot, i) => {
    const man = byLine[i]
    want.push({ playerId: man.id, plays: man.position === slot ? null : slot })
  })

  const r = await post({ positions: want })
  if (r.status !== 200) throw new Error(`the route refused the arrangement: ${r.status} ${r.json.error}`)

  const now = (await db.query(
    `select name, position, plays from players
      where club_id = $1 and squad_role = 'Starting XI'`, [club.id])).rows as
    { name: string; position: string; plays: string | null }[]
  console.log(`${club.name}, as the recording has it:`)
  for (const p of now) {
    const slot = p.plays ?? p.position
    console.log(`   ${slot.padEnd(4)} ${p.name}${p.plays ? `  (a ${p.position})` : ''}`)
  }
  await db.end()
}

main().catch((e) => { console.error(e); process.exit(1) })
