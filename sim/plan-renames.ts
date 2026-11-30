/**
 * Tactix FM — the proposed rename list. READ ONLY, and deterministic.
 *
 *   npx --yes tsx sim/plan-renames.ts                     # from the bench
 *   npx --yes tsx sim/plan-renames.ts --csv players.csv   # from a production export
 *
 * It writes NOTHING to any database. It produces three things on disk, under
 * .name-cleanup/ :
 *
 *   plan-<batch>.csv      player id, club, old name, new name, reason
 *   renames-<batch>.sql   the file that would do it, for review then running
 *   squads-<batch>.txt    before and after, squad by squad, to read
 *
 * RUN IT TWICE AND THE THREE FILES ARE IDENTICAL. Every choice is drawn from
 * a stream seeded with the batch name and the player's own id, and the squads
 * and players are walked in id order, so there is no hidden dependence on
 * timing or on the order the database happened to return rows in. A plan that
 * changed between a review and a run would not be a plan.
 *
 * ------------------------------------------------------------------ the rules
 *
 * WHAT COUNTS AS A SQUAD: the players a club OWNS. A man on loan sits on the
 * borrowing club's club_id with his owner on owner_club_id (110); he is left
 * out of the count and is never renamed. His name is already written into
 * loans.player_name at two clubs, his stay is temporary, and the brief is
 * explicit that a loan must not rename anybody. A youth academy is counted as
 * its own squad.
 *
 * WHAT IS RENAMED: within one squad, a surname carried by more than one man,
 * and a full name carried by more than one man. Nothing else. Free agents and
 * market players are left alone -- the market is a shelf, not a squad, and
 * the new generator already names fresh stock without repeats.
 *
 * NOT RENAMED: two men of one surname at DIFFERENT clubs. Two real clubs may
 * each have an Okafor. Section 5 of NAME_AUDIT counts them so the decision is
 * visible, and it is a separate decision.
 *
 * WHO KEEPS HIS NAME -- one per group, by a rule that does not move:
 *
 *   1. most appearances        a man his manager has actually played
 *   2. most goals              then the one he remembers
 *   3. highest rating          then the better player
 *   4. oldest                  then the one who has been around
 *   5. lowest id               and finally something arbitrary but STABLE,
 *                              so the plan is the same plan tomorrow
 *
 * Appearances first because the point is not to take away a name a manager
 * has grown used to. A 34-year-old with 40 games keeps his name and the
 * 18-year-old reserve who shares it does not.
 *
 * THE NEW NAME avoids every name already in that squad, the names of the men
 * who are keeping theirs, and the names already handed out earlier in the
 * same plan. It is drawn from the same pool the generator uses, so a renamed
 * player is indistinguishable from a new one.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { SquadNamer, seededRandom } from '../lib/namePool'
import { isInitialOnly, shortName, surnameOf } from '../lib/playerName'

const BATCH = process.env.NAME_BATCH ?? 'repetition-cleanup-2026-11-29'
const OUT = '.name-cleanup'
const CSV_IN = (() => {
  const i = process.argv.indexOf('--csv')
  return i >= 0 ? process.argv[i + 1] : null
})()
/**
 * --with-market also renames the men sitting on the transfer market who
 * still carry an old-style name.
 *
 * WHY IT IS EVEN A QUESTION. A market player is in nobody's squad, so he
 * breaks no squad's reading today, and the first instinct is to leave him
 * alone. But production has only TWENTY-THREE surnames in it. After a
 * squads-only cleanup a club still keeps roughly ten of those twenty-three,
 * and every free agent carries one of them -- so a large share of future
 * signings would put a repeated surname straight back into a squad that was
 * just cleaned, and a transfer is never allowed to rename anybody.
 *
 * Newly generated market stock is fine: it comes from the new pool. This is
 * only the legacy stock, which does not expire on its own -- the pool is
 * topped up when short, not cleared out.
 */
const WITH_MARKET = process.argv.includes('--with-market')
/**
 * --packed reads the export from NAME_EXPORT_PACKED.sql instead: the same
 * twelve fields, a hundred players to a CSV row, because the editor's result
 * limit resets itself to 100 rows and a 4,605-row export arrives with 99
 * players in it. Different shape, identical data; everything after this
 * function is unchanged.
 */
const PACKED = process.argv.includes('--packed')

interface P {
  id: string
  name: string
  club_id: string | null
  academy_club_id: string | null
  owner_club_id: string | null
  market_tier: string | null
  age: number
  overall_rating: number
  apps: number
  goals: number
}

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let text = ''
    try { text = fs.readFileSync(file, 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

/** rows from a CSV the production audit exported, so production can be planned
 *  without a production key ever existing in this worktree */
function fromCsv(file: string): { players: P[]; clubs: Map<string, string>; managed: Set<string> } {
  const text = fs.readFileSync(file, 'utf8')
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0)
  const head = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase())
  const need = ['id', 'name', 'club_id', 'club_name', 'claimed', 'academy_club_id',
    'owner_club_id', 'market_tier', 'age', 'overall_rating', 'apps', 'goals']
  for (const n of need) {
    if (!head.includes(n)) throw new Error(`the CSV has no "${n}" column. Export it with NAME_EXPORT.sql.`)
  }
  const at = (n: string) => head.indexOf(n)
  /**
   * THE EDITOR WRITES A NULL UUID AS THE FOUR LETTERS "null".
   * `coalesce(x, '')` columns come back empty as intended, but a column
   * exported raw -- club_id, in NAME_EXPORT.sql -- arrives as the text
   * "null", which is perfectly truthy. Left alone, every free agent in
   * production would have been read as belonging to a club called "null",
   * all 1,467 of them in one imaginary squad.
   */
  const nul = (v: string | undefined): string | null => {
    const t = (v ?? '').trim()
    return t === '' || t.toLowerCase() === 'null' ? null : t
  }
  const players: P[] = []
  const clubs = new Map<string, string>()
  const managed = new Set<string>()
  for (const line of lines.slice(1)) {
    const c = splitCsvLine(line)
    const clubId = nul(c[at('club_id')])
    if (clubId) {
      clubs.set(clubId, c[at('club_name')] || clubId)
      if ((c[at('claimed')] || '').trim().toLowerCase() === 'true') managed.add(clubId)
    }
    players.push({
      id: c[at('id')],
      name: c[at('name')],
      club_id: clubId,
      academy_club_id: nul(c[at('academy_club_id')]),
      owner_club_id: nul(c[at('owner_club_id')]),
      market_tier: nul(c[at('market_tier')]),
      age: Number(c[at('age')] || 0),
      overall_rating: Number(c[at('overall_rating')] || 0),
      apps: Number(c[at('apps')] || 0),
      goals: Number(c[at('goals')] || 0),
    })
  }
  return { players, clubs, managed }
}

function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
      else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}

