/**
 * Tactix FM — what player names actually look like right now. READ ONLY.
 *
 *   npx --yes tsx sim/name-audit.ts
 *
 * It writes nothing. It answers the questions the cleanup has to answer
 * before it proposes a single rename:
 *
 *   how many players are there, and what shape are their names in
 *   which surnames repeat, and how badly, inside ONE squad
 *   which squads read as the same man several times over
 *   whether academy players and loaned-out players are caught by the same net
 *
 * REPEATED SURNAME IN A SQUAD is the unit of the complaint, not repetition
 * across the league: a league of 500 players will share surnames however
 * large the pool is, and should. What a manager sees is his own 25.
 *
 * The bench by default. Pass E2E_PROJECT=prod nothing -- there is no
 * production key in this worktree and this script is not how production gets
 * audited; NAME_AUDIT.sql is.
 */
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const env = Object.fromEntries(
  fs.readFileSync('.env.test.local', 'utf8').split('\n').filter((l) => l.includes('='))
    .map((l) => {
      const i = l.indexOf('=')
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]
    }),
)
const URL_ = env.TEST_SUPABASE_URL
const SECRET = env.TEST_SUPABASE_SECRET_KEY
if (!URL_ || !SECRET) throw new Error('.env.test.local is missing the TEST_ keys')
if (URL_.includes('wsqkmdopnqsipteswngx')) throw new Error('That is production. Refusing.')

const db = createClient(URL_, SECRET, { auth: { persistSession: false } })

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('='.repeat(s.length)) }

/** "C. Okafor" -> "Okafor".  "Chukwuemeka Okafor" -> "Okafor". */
export function surnameOf(name: string): string {
  const parts = name.trim().split(/\s+/)
  return parts[parts.length - 1] ?? name
}
/** does this name carry a real forename, or only an initial? */
export function hasForename(name: string): boolean {
  const parts = name.trim().split(/\s+/)
  if (parts.length < 2) return false
  return !/^[A-Za-z]\.?$/.test(parts[0])
}

interface P {
  id: string
  name: string
  club_id: string | null
  academy_club_id: string | null
  market_tier: string | null
  age: number
  overall_rating: number
  created_at?: string | null
}

async function all<T>(table: string, cols: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...(data as unknown as T[]))
    if (!data || data.length < 1000) break
  }
  return out
}

