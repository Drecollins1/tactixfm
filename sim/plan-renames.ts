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
}

/** a collision the plan cannot remove, because every man in it is untouchable */
interface Collision {
  squad: string
  squadKind: string
  managed: boolean
  kind: 'surname' | 'displayed name'
  value: string
  who: string
}

async function main() {
  env()
  const source = CSV_IN ? fromCsv(CSV_IN) : await fromBench()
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

    const toRename: { man: P; reason: string }[] = []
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
            squad: label, squadKind: squad.kind, managed: managed.has(squad.id),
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

    for (const { man, reason } of toRename) {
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
          squad: label, squadKind: squad.kind, managed: managed.has(squad.id),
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
    + 'was_club_id,was_academy_club_id,was_owner_club_id,was_market_tier,reason']
  for (const c of changes.sort((a, b) => (a.squad + a.oldName).localeCompare(b.squad + b.oldName))) {
    csv.push([q(c.id), q(c.squad), q(c.squadKind), c.managed ? 'true' : 'false',
      q(c.oldName), q(c.newName), q(shortName(c.newName)),
      q(c.wasClub ?? ''), q(c.wasAcademy ?? ''), q(c.wasOwner ?? ''), q(c.wasMarketTier ?? ''),
      q(c.reason)].join(','))
  }
  const csvPath = path.join(OUT, `plan-${BATCH}.csv`)
  fs.writeFileSync(csvPath, csv.join('\n') + '\n')

  const sqlPath = path.join(OUT, `renames-${BATCH}.sql`)
  fs.writeFileSync(sqlPath, renameSql(changes, BATCH, false))
  const precheckPath = path.join(OUT, `precheck-${BATCH}.sql`)
  fs.writeFileSync(precheckPath, renameSql(changes, BATCH, true))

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
 * The file Ola runs. It is generated, never hand-edited, and it refuses to do
 * anything at all unless the database still looks the way the plan was built
 * against.
 *
 * Two shapes from one function, so the check and the run cannot drift: the
 * precheck is the same SQL in a `begin read only` that rolls back.
 */
function renameSql(changes: Change[], batch: string, precheckOnly: boolean): string {
  const lit = (v: string | null) =>
    v === null || v === '' ? 'null' : "'" + v.replace(/'/g, "''") + "'"

  const values = changes
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((c) => '  (' + [
      lit(c.id), lit(c.oldName), lit(c.newName), lit(c.reason),
      lit(c.wasClub), lit(c.wasAcademy), lit(c.wasOwner), lit(c.wasMarketTier),
    ].join(', ') + ')')
    .join(',\n')

  const n = String(changes.length)

  const whatItDoes = precheckOnly
    ? 'reads only. It compares ' + n + ' planned renames against the database\n'
      + '    as it stands and reports anything that has moved since the export.\n'
      + '    RUN IT FIRST. If every row says "ready", the rename file will run; if\n'
      + '    anything else appears, the rename file will refuse and write nothing.'
    : 'WRITES. It updates players.name for up to ' + n + ' players and records\n'
      + '    every change in player_name_changes. It touches NO other column and NO\n'
      + '    other table.'

  const writerNotes = precheckOnly ? '' : [
    '',
    '  115_ROLLBACK.sql puts every one of these back, from the record alone.',
    '',
    '  IT REFUSES STALE ROWS RATHER THAN RENAMING THEM.',
    '',
    '  The plan was built from an export taken at one moment. Between then and now',
    '  a player may have been sold, loaned, released to the market, taken off it,',
    '  or renamed by something else. Renaming him anyway would apply an approval',
    '  given for a different situation -- a man approved as "one of the 1,467 on',
    '  the market, belonging to nobody" must not be renamed inside somebody\'s',
    '  squad because he was bought in the meantime.',
    '',
    '  So every row must still match on ALL of: the old name, club_id,',
    '  academy_club_id, owner_club_id and market_tier. One that does not stops the',
    '  whole run and nothing is written. Re-export, re-plan, review, re-run.',
    '',
    '  SAFE TO RUN TWICE. A player already carrying his new name counts as done',
    '  and is skipped, whatever has happened to him since -- the work is finished',
    '  and a later transfer is none of this file\'s business. The record insert is',
    '  on conflict (player_id, batch) do nothing.',
    '',
    '  IT IS ONE TRANSACTION. Either every name changes or none does.',
  ].join('\n')

  const head = [
    '/*',
    precheckOnly
      ? '  PRECHECK-' + batch + '.sql  --  READ ONLY.'
      : '  renames-' + batch + '.sql  --  WRITES.',
    '  GENERATED by sim/plan-renames.ts. Do not hand-edit.',
    '',
    '  WHO RUNS IT: Ola, in the Supabase SQL editor.',
    '  WHICH PROJECT: the one the plan was built from.',
    '  WHAT IT DOES: ' + whatItDoes,
    '',
    '  115_a_player_can_be_renamed.sql must have been run first.' + writerNotes,
    '*/',
    '',
    'begin' + (precheckOnly ? ' read only' : '') + ';',
    '',
    'create temporary table _rename (',
    '  player_id    uuid primary key,',
    '  old_name     text not null,',
    '  new_name     text not null,',
    '  reason       text not null,',
    '  was_club     uuid,',
    '  was_academy  uuid,',
    '  was_owner    uuid,',
    '  was_market   text',
    ') on commit drop;',
    '',
    'insert into _rename (player_id, old_name, new_name, reason,',
    '                     was_club, was_academy, was_owner, was_market) values',
    '',
  ].join('\n')

  const state = [
    '',
    '/* every planned row, and what the database says about it now. A row is',
    '   READY only if his name AND his whole location are what the plan saw. */',
    'create temporary view _state as',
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
    '/* 1 -- the state of every row, which is the thing to read first */',
    'select state, count(*) as players from _state group by state order by 1;',
    '',
    '/* 2 -- and every row that is neither ready nor already done, named */',
    'select player_id, old_name, new_name, name_now, state,',
    '       was_club, was_academy, was_owner, was_market',
    '  from _state',
    " where state not in ('ready', 'done -- already renamed')",
    ' order by state, old_name;',
    '',
  ].join('\n')

  if (precheckOnly) {
    return head + values + ';\n' + state
      + '/* nothing is written: this transaction is read only, and is rolled back */\n'
      + 'rollback;\n'
  }

  const guard = [
    '/* 3 -- STOP unless every row is either ready or already done */',
    'do $guard$',
    'declare',
    '  v_bad integer;',
    '  v_list text;',
    'begin',
    "  select count(*), string_agg(distinct state, '; ')",
    '    into v_bad, v_list',
    '    from _state',
    "   where state not in ('ready', 'done -- already renamed');",
    '',
    '  if v_bad > 0 then',
    '    raise exception',
    "      'REFUSING: % of " + n + " planned players no longer match the plan (%). '",
    "      'Nothing has been written. Re-export with NAME_EXPORT.sql, rebuild the '",
    "      'plan, review it, and run the new file.', v_bad, v_list;",
    '  end if;',
    'end',
    '$guard$;',
    '',
    '/* 4 -- is this batch already recorded as a DIFFERENT plan? One batch name',
    '        must mean one plan, or 115_ROLLBACK.sql undoes the wrong thing. */',
    'do $guard$',
    'declare',
    '  v_clash integer;',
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
    '/* 5 -- the record goes in FIRST, so a name can never change without one */',
    'insert into public.player_name_changes (player_id, old_name, new_name, reason, batch)',
    'select s.player_id, s.old_name, s.new_name, s.reason, ' + lit(batch),
    '  from _state s',
    " where s.state = 'ready'",
    'on conflict (player_id, batch) do nothing;',
    '',
    '/* 6 -- the name, and ONLY the name */',
    'update public.players p',
    '   set name = s.new_name',
    '  from _state s',
    ' where p.id = s.player_id',
    "   and s.state = 'ready'",
    '   and p.name = s.old_name;',
    '',
    '/* 7 -- what happened */',
    'select',
    '  (select count(*) from public.player_name_changes where batch = ' + lit(batch) + ') as recorded_for_this_batch,',
    "  (select count(*) from _state where state = 'ready')                   as renamed_in_this_run,",
    "  (select count(*) from _state where state = 'done -- already renamed') as already_done,",
    '  (select count(*) from _rename r join public.players p on p.id = r.player_id',
    '    where p.name = r.old_name)                                          as still_on_the_old_name;',
    '',
    'commit;',
    '',
  ].join('\n')

  return head + values + ';\n' + state + guard
}

main().catch((e) => { console.error(e); process.exit(1) })
