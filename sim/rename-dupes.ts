/**
 * READ-ONLY. Works out which duplicate to rename and to what, then
 * prints the SQL. Writes nothing itself.
 */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

const PREFIXES = [
  'Lagos', 'Abuja', 'Kano', 'Ibadan', 'Enugu', 'Port Harcourt', 'Benin',
  'Kaduna', 'Jos', 'Calabar', 'Owerri', 'Warri', 'Onitsha', 'Abeokuta',
  'Ilorin', 'Maiduguri', 'Sokoto', 'Uyo', 'Aba', 'Zaria', 'Oshogbo',
  'Accra', 'Kumasi', 'Dakar', 'Bamako', 'Abidjan', 'Nairobi', 'Kampala',
  'Lusaka', 'Harare', 'Durban', 'Soweto', 'Gaborone', 'Douala', 'Lome',
]
const SUFFIXES = [
  'United', 'FC', 'Rovers', 'City', 'Athletic', 'Rangers', 'Stars',
  'Warriors', 'Lions', 'Eagles', 'Pillars', 'Sunshine', 'Wanderers',
  'Dynamos', 'Kings', 'Chiefs', 'Sharks', 'Falcons',
]

async function main() {
  const { data: clubs, error } = await supabaseAdmin
    .from('clubs').select('id, name, league_tier, claimed_by, created_at')
  if (error) throw new Error(error.message)

  const used = new Set((clubs ?? []).map((c) => String(c.name).toLowerCase()))
  // one free name per prefix, round robin, so four renames do not all come
  // out as "Lagos something"
  const byPrefix = new Map<string, string[]>()
  for (const p of PREFIXES) {
    const list = SUFFIXES.map((s) => `${p} ${s}`).filter((n) => !used.has(n.toLowerCase()))
    if (list.length) byPrefix.set(p, list)
  }
  const free: string[] = []
  for (let depth = 0; depth < SUFFIXES.length; depth++) {
    for (let i = 0; i < PREFIXES.length; i++) {
      const list = byPrefix.get(PREFIXES[i])
      if (!list?.length) continue
      // offset by the prefix, or every pick comes out as "... United"
      const n = list[(i + depth) % list.length]
      if (n && !free.includes(n)) free.push(n)
    }
  }
  console.log(`${(clubs ?? []).length} clubs; ${used.size} distinct names;` +
    ` ${free.length} of ${PREFIXES.length * SUFFIXES.length} combinations unused\n`)

  const byName = new Map<string, typeof clubs>()
  for (const c of clubs ?? []) {
    const k = String(c.name)
    const a = byName.get(k)
    if (a) a.push(c); else byName.set(k, [c])
  }

  let pick = 0
  const sql: string[] = []
  for (const [name, rows] of byName) {
    if (!rows || rows.length < 2) continue
    // keep the oldest -- it is the established one -- and rename the rest.
    // a club someone manages is never renamed.
    const sorted = rows.slice().sort((a, b) =>
      String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')))
    console.log(`${name}:`)
    for (let i = 0; i < sorted.length; i++) {
      const c = sorted[i]
      const managed = Boolean(c.claimed_by)
      if (i === 0 || managed) {
        console.log(`   keep   ${String(c.id).slice(0, 8)}  ${c.league_tier}` +
          `  created ${String(c.created_at ?? '?').slice(0, 10)}${managed ? '  (managed)' : '  (oldest)'}`)
        continue
      }
      const to = free[pick++]
      console.log(`   rename ${String(c.id).slice(0, 8)}  ${c.league_tier}` +
        `  created ${String(c.created_at ?? '?').slice(0, 10)}  ->  ${to}`)
      sql.push(`update clubs set name = '${to.replace(/'/g, "''")}' where id = '${c.id}' and name = '${name.replace(/'/g, "''")}';`)
    }
  }

  console.log('\n-- run this:\n')
  for (const s of sql) console.log(s)
  if (!sql.length) console.log('-- nothing to rename')
}
main()