async function main() {
  say(`PLAYER NAME AUDIT   ${new Date().toISOString()}`)
  say(`   project  ${URL_}   (read only)`)

  const players = await all<P>('players', 'id, name, club_id, academy_club_id, market_tier, age, overall_rating')
  const clubs = await all<{ id: string; name: string; claimed_by: string | null }>(
    'clubs', 'id, name, claimed_by')
  const clubName = new Map(clubs.map((c) => [c.id, c.name]))
  const managed = new Set(clubs.filter((c) => c.claimed_by).map((c) => c.id))

  rule('1. HOW MANY, AND IN WHAT SHAPE')
  const onClub = players.filter((p) => p.club_id)
  const inAcademy = players.filter((p) => !p.club_id && p.academy_club_id)
  const onMarket = players.filter((p) => !p.club_id && !p.academy_club_id)
  say(`   players in total                 ${players.length}`)
  say(`   in a senior squad                ${onClub.length}`)
  say(`   in a youth academy               ${inAcademy.length}`)
  say(`   free agents / market             ${onMarket.length}`)
  const withForename = players.filter((p) => hasForename(p.name))
  say(`   names with a real forename       ${withForename.length}`)
  say(`   names that are an initial only   ${players.length - withForename.length}`)

  rule('2. THE SIZE OF THE POOL THAT WAS ACTUALLY USED')
  const surnames = new Map<string, number>()
  const firsts = new Set<string>()
  for (const p of players) {
    const s = surnameOf(p.name)
    surnames.set(s, (surnames.get(s) ?? 0) + 1)
    firsts.add(p.name.trim().split(/\s+/)[0] ?? '')
  }
  say(`   distinct surnames in use         ${surnames.size}`)
  say(`   distinct forenames/initials      ${firsts.size}`)
  say(`   distinct full names              ${new Set(players.map((p) => p.name)).size}`)
  say(`   most common surnames:`)
  for (const [s, n] of [...surnames.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    say(`      ${String(n).padStart(4)}  ${s}`)
  }

  rule('3. REPEATED SURNAMES INSIDE ONE SQUAD -- the actual complaint')
  const bySquad = new Map<string, P[]>()
  for (const p of players) {
    const key = p.club_id ?? (p.academy_club_id ? `academy:${p.academy_club_id}` : null)
    if (!key) continue
    if (!bySquad.has(key)) bySquad.set(key, [])
    bySquad.get(key)!.push(p)
  }
  let squadsAffected = 0
  let worst: { club: string; surname: string; n: number; names: string[] } | null = null
  const rows: string[] = []
  for (const [key, squad] of bySquad) {
    const id = key.startsWith('academy:') ? key.slice(8) : key
    const counts = new Map<string, P[]>()
    for (const p of squad) {
      const s = surnameOf(p.name)
      if (!counts.has(s)) counts.set(s, [])
      counts.get(s)!.push(p)
    }
    const repeats = [...counts.entries()].filter(([, ps]) => ps.length > 1)
    if (repeats.length === 0) continue
    squadsAffected++
    for (const [s, ps] of repeats) {
      if (!worst || ps.length > worst.n) {
        worst = { club: clubName.get(id) ?? id, surname: s, n: ps.length, names: ps.map((p) => p.name) }
      }
      rows.push(`${managed.has(id) ? 'M' : ' '} ${(clubName.get(id) ?? id).padEnd(24)} ${String(ps.length)}x ${s.padEnd(14)} ${ps.map((p) => p.name).join(', ')}`)
    }
  }
  say(`   squads with at least one repeated surname   ${squadsAffected} of ${bySquad.size}`)
  if (worst) say(`   worst single squad: ${worst.n}x ${worst.surname} at ${worst.club}`)
  say(`   (M = a club with a manager)`)
  for (const r of rows.sort().slice(0, 40)) say(`   ${r}`)
  if (rows.length > 40) say(`   ... and ${rows.length - 40} more`)

  rule('4. THE SAME DISPLAYED NAME TWICE IN ONE SQUAD -- worse than a surname')
  let sameName = 0
  for (const [key, squad] of bySquad) {
    const id = key.startsWith('academy:') ? key.slice(8) : key
    const counts = new Map<string, P[]>()
    for (const p of squad) {
      if (!counts.has(p.name)) counts.set(p.name, [])
      counts.get(p.name)!.push(p)
    }
    for (const [n, ps] of counts) {
      if (ps.length > 1) {
        sameName++
        say(`   ${(clubName.get(id) ?? id).padEnd(24)} ${ps.length}x "${n}"  ids ${ps.map((p) => p.id.slice(0, 8)).join(' ')}`)
      }
    }
  }
  if (sameName === 0) say('   none -- the per-batch uniqueness check holds within a squad')

  rule('5. THE SAME NAME IN DIFFERENT SQUADS -- namesakes, which 100 warns about')
  const byName = new Map<string, P[]>()
  for (const p of players) {
    if (!byName.has(p.name)) byName.set(p.name, [])
    byName.get(p.name)!.push(p)
  }
  const namesakes = [...byName.entries()].filter(([, ps]) => ps.length > 1)
  say(`   names carried by more than one player      ${namesakes.length}`)
  say(`   players involved                           ${namesakes.reduce((s, [, ps]) => s + ps.length, 0)}`)
  for (const [n, ps] of namesakes.sort((a, b) => b[1].length - a[1].length).slice(0, 10)) {
    say(`      ${String(ps.length)}x "${n}"  ${ps.map((p) => clubName.get(p.club_id ?? '') ?? 'free agent').join(' | ')}`)
  }

  rule('6. WHAT A MANAGER ACTUALLY SEES')
  for (const c of clubs.filter((c) => c.claimed_by).slice(0, 3)) {
    const squad = (bySquad.get(c.id) ?? []).slice().sort((a, b) => b.overall_rating - a.overall_rating)
    say(`   ${c.name}  (${squad.length})`)
    say(`      ${squad.map((p) => p.name).join(', ')}`)
  }

  rule('7. THINGS A RENAME WOULD HAVE TO NOT BREAK')
  const { count: loanCount } = await db.from('loans').select('*', { count: 'exact', head: true })
  const { count: mlCount } = await db.from('market_log').select('*', { count: 'exact', head: true })
  const { count: trCount } = await db.from('transfers').select('*', { count: 'exact', head: true })
  const { count: swapNamed } = await db.from('transfers')
    .select('*', { count: 'exact', head: true }).not('swap_with_name', 'is', null)
  const { count: notifCount } = await db.from('notifications').select('*', { count: 'exact', head: true })
  say(`   loans rows (each carries player_name)      ${loanCount ?? '?'}`)
  say(`   market_log rows (player_name)              ${mlCount ?? '?'}`)
  say(`   transfers rows                             ${trCount ?? '?'}`)
  say(`      of those, swap_with_name recorded       ${swapNamed ?? '?'}`)
  say(`   notifications (title/body may name a man)  ${notifCount ?? '?'}`)
  say()
  say('   Match commentary is jsonb on matches: each event carries BOTH')
  say('   `playerId` and `player` (the name as it was). 083/100 credit by id')
  say('   where the id is there and fall back to the name where it is not, so')
  say('   old wording must stay exactly as written.')
}

main().catch((e) => { console.error(e); process.exit(1) })