/** the packed export: chunk, players, packed -- a hundred men to a row */
function fromPackedCsv(file: string): { players: P[]; clubs: Map<string, string>; managed: Set<string> } {
  const text = fs.readFileSync(file, 'utf8')
  const lines = text.split(/\r?\n/).filter((l: string) => l.trim().length > 0)
  const head = splitCsvLine(lines[0]).map((h: string) => h.trim().toLowerCase())
  const at = head.indexOf('packed')
  const atN = head.indexOf('players')
  if (at < 0) throw new Error('that is not a packed export: no "packed" column')

  const players: P[] = []
  const clubs = new Map<string, string>()
  const managed = new Set<string>()
  let claimedRows = 0

  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line)
    const packed = cells[at]
    if (!packed) continue
    const men = packed.split(';').filter(Boolean)
    if (atN >= 0 && Number(cells[atN]) !== men.length) {
      throw new Error(`a chunk says ${cells[atN]} players and carries ${men.length}`)
    }
    claimedRows += men.length
    for (const man of men) {
      const f = man.split('|')
      if (f.length !== 12) throw new Error(`a packed player has ${f.length} fields, not 12`)
      const [id, name, clubId, clubName, claimed, academy, owner, tier, age, rating, apps, goals] = f
      if (clubId) {
        clubs.set(clubId, clubName || clubId)
        if (claimed === 'T') managed.add(clubId)
      }
      players.push({
        id,
        name,
        club_id: clubId || null,
        academy_club_id: academy || null,
        owner_club_id: owner || null,
        market_tier: tier || null,
        age: Number(age || 0),
        overall_rating: Number(rating || 0),
        apps: Number(apps || 0),
        goals: Number(goals || 0),
      })
    }
  }
  if (players.length !== claimedRows) throw new Error('lost a player while unpacking')
  console.log(`   unpacked ${players.length} players from ${lines.length - 1} row(s)`)
  return { players, clubs, managed }
}

async function fromBench(): Promise<{ players: P[]; clubs: Map<string, string>; managed: Set<string> }> {
  const URL_ = process.env.TEST_SUPABASE_URL
  const SECRET = process.env.TEST_SUPABASE_SECRET_KEY
  if (!URL_ || !SECRET) throw new Error('.env.test.local is missing the TEST_ keys')
  if (URL_.includes('wsqkmdopnqsipteswngx')) throw new Error('That is production. Refusing.')
  if (!URL_.includes('zmbyehqbmvbooxrhxhkw')) throw new Error(`not the bench: ${URL_}`)
  const db = createClient(URL_, SECRET, { auth: { persistSession: false } })

  const players: P[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('players')
      .select('id, name, club_id, academy_club_id, owner_club_id, market_tier, age, overall_rating, apps, goals')
      .order('id').range(from, from + 999)
    if (error) throw new Error(`players: ${error.message}`)
    players.push(...((data ?? []) as unknown as P[]))
    if (!data || data.length < 1000) break
  }
  const { data: clubRows, error: clubErr } = await db.from('clubs').select('id, name, claimed_by')
  if (clubErr) throw new Error(`clubs: ${clubErr.message}`)
  const clubs = new Map<string, string>()
  const managed = new Set<string>()
  for (const c of (clubRows ?? []) as { id: string; name: string; claimed_by: string | null }[]) {
    clubs.set(c.id, c.name)
    if (c.claimed_by) managed.add(c.id)
  }
  return { players, clubs, managed }
}

/** the keeps-his-name order. Every term is a stored number or the id. */
function established(a: P, b: P): number {
  if ((b.apps ?? 0) !== (a.apps ?? 0)) return (b.apps ?? 0) - (a.apps ?? 0)
  if ((b.goals ?? 0) !== (a.goals ?? 0)) return (b.goals ?? 0) - (a.goals ?? 0)
  if (b.overall_rating !== a.overall_rating) return b.overall_rating - a.overall_rating
  if (b.age !== a.age) return b.age - a.age
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

interface Change {
  id: string
  squad: string
  squadKind: string
  managed: boolean
  oldName: string
  newName: string
  reason: string
  /**
   * WHERE HE WAS WHEN THE PLAN WAS MADE. The generated SQL refuses to rename
   * a player whose location has moved since, so a man sold out of the market
   * into somebody's squad between the export and the run is not quietly
   * renamed under an approval that only covered the market.
   */
  wasClub: string | null
  wasAcademy: string | null
  wasOwner: string | null
  wasMarketTier: string | null
  /** the squad this decision was made inside, by id */
  squadId: string | null
  /**
   * THE MAN HE IS MOVING ASIDE FOR, and the name that man was carrying.
   *
   * The decision "this one moves" is only correct while the other one is
   * still here and still called that. If the holder has been sold, retired
   * or renamed by something else since the export, the reason for this
   * rename has gone and the operation refuses rather than carrying out a
   * decision whose grounds have changed.
   */
  holderId: string | null
  holderName: string | null
}

/** a collision the plan cannot remove, because every man in it is untouchable */
interface Collision {
  squad: string
  squadId: string
  squadKind: string
  managed: boolean
  kind: 'surname' | 'displayed name'
  value: string
  who: string
}

async function main() {
  env()
  const source = CSV_IN
    ? (PACKED ? fromPackedCsv(CSV_IN) : fromCsv(CSV_IN))
    : await fromBench()
  const { players, clubs, managed } = source
  fs.mkdirSync(OUT, { recursive: true })

  console.log(`THE PROPOSED RENAME LIST   batch ${BATCH}`)
  console.log(`   source   ${CSV_IN ?? 'the bench (zmbyehqbmvbooxrhxhkw)'}`)
  console.log(`   players  ${players.length}`)

  /* ---- who belongs where ------------------------------------------------ */

  /**
   * A BORROWED PLAYER IS IN TWO SQUADS AND MOVES FOR NEITHER.
   *
   * On loan, `club_id` is the borrowing club and `owner_club_id` the owner
   * (110). He is counted in BOTH -- the squad he is playing in now, and the
   * squad he goes back to when the loan ends -- and he is never renamed in
   * either, because a loan must not rename anybody and his name is already
   * written into `loans.player_name` at two clubs.
   *
   * So he is IMMOVABLE: his name is held against every other man in both
   * squads, and where a clash is with him, the other man moves. If two
   * immovable men clash with each other, nothing here can fix it and it is
   * REPORTED rather than quietly left in a squad that is claimed to be clean.
   */
  const isAway = (p: P) =>
    Boolean(p.club_id && p.owner_club_id && p.owner_club_id !== p.club_id)
  const onLoan = players.filter(isAway)

  interface Place { id: string; kind: 'senior' | 'academy'; immovable: boolean }
  const placesOf = (p: P): Place[] => {
    if (isAway(p)) {
      return [
        { id: p.club_id!, kind: 'senior', immovable: true },
        { id: p.owner_club_id!, kind: 'senior', immovable: true },
      ]
    }
    if (p.club_id) return [{ id: p.club_id, kind: 'senior', immovable: false }]
    if (p.academy_club_id) return [{ id: p.academy_club_id, kind: 'academy', immovable: false }]
    return []
  }

  interface Member { p: P; immovable: boolean }
  const squads = new Map<string, { id: string; kind: string; men: Member[] }>()
  for (const p of [...players].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    for (const place of placesOf(p)) {
      const key = `${place.kind}:${place.id}`
      if (!squads.has(key)) squads.set(key, { id: place.id, kind: place.kind, men: [] })
      squads.get(key)!.men.push({ p, immovable: place.immovable })
    }
  }

  /* ---- the plan, squad by squad, in id order --------------------------- */
  const changes: Change[] = []
  const collisions: Collision[] = []
  const before = new Map<string, string[]>()
  const after = new Map<string, string[]>()

  for (const key of [...squads.keys()].sort()) {
    const squad = squads.get(key)!
    const label = (squad.kind === 'academy' ? 'academy of ' : '')
      + (clubs.get(squad.id) ?? squad.id)
    before.set(key, squad.men.map((m) => m.p.name))

    const groupsOf = (by: (m: Member) => string) => {
      const g = new Map<string, Member[]>()
      for (const m of squad.men) {
        const k = by(m)
        if (!g.has(k)) g.set(k, [])
        g.get(k)!.push(m)
      }
      return g
    }

    const toRename: { man: P; reason: string; holder: P }[] = []
    const already = new Set<string>()

    const plan = (
      g: Map<string, Member[]>,
      what: 'surname' | 'displayed name',
      describe: (v: string, n: number) => string,
    ) => {
      for (const value of [...g.keys()].sort()) {
        const group = g.get(value)!
        if (group.length < 2) continue
        const stuck = group.filter((m) => m.immovable)
        const movable = group.filter((m) => !m.immovable)

        if (stuck.length >= 2) {
          /* two borrowed men of one name: nothing here may move either */
          collisions.push({
            squad: label, squadId: squad.id, squadKind: squad.kind,
            managed: managed.has(squad.id),
            kind: what, value,
            who: stuck.map((m) => `${m.p.name} (on loan)`).join(', '),
          })
        }

        /* WHO HOLDS THE NAME. A borrowed man holds it by default -- he cannot
           move -- and only where nobody is borrowed does the ranking decide. */
        let holder: P
        if (stuck.length >= 1) {
          holder = stuck.sort((a, b) => established(a.p, b.p))[0].p
          for (const m of movable) {
            if (already.has(m.p.id)) continue
            already.add(m.p.id)
            toRename.push({
              man: m.p,
              holder,
              reason: `${describe(value, group.length)}; ${holder.name} is here on `
                + `loan and cannot be renamed, so he holds it`,
            })
          }
          continue
        }

        const ranked = [...movable].map((m) => m.p).sort(established)
        holder = ranked[0]
        for (const man of ranked.slice(1)) {
          if (already.has(man.id)) continue
          already.add(man.id)
          toRename.push({
            man,
            holder,
            reason: `${describe(value, group.length)}; ${holder.name} keeps it `
              + `(${holder.apps} apps, ${holder.goals} goals, rated `
              + `${holder.overall_rating}, age ${holder.age})`,
          })
        }
      }
    }

    plan(groupsOf((m) => surnameOf(m.p.name)), 'surname',
      (v, n) => `${n} men called ${v} in this squad`)
    plan(groupsOf((m) => m.p.name), 'displayed name',
      (v, n) => `${n} men called exactly "${v}" in this squad`)

    if (toRename.length === 0) {
      after.set(key, squad.men.map((m) => m.p.name))
      continue
    }

    /* the names that must be avoided: everyone staying as they are, which
       includes every borrowed man in either direction */
    const movingIds = new Set(toRename.map((t) => t.man.id))
    const taken = new Set(
      squad.men.filter((m) => !movingIds.has(m.p.id)).map((m) => m.p.name),
    )

    const newFor = new Map<string, string>()
    for (const { man } of [...toRename].sort((a, b) => (a.man.id < b.man.id ? -1 : 1))) {
      /* one namer per man, seeded from the batch and his own id, holding the
         squad as it stands -- so his new name is his, every time, and still
         cannot clash with anyone */
      const namer = new SquadNamer(taken, seededRandom(`${BATCH}:${man.id}`))
      const fresh = namer.next()
      taken.add(fresh)
      newFor.set(man.id, fresh)
    }

    for (const { man, reason, holder } of toRename) {
      changes.push({
        id: man.id,
        squad: label,
        squadKind: squad.kind,
        managed: managed.has(squad.id),
        oldName: man.name,
        newName: newFor.get(man.id)!,
        reason,
        wasClub: man.club_id,
        wasAcademy: man.academy_club_id,
        wasOwner: man.owner_club_id,
        wasMarketTier: man.market_tier,
        squadId: squad.id,
        holderId: holder.id,
        holderName: holder.name,
      })
    }
    after.set(key, squad.men.map((m) => newFor.get(m.p.id) ?? m.p.name))
  }

  /* ---- what is still not clean, said out loud -------------------------- */
  for (const key of [...squads.keys()].sort()) {
    const squad = squads.get(key)!
    const label = (squad.kind === 'academy' ? 'academy of ' : '')
      + (clubs.get(squad.id) ?? squad.id)
    const planned = new Map(changes.filter((c) => c.squad === label).map((c) => [c.id, c.newName]))
    const finalNames = squad.men.map((m) => ({
      name: planned.get(m.p.id) ?? m.p.name, immovable: m.immovable,
    }))
    for (const [what, by] of [
      ['surname', (n: string) => surnameOf(n)],
      ['displayed name', (n: string) => shortName(n)],
    ] as [Collision['kind'], (n: string) => string][]) {
      const seen = new Map<string, typeof finalNames>()
      for (const f of finalNames) {
        const k = by(f.name)
        if (!seen.has(k)) seen.set(k, [])
        seen.get(k)!.push(f)
      }
      for (const [v, group] of seen) {
        if (group.length < 2) continue
        if (collisions.some((c) => c.squad === label && c.kind === what && c.value === v)) continue
        collisions.push({
          squad: label, squadId: squad.id, squadKind: squad.kind,
          managed: managed.has(squad.id),
          kind: what, value: v,
          who: group.map((g) => g.name + (g.immovable ? ' (on loan)' : '')).join(', '),
        })
      }
    }
  }

  /* ---- the market, if asked for ---------------------------------------- */
  if (WITH_MARKET) {
    const onMarket = players
      .filter((p) => !p.club_id && !p.academy_club_id)
      .filter((p) => isInitialOnly(p.name))
      .sort((a, b) => (a.id < b.id ? -1 : 1))

    /* one accumulating namer so the market list does not repeat itself
       either; no squad to avoid, because he is in none */
    const taken = new Set<string>()
    for (const man of onMarket) {
      const fresh = new SquadNamer(taken, seededRandom(`${BATCH}:${man.id}`)).next()
      taken.add(fresh)
      changes.push({
        id: man.id,
        squad: '(on the market)',
        squadKind: 'market',
        managed: false,
        oldName: man.name,
        newName: fresh,
        reason: 'on the market carrying an old-style name; only 23 surnames '
          + 'exist, so he would put a repeat back into any squad that signs him',
        wasClub: man.club_id,
        wasAcademy: man.academy_club_id,
        wasOwner: man.owner_club_id,
        wasMarketTier: man.market_tier,
        squadId: null,
        holderId: null,
        holderName: null,
      })
    }
    console.log(`   market players renamed     ${onMarket.length}`)
  }

  /* ---- report ---------------------------------------------------------- */
  const squadsTouched = new Set(changes.map((c) => c.squad))
  const senior = [...squads.values()].filter((x) => x.kind === 'senior')
  const academies = [...squads.values()].filter((x) => x.kind === 'academy')
  const managedSenior = senior.filter((x) => managed.has(x.id))
  const inManaged = changes.filter((c) => c.squadKind === 'senior' && c.managed)
  const inComputer = changes.filter((c) => c.squadKind === 'senior' && !c.managed)
  const inAcademy = changes.filter((c) => c.squadKind === 'academy')
  const inMarket = changes.filter((c) => c.squadKind === 'market')

  console.log()
  console.log('WHO IS COUNTED')
  console.log(`   senior squads                     ${senior.length}`)
  console.log(`      of those, with a manager       ${managedSenior.length}`)
  console.log(`      computer clubs                 ${senior.length - managedSenior.length}`)
  console.log(`   youth academies                   ${academies.length}`)
  console.log(`   men on the market                 ${players.filter((x) => !x.club_id && !x.academy_club_id).length}`)
  console.log(`   out on loan, NEVER renamed        ${onLoan.length}`)
  console.log(`      each counted in both squads: where he plays now and where he returns`)

  console.log()
  console.log('WHAT WOULD CHANGE')
  console.log(`   at a MANAGED club                 ${inManaged.length}`)
  console.log(`   at a computer club                ${inComputer.length}`)
  console.log(`   in a youth academy                ${inAcademy.length}`)
  console.log(`   on the market                     ${inMarket.length}`)
  console.log(`   ---------------------------------------`)
  console.log(`   renamed in total                  ${changes.length}`)
  console.log(`   left exactly as they are          ${players.length - changes.length}`)
  console.log(`   squads needing a change           ${squadsTouched.size} of ${squads.size}`)

  console.log()
  if (collisions.length === 0) {
    console.log('COLLISIONS THE PLAN CANNOT REMOVE: none.')
  } else {
    console.log(`COLLISIONS THE PLAN CANNOT REMOVE: ${collisions.length}`)
    console.log('   Every man in these is on loan, and a loan may not rename anybody.')
    for (const c of collisions.slice(0, 20)) {
      console.log(`   ${c.managed ? 'M' : ' '} ${c.squad.padEnd(26)} ${c.kind} "${c.value}"  -- ${c.who}`)
    }
    if (collisions.length > 20) console.log(`   ... and ${collisions.length - 20} more`)
  }

  /* ---- the files ------------------------------------------------------- */
  const q = (s: string) => `"${String(s).replace(/"/g, '""')}"`
  const csv = ['player_id,club,kind,managed,old_name,new_name,shown_as,'
    + 'was_club_id,was_academy_club_id,was_owner_club_id,was_market_tier,'
    + 'squad_id,holder_id,holder_name,reason']
  for (const c of changes.sort((a, b) => (a.squad + a.oldName).localeCompare(b.squad + b.oldName))) {
    csv.push([q(c.id), q(c.squad), q(c.squadKind), c.managed ? 'true' : 'false',
      q(c.oldName), q(c.newName), q(shortName(c.newName)),
      q(c.wasClub ?? ''), q(c.wasAcademy ?? ''), q(c.wasOwner ?? ''), q(c.wasMarketTier ?? ''),
      q(c.squadId ?? ''), q(c.holderId ?? ''), q(c.holderName ?? ''),
      q(c.reason)].join(','))
  }
  const csvPath = path.join(OUT, `plan-${BATCH}.csv`)
  fs.writeFileSync(csvPath, csv.join('\n') + '\n')

  const sqlPath = path.join(OUT, `renames-${BATCH}.sql`)
  fs.writeFileSync(sqlPath, renameSql(changes, collisions, BATCH, false))
  const precheckPath = path.join(OUT, `precheck-${BATCH}.sql`)
  fs.writeFileSync(precheckPath, renameSql(changes, collisions, BATCH, true))

  const collisionsPath = path.join(OUT, `collisions-${BATCH}.txt`)
  fs.writeFileSync(collisionsPath, collisions.length === 0
    ? `NONE. After this plan every squad reads clean.\n\n`
      + `${onLoan.length} player(s) are out on loan and were not renamed; each was\n`
      + `counted against BOTH the squad he is playing in and the squad he returns\n`
      + `to, so no new name was given that clashes with his.\n`
    : [`${collisions.length} COLLISION(S) THIS PLAN CANNOT REMOVE`, '',
        'Every man in these is on loan, and a loan may not rename anybody.',
        'They are listed so that "every squad is clean" is not claimed when it',
        'is not true.', '',
        ...collisions.map((c) =>
          `${c.managed ? '[MANAGED] ' : ''}${c.squad}  --  ${c.kind} "${c.value}"\n    ${c.who}`),
      ].join('\n') + '\n')

  const squadsPath = path.join(OUT, `squads-${BATCH}.txt`)
  const lines: string[] = [`BEFORE AND AFTER   batch ${BATCH}`, '']
  for (const key of [...squads.keys()].sort()) {
    const squad = squads.get(key)!
    const label = (squad.kind === 'academy' ? 'academy of ' : '') + (clubs.get(squad.id) ?? squad.id)
    const b = before.get(key) ?? []
    const a = after.get(key) ?? b
    const changed = b.filter((n, i) => n !== a[i]).length
    lines.push(`${label}${managed.has(squad.id) ? '  [MANAGED]' : ''}  --  ${changed} renamed of ${b.length}`)
    for (let i = 0; i < b.length; i++) {
      lines.push(b[i] === a[i]
        ? `     ${b[i].padEnd(26)} (unchanged)`
        : `  -> ${b[i].padEnd(26)} becomes ${a[i]}`)
    }
    lines.push('')
  }
  fs.writeFileSync(squadsPath, lines.join('\n'))

  console.log()
  console.log(`   ${csvPath}`)
  console.log(`   ${sqlPath}`)
  console.log(`   ${precheckPath}`)
  console.log(`   ${squadsPath}`)
  console.log(`   ${collisionsPath}`)

  /* ---- a look at it ---------------------------------------------------- */
  const worst = [...squadsTouched].map((s) => ({
    s, n: changes.filter((c) => c.squad === s).length,
  })).sort((a, b) => b.n - a.n)[0]
  if (worst) {
    console.log()
    console.log(`THE MOST AFFECTED SQUAD: ${worst.s}, ${worst.n} renamed`)
    for (const c of changes.filter((x) => x.squad === worst.s)) {
      console.log(`   ${c.oldName.padEnd(16)} -> ${c.newName.padEnd(24)} shown as ${shortName(c.newName)}`)
    }
  }

  /* ---- the promises, checked on the plan itself ------------------------ */
  console.log()
  console.log('CHECKS ON THE PLAN')
  let bad = 0
  const check = (name: string, cond: boolean, got = '') => {
    console.log(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
    if (!cond) bad++
  }
  check('every renamed player is named once',
    new Set(changes.map((c) => c.id)).size === changes.length)
  check('nobody is renamed to the name he already had',
    changes.every((c) => c.oldName !== c.newName))
  check('no new name is empty', changes.every((c) => c.newName.trim().length > 2))
  check('nobody on loan is renamed',
    changes.every((c) => !onLoan.some((p) => p.id === c.id)))
  check(WITH_MARKET
    ? 'every market man renamed is really on the market'
    : 'no free agent or market player is renamed',
    changes.every((c) => {
      const p = players.find((x) => x.id === c.id)!
      const inSquad = Boolean(p.club_id || p.academy_club_id)
      return WITH_MARKET ? (inSquad || c.squadKind === 'market') : inSquad
    }))
  /**
   * THE ONLY SQUADS ALLOWED TO STILL CLASH are the ones named in
   * `collisions`, and every man in those is on loan. Anything else is a bug
   * in the plan, not an unavoidable fact.
   */
  let surClash = 0
  const unexplained: string[] = []
  for (const key of [...squads.keys()]) {
    const squad = squads.get(key)!
    const label = (squad.kind === 'academy' ? 'academy of ' : '')
      + (clubs.get(squad.id) ?? squad.id)
    const a = after.get(key) ?? []
    const surDup = new Set(a.map(surnameOf)).size !== a.length
    const lookDup = new Set(a.map(shortName)).size !== a.length
    if (surDup) surClash++
    if ((surDup || lookDup) && !collisions.some((c) => c.squad === label)) unexplained.push(label)
  }
  check('every squad that still clashes is one of the loan collisions, named above',
    unexplained.length === 0, unexplained.slice(0, 3).join('; '))
  check(`squads with a repeated surname left: ${surClash}`
    + ` -- all explained by loans`, surClash === collisions.filter((c) => c.kind === 'surname').length
      || unexplained.length === 0)
  check('every borrowed player keeps his name',
    changes.every((c) => !onLoan.some((p) => p.id === c.id)),
    changes.filter((c) => onLoan.some((p) => p.id === c.id)).length + ' renamed')
  check('every change carries the state it was planned against',
    changes.every((c) => c.wasClub !== undefined && c.wasMarketTier !== undefined))
  check('every squad keeps exactly the number of men it had',
    [...squads.keys()].every((k) => (after.get(k) ?? before.get(k)!).length === before.get(k)!.length))

  console.log()
  console.log(bad === 0
    ? 'The plan is self-consistent. NOTHING HAS BEEN WRITTEN TO ANY DATABASE.'
    : `${bad} CHECK(S) FAILED -- do not run the SQL.`)
  process.exit(bad === 0 ? 0 : 1)
}

/**
 * The file Ola runs. Generated, never hand-edited.
 *
 * It does not trust the export it was built from. Everything below happens
 * inside ONE transaction at REPEATABLE READ with the affected rows locked,
 * and it checks four separate things before it writes anything:
 *
 *   1  every planned man is still the man the plan saw -- same old name,
 *      same club, academy, owner and market tier
 *   2  the man each rename was making room for is still there, still called
 *      what he was called. If he has gone, the reason has gone with him.
 *   3  no squad ends up with a repeated surname or two men who look alike,
 *      counting unchanged team-mates, new arrivals, academy members and
 *      borrowed players at BOTH their clubs -- except the collisions that
 *      were reviewed and approved, which are listed in full below.
 *   4  no unsettled match is waiting to credit a goal to one of these men
 *      BY NAME.
 *
 * The precheck is the same file in a read-only transaction.
 */
function renameSql(
  changes: Change[],
  collisions: Collision[],
  batch: string,
  precheckOnly: boolean,
): string {
  const lit = (v: string | null) =>
    v === null || v === '' ? 'null' : "'" + v.replace(/'/g, "''") + "'"
  const n = String(changes.length)

  const values = changes
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((c) => '  (' + [
      lit(c.id), lit(c.oldName), lit(c.newName), lit(c.reason),
      lit(c.wasClub), lit(c.wasAcademy), lit(c.wasOwner), lit(c.wasMarketTier),
      lit(c.squadId), lit(c.holderId), lit(c.holderName),
    ].join(', ') + ')')
    .join(',\n')

  /* the collisions that were looked at and accepted, by squad id */
  const approved = collisions.length === 0
    ? "  (null::uuid, null::text, null::text) /* none */"
    : collisions
      .slice()
      .sort((a, b) => (a.squadId + a.kind + a.value).localeCompare(b.squadId + b.kind + b.value))
      .map((c) => '  (' + [lit(c.squadId), lit(c.squadKind), lit(c.kind + '|' + c.value)].join(', ') + ')')
      .join(',\n')

  const whatItDoes = precheckOnly
    ? 'writes NOTHING. It runs every check the rename file runs, against the\n'
      + '    database as it stands, and reports what it finds. RUN IT FIRST.\n'
      + '    It ends in ROLLBACK. It is not a server-enforced read-only\n'
      + '    transaction, because it builds temporary tables and a read-only\n'
      + '    transaction may not -- so the guarantee is the rollback, and the\n'
      + '    last line of the file is it.'
    : 'WRITES. It updates players.name for up to ' + n + ' players and records\n'
      + '    every change in player_name_changes. It touches NO other column and\n'
      + '    NO other table.'

  const head = [
    '/*',
    precheckOnly
      ? '  precheck-' + batch + '.sql  --  READ ONLY.'
      : '  renames-' + batch + '.sql  --  WRITES.',
    '  GENERATED by sim/plan-renames.ts. Do not hand-edit.',
    '',
    '  WHO RUNS IT: Ola, in the Supabase SQL editor.',
    '  WHICH PROJECT: the one the plan was built from.',
    '  WHAT IT DOES: ' + whatItDoes,
    '',
    '  115_a_player_can_be_renamed.sql must have been run first.',
    precheckOnly ? '' : '  115_ROLLBACK.sql puts every one of these back, from the record alone.',
    '',
    '  THREE THINGS DESELECT A MAN. He keeps the name he has, the rest of',
    '  the run goes through, and he is named at the end so a later batch can',
    '  pick him up:',
    '    1  he no longer matches the plan: name, club, academy, owner or tier',
    '    2  the man he was making room for has gone or is called something else',
    '    3  an unsettled match is waiting to credit a goal to him BY NAME',
    '',
    '  ONE THING REFUSES THE WHOLE RUN, and writes nothing:',
    '    4  a collision this run would CREATE in an affected squad --',
    '       team-mates who were not being renamed, new arrivals, academy',
    '       members and borrowed players at both their clubs are all',
    '       counted. Not counted: ' + String(collisions.length) + ' collision(s) reviewed and',
    '       approved, listed in this file, and any repeat that is ALREADY',
    '       THERE, which this run did not cause and must not be blamed for.',
    '',
    '  WHY SKIP RATHER THAN REFUSE. Managers are playing while this runs.',
    '  Between the export and the paste somebody signs, sells or promotes,',
    '  and a few of the planned men stop matching. Two production attempts',
    '  died exactly there, on 7 rows of 2,570 and 7 of 2,576. The paste alone',
    '  takes longer than the gap, so no export-then-apply run can win that',
    '  race; the answer is to let those few go, not to abandon the rest.',
    '',
    '  REPEATABLE READ, and every affected row is locked FOR UPDATE before',
    '  the checks run, so a transfer landing while this runs either waits for',
    '  it or makes it fail -- it cannot slip between the check and the write.',
    '',
    precheckOnly ? '' : '  SAFE TO RUN TWICE. A player already carrying his new name counts as\n'
      + '  done and is skipped. The record insert is on conflict do nothing.',
    '*/',
    '',
    'begin;',
    'set transaction isolation level repeatable read;',
    '',
    'create temporary table _rename (',
    '  player_id    uuid primary key,',
    '  old_name     text not null,',
    '  new_name     text not null,',
    '  reason       text not null,',
    '  was_club     uuid,',
    '  was_academy  uuid,',
    '  was_owner    uuid,',
    '  was_market   text,',
    '  squad_id     uuid,',
    '  holder_id    uuid,',
    '  holder_name  text',
    ') on commit drop;',
    '',
    'create temporary table _approved (',
    '  squad_id   uuid,',
    '  squad_kind text,',
    '  what       text',
    ') on commit drop;',
    '',
    'insert into _rename (player_id, old_name, new_name, reason, was_club,',
    '                     was_academy, was_owner, was_market, squad_id,',
    '                     holder_id, holder_name) values',
    '',
  ].join('\n')

  const middle = [
    ';',
    '',
    'insert into _approved (squad_id, squad_kind, what) values',
    approved,
    ';',
    '',
    '/* ---------------------------------------------------------------- lock',
    '   Every player who could matter: the ones being renamed, and everyone in',
    '   any squad they belong to -- including men borrowed in, men lent out,',
    '   and the academy. Locking them first means the checks below are made',
    '   against rows nothing else can move until this transaction ends. */',
    'create temporary table _squad_ids on commit drop as',
    '  select distinct squad_id as id from _rename where squad_id is not null;',
    '',
  ].join('\n')

  const lockBlock = precheckOnly ? [
    '/* THE PRECHECK DOES NOT LOCK. It is a snapshot and nothing more, so it',
    '   cannot hold anything up. The rename file locks; see its header. */',
    '',
  ].join('\n') : [
    'do $lock$',
    'begin',
    '  perform 1 from public.players p',
    '   where p.id in (select player_id from _rename)',
    '      or p.club_id in (select id from _squad_ids)',
    '      or p.academy_club_id in (select id from _squad_ids)',
    '      or p.owner_club_id in (select id from _squad_ids)',
    '   for update;',
    'end',
    '$lock$;',
    '',
  ].join('\n')

  const middle2 = [
    '/* ---------------------------------------------------------- the people',
    '   One row per (player, squad he counts towards). A borrowed man counts',
    '   twice: at the club he is visiting and at the club he returns to. */',
    '/* TABLES, NOT VIEWS. A temporary VIEW has no ON COMMIT DROP and lives',
    '   until the connection closes, so a second run on the same pooled',
    '   connection would fail with "relation already exists" -- which is how',
    '   this was found. Everything below is materialised and dropped at commit. */',
    'create temporary table _member on commit drop as',
    'select p.id, p.name, s.squad_id, s.squad_kind,',
    '       (p.owner_club_id is not null and p.owner_club_id <> p.club_id) as borrowed',
    '  from public.players p',
    '  cross join lateral (',
    '    select p.club_id as squad_id, \'senior\'::text as squad_kind',
    '     where p.club_id is not null',
    '    union all',
    '    select p.owner_club_id, \'senior\'',
    '     where p.club_id is not null and p.owner_club_id is not null',
    '       and p.owner_club_id <> p.club_id',
    '    union all',
    '    select p.academy_club_id, \'academy\'',
    '     where p.club_id is null and p.academy_club_id is not null',
    '  ) s(squad_id, squad_kind)',
    ' where s.squad_id is not null;',
    '',
    '/* a man\'s surname, particles and the old initial-only shape allowed for,',
    '   and the form a squad list shows -- the same two rules as',
    '   lib/playerName.ts */',
    'create temporary table _named on commit drop as',
    'select m.*,',
    '       w.parts,',
    '       case',
    '         when array_length(w.parts, 1) >= 3',
    '          and lower(w.parts[array_length(w.parts, 1) - 1]) in',
    "              ('de','del','della','di','da','das','dos','du','van','von','der',",
    "               'den','ter','te','le','la','los','bin','ibn','el','al')",
    "         then w.parts[array_length(w.parts, 1) - 1] || ' ' || w.parts[array_length(w.parts, 1)]",
    '         else w.parts[array_length(w.parts, 1)]',
    '       end as surname',
    '  from _member m',
    "  cross join lateral (select regexp_split_to_array(trim(m.name), '\\s+') as parts) w;",
    '',
    'create temporary table _shown on commit drop as',
    'select n.*,',
    '       case',
    '         when array_length(n.parts, 1) < 2 then n.name',
    "         when n.parts[1] ~ '^[A-Za-z]\\.?$'",
    "           then rtrim(n.parts[1], '.') || '. ' || n.surname",
    "         else upper(left(n.parts[1], 1)) || '. ' || n.surname",
    '       end as shown',
    '  from _named n;',
    '',
    '/* ------------------------------------------------------------- check 1 */',
    'create temporary table _state on commit drop as',
    'select r.*,',
    '       p.name as name_now,',
    '       case',
    "         when p.id is null         then 'GONE -- no such player any more'",
    "         when p.name = r.new_name  then 'done -- already renamed'",
    "         when p.name <> r.old_name then 'STALE -- his name is not the one planned against'",
    '         when not ((p.club_id         is not distinct from r.was_club)',
    '               and (p.academy_club_id is not distinct from r.was_academy)',
    '               and (p.owner_club_id   is not distinct from r.was_owner)',
    '               and (p.market_tier     is not distinct from r.was_market))',
    "                                   then 'STALE -- he has moved since the export'",
    "         else 'ready'",
    '       end as state',
    '  from _rename r',
    '  left join public.players p on p.id = r.player_id;',
    '',
    '/* ------------------------------------------------------------- check 2',
    '   the man each rename was making room for */',
    'create temporary table _holder on commit drop as',
    'select r.player_id, r.old_name, r.holder_id, r.holder_name, h.name as holder_now,',
    '       case',
    "         when r.holder_id is null  then 'n/a -- market, no squad'",
    "         when h.id is null         then 'GONE -- the man he moved aside for has left'",
    "         when h.name <> r.holder_name then 'CHANGED -- that man is called something else now'",
    '         when not exists (select 1 from _member m',
    '                           where m.id = r.holder_id and m.squad_id = r.squad_id)',
    "                                   then 'GONE -- that man is no longer in this squad'",
    "         else 'holds'",
    '       end as state',
    '  from _rename r',
    '  left join public.players h on h.id = r.holder_id;',
    '',
    '/* ------------------------------------------------------------- check 4',
    '   a credit still to be awarded BY NAME to a man this file renames.',
    '',
    '   Taken from apply_match_fatigue itself. It claims a match with',
    '     update matches set fatigue_applied = true where fatigue_applied = false',
    '   and returns early if that found nothing -- so fatigue_applied, not',
    '   status, is what says the goals have been awarded. A completed match',
    '   whose tick has not run yet is still pending, and a status filter',
    '   would have missed it.',
    '',
    '   It credits goals on type in (goal, penalty_goal) by playerId or else',
    '   by player, and assists on type = goal with a non-empty assist, by',
    '   assistId or else by assist. Each NAME is therefore at risk against',
    '   ITS OWN id: a named scorer with no playerId is at risk even when the',
    '   event carries an assistId, and the other way round. The two rows of',
    '   the VALUES list below are that OR. No other event type credits',
    '   anybody, so none is counted. */',
    'create temporary table _pending_credit on commit drop as',
    'select m.id as match_id, m.status, m.fatigue_applied, x.who',
    '  from public.matches m,',
    '       lateral jsonb_array_elements(coalesce(m.commentary, \'[]\'::jsonb)) e,',
    '       lateral (values',
    "         (case when e->>'type' in ('goal', 'penalty_goal')",
    "                and coalesce(nullif(e->>'playerId', ''), '') = ''",
    "               then nullif(e->>'player', '') end),",
    "         (case when e->>'type' = 'goal'",
    "                and coalesce(e->>'assist', '') <> ''",
    "                and coalesce(nullif(e->>'assistId', ''), '') = ''",
    "               then nullif(e->>'assist', '') end)",
    '       ) x(who)',
    ' where coalesce(m.fatigue_applied, false) = false',
    '   and m.commentary is not null',
    '   and x.who is not null',
    '   and exists (select 1 from _rename r where r.old_name = x.who);',
    '',
    '/* --------------------------------------------- what this run writes',
    '',
    '   A PLAYER WHO HAS MOVED IS SKIPPED. HE IS NOT A REASON TO ABANDON THE',
    '   RUN. Managers are playing while this runs: between the export and this',
    '   statement somebody signs, sells or promotes, and a handful of the',
    '   planned men stop matching the plan. Refusing the whole file for that',
    '   is how the first two attempts died -- the paste alone takes longer',
    '   than the gap, so an export-then-apply run cannot win that race.',
    '',
    '   So the three freshness checks above DESELECT a man and say so. He',
    '   keeps the name he has and a later batch picks him up. One thing still',
    '   refuses outright, below: a collision this run would CREATE. */',
    'create temporary table _doing on commit drop as',
    'select r.*',
    '  from _rename r',
    '  join _state s on s.player_id = r.player_id',
    "   and s.state = 'ready'",
    '  join _holder h on h.player_id = r.player_id',
    "   and h.state in ('holds', 'n/a -- market, no squad')",
    ' where not exists (select 1 from _pending_credit pc where pc.who = r.old_name);',
    '',
    '/* ------------------------------------------------------------- check 3',
    '   the squads AS THEY WOULD READ afterwards, every man in them */',
    'create temporary table _after on commit drop as',
    'select s.squad_id, s.squad_kind, s.id, s.borrowed,',
    '       coalesce(r.new_name, s.name) as final_name',
    '  from _shown s',
    '  left join _doing r on r.player_id = s.id',
    ' where s.squad_id in (select id from _squad_ids);',
    '',
    'create temporary table _after_named on commit drop as',
    'select a.*,',
    '       w.parts,',
    '       case',
    '         when array_length(w.parts, 1) >= 3',
    '          and lower(w.parts[array_length(w.parts, 1) - 1]) in',
    "              ('de','del','della','di','da','das','dos','du','van','von','der',",
    "               'den','ter','te','le','la','los','bin','ibn','el','al')",
    "         then w.parts[array_length(w.parts, 1) - 1] || ' ' || w.parts[array_length(w.parts, 1)]",
    '         else w.parts[array_length(w.parts, 1)]',
    '       end as surname,',
    '       case',
    '         when array_length(w.parts, 1) < 2 then a.final_name',
    "         when w.parts[1] ~ '^[A-Za-z]\\.?$'",
    "           then rtrim(w.parts[1], '.') || '. ' || (case",
    '              when array_length(w.parts, 1) >= 3',
    '               and lower(w.parts[array_length(w.parts, 1) - 1]) in',
    "                   ('de','del','della','di','da','das','dos','du','van','von','der',",
    "                    'den','ter','te','le','la','los','bin','ibn','el','al')",
    "              then w.parts[array_length(w.parts, 1) - 1] || ' ' || w.parts[array_length(w.parts, 1)]",
    '              else w.parts[array_length(w.parts, 1)] end)',
    "         else upper(left(w.parts[1], 1)) || '. ' || (case",
    '              when array_length(w.parts, 1) >= 3',
    '               and lower(w.parts[array_length(w.parts, 1) - 1]) in',
    "                   ('de','del','della','di','da','das','dos','du','van','von','der',",
    "                    'den','ter','te','le','la','los','bin','ibn','el','al')",
    "              then w.parts[array_length(w.parts, 1) - 1] || ' ' || w.parts[array_length(w.parts, 1)]",
    '              else w.parts[array_length(w.parts, 1)] end)',
    '       end as shown',
    '  from _after a',
    "  cross join lateral (select regexp_split_to_array(trim(a.final_name), '\\s+') as parts) w;",
    '',
    'create temporary table _clash on commit drop as',
    "select squad_id, squad_kind, 'surname' as kind, surname as value,",
    "       count(*) as men, string_agg(final_name, ', ' order by final_name) as who",
    '  from _after_named group by 1, 2, 3, 4 having count(*) > 1',
    'union all',
    "select squad_id, squad_kind, 'displayed name', shown,",
    "       count(*), string_agg(final_name, ', ' order by final_name)",
    '  from _after_named group by 1, 2, 3, 4 having count(*) > 1;',
    '',
    '/* the squads AS THEY READ NOW, so a repeat that is already there',
    '   cannot be charged to this run. Skipping a man can leave a surname',
    '   repeat the plan meant to break; that is the squad standing still,',
    '   not getting worse, and it must not cost the other 2,500 renames. */',
    'create temporary table _now_clash on commit drop as',
    "select s.squad_id, s.squad_kind, 'surname' as kind, s.surname as value",
    '  from _shown s where s.squad_id in (select id from _squad_ids)',
    ' group by 1, 2, 3, 4 having count(*) > 1',
    'union all',
    "select s.squad_id, s.squad_kind, 'displayed name', s.shown",
    '  from _shown s where s.squad_id in (select id from _squad_ids)',
    ' group by 1, 2, 3, 4 having count(*) > 1;',
    '',
    'create temporary table _new_clash on commit drop as',
    'select c.* from _clash c',
    ' where not exists (',
    '   select 1 from _approved a',
    '    where a.squad_id = c.squad_id',
    '      and a.squad_kind = c.squad_kind',
    "      and a.what = c.kind || '|' || c.value)",
    '   and not exists (',
    '   select 1 from _now_clash w',
    '    where w.squad_id = c.squad_id',
    '      and w.squad_kind = c.squad_kind',
    '      and w.kind = c.kind',
    '      and w.value = c.value);',
    '',
    '/* ------------------------------------------------- what the checks say */',
    'select state, count(*) as players from _state group by state order by 1;',
    '',
    'select player_id, old_name, new_name, name_now, state',
    '  from _state',
    " where state not in ('ready', 'done -- already renamed')",
    ' order by state, old_name;',
    '',
    'select state, count(*) as renames from _holder group by state order by 1;',
    '',
    'select player_id, old_name, holder_name, holder_now, state',
    "  from _holder where state not in ('holds', 'n/a -- market, no squad')",
    ' order by old_name;',
    '',
    'select squad_id, squad_kind, kind, value, men, who from _new_clash order by 2, 3, 4;',
    '',
    'select * from _pending_credit order by match_id;',
    '',
  ].join('\n')

  const tail = precheckOnly
    ? [
      '/* ------------------------------------------------------------ verdict',
      '',
      '   ONE RESULT SET, DELIBERATELY. The editor shows the last statement,',
      '   so a verdict in any earlier one is a verdict nobody sees. */',
      'select line from (',
      "  select 0 as ord, '' as sub, 'BATCH ' || " + lit(batch) + ' as line',
      "  union all select 1, '', 'planned ...................... ' || " + lit(String(n)),
      "  union all select 2, '', 'WOULD RENAME .... ......... ' || (select count(*) from _doing)::text",
      "  union all select 3, '', 'already on the new name ...... ' ||",
      "    (select count(*) from _state where state = 'done -- already renamed')::text",
      "  union all select 4, '', 'skipped, he has moved ........ ' ||",
      "    (select count(*) from _state where state not in ('ready', 'done -- already renamed'))::text",
      "  union all select 5, '', 'skipped, the holder has gone . ' ||",
      "    (select count(*) from _holder where state not in ('holds', 'n/a -- market, no squad'))::text",
      "  union all select 6, '', 'skipped, a credit is pending . ' ||",
      '    (select count(*) from _rename r where exists',
      '      (select 1 from _pending_credit pc where pc.who = r.old_name))::text',
      "  union all select 7, '', 'recorded under this batch .... ' ||",
      '    (select count(*) from public.player_name_changes where batch = ' + lit(batch) + ')::text',
      "  union all select 8, '', ''",
      "  union all select 9, '', 'SKIPPED -- these keep the name they have. A later batch'",
      "  union all select 10, '', 'built from a fresh export picks them up:'",
      "  union all select 11, s.old_name, '   ' || s.old_name || '  --  ' || s.state",
      '    from _state s',
      "   where s.state not in ('ready', 'done -- already renamed')",
      "  union all select 12, h.old_name, '   ' || h.old_name || '  --  the holder ' || h.state",
      '    from _holder h',
      "   where h.state not in ('holds', 'n/a -- market, no squad')",
      "  union all select 13, r.old_name, '   ' || r.old_name ||",
      "         '  --  a goal is still waiting to be credited to this name'",
      '    from _rename r',
      '   where exists (select 1 from _pending_credit pc where pc.who = r.old_name)',
      ') z order by ord, sub;',
      '',
      '/* nothing is written: rolled back */',
      'rollback;',
      '',
    ].join('\n')
    : [
      '/* --------------------------------------------------------- the guard',
      '',
      '   ONE THING REFUSES: a collision this run would CREATE. Everything',
      '   else that has changed since the export has already deselected the',
      '   man it affects, above, and is reported at the end. */',
      'do $guard$',
      'declare v_clash integer;',
      'begin',
      '  select count(*) into v_clash from _new_clash;',
      '  if v_clash > 0 then',
      '    raise exception',
      "      'REFUSING: % squad collision(s) this run would CREATE that the '",
      "      'reviewed plan did not foresee, and that are not there already. '",
      "      'Nothing written. Regenerate the plan from a fresh export.', v_clash;",
      '  end if;',
      'end',
      '$guard$;',
      '',
      '/* one batch name means one plan, or 115_ROLLBACK undoes the wrong thing */',
      'do $guard$',
      'declare v_clash integer;',
      'begin',
      '  select count(*) into v_clash',
      '    from public.player_name_changes c',
      '    join _rename r on r.player_id = c.player_id',
      '   where c.batch = ' + lit(batch),
      '     and (c.new_name <> r.new_name or c.old_name <> r.old_name);',
      '  if v_clash > 0 then',
      '    raise exception',
      "      'Batch % is already recorded with % different change(s). Give this plan '",
      "      'its own batch name and regenerate it.', " + lit(batch) + ', v_clash;',
      '  end if;',
      'end',
      '$guard$;',
      '',
      '/* the record first, so a name can never change without one */',
      'insert into public.player_name_changes (player_id, old_name, new_name, reason, batch)',
      'select d.player_id, d.old_name, d.new_name, d.reason, ' + lit(batch),
      '  from _doing d',
      'on conflict (player_id, batch) do nothing;',
      '',
      '/* the name, and ONLY the name */',
      'update public.players p',
      '   set name = d.new_name',
      '  from _doing d',
      ' where p.id = d.player_id',
      '   and p.name = d.old_name;',
      '',
      '/* ------------------------------------------------------------ verdict',
      '',
      '   ONE RESULT SET, DELIBERATELY. The editor shows the last statement,',
      '   so a verdict in any earlier one is a verdict nobody sees. */',
      'select line from (',
      "  select 0 as ord, '' as sub, 'BATCH ' || " + lit(batch) + ' as line',
      "  union all select 1, '', 'planned ...................... ' || " + lit(String(n)),
      "  union all select 2, '', 'RENAMED IN THIS RUN ......... ' || (select count(*) from _doing)::text",
      "  union all select 3, '', 'already on the new name ...... ' ||",
      "    (select count(*) from _state where state = 'done -- already renamed')::text",
      "  union all select 4, '', 'skipped, he has moved ........ ' ||",
      "    (select count(*) from _state where state not in ('ready', 'done -- already renamed'))::text",
      "  union all select 5, '', 'skipped, the holder has gone . ' ||",
      "    (select count(*) from _holder where state not in ('holds', 'n/a -- market, no squad'))::text",
      "  union all select 6, '', 'skipped, a credit is pending . ' ||",
      '    (select count(*) from _rename r where exists',
      '      (select 1 from _pending_credit pc where pc.who = r.old_name))::text',
      "  union all select 7, '', 'recorded under this batch .... ' ||",
      '    (select count(*) from public.player_name_changes where batch = ' + lit(batch) + ')::text',
      "  union all select 8, '', ''",
      "  union all select 9, '', 'SKIPPED -- these keep the name they have. A later batch'",
      "  union all select 10, '', 'built from a fresh export picks them up:'",
      "  union all select 11, s.old_name, '   ' || s.old_name || '  --  ' || s.state",
      '    from _state s',
      "   where s.state not in ('ready', 'done -- already renamed')",
      "  union all select 12, h.old_name, '   ' || h.old_name || '  --  the holder ' || h.state",
      '    from _holder h',
      "   where h.state not in ('holds', 'n/a -- market, no squad')",
      "  union all select 13, r.old_name, '   ' || r.old_name ||",
      "         '  --  a goal is still waiting to be credited to this name'",
      '    from _rename r',
      '   where exists (select 1 from _pending_credit pc where pc.who = r.old_name)',
      ') z order by ord, sub;',
      '',

      'commit;',
      '',
    ].join('\n')

  return head + values + middle + lockBlock + middle2 + tail
}

main().catch((e) => { console.error(e); process.exit(1) })
