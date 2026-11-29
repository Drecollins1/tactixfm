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
import { shortName, surnameOf } from '../lib/playerName'

const BATCH = process.env.NAME_BATCH ?? 'repetition-cleanup-2026-11-29'
const OUT = '.name-cleanup'
const CSV_IN = (() => {
  const i = process.argv.indexOf('--csv')
  return i >= 0 ? process.argv[i + 1] : null
})()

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
  const players: P[] = []
  const clubs = new Map<string, string>()
  const managed = new Set<string>()
  for (const line of lines.slice(1)) {
    const c = splitCsvLine(line)
    const clubId = c[at('club_id')] || null
    if (clubId) {
      clubs.set(clubId, c[at('club_name')] || clubId)
      if ((c[at('claimed')] || '').trim().toLowerCase() === 'true') managed.add(clubId)
    }
    players.push({
      id: c[at('id')],
      name: c[at('name')],
      club_id: clubId,
      academy_club_id: c[at('academy_club_id')] || null,
      owner_club_id: c[at('owner_club_id')] || null,
      market_tier: c[at('market_tier')] || null,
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
  const onLoan = players.filter((p) => p.club_id && p.owner_club_id && p.owner_club_id !== p.club_id)
  const squadOf = (p: P): { id: string; kind: 'senior' | 'academy' } | null => {
    if (p.club_id && (!p.owner_club_id || p.owner_club_id === p.club_id)) {
      return { id: p.club_id, kind: 'senior' }
    }
    if (!p.club_id && p.academy_club_id) return { id: p.academy_club_id, kind: 'academy' }
    return null
  }

  const squads = new Map<string, { id: string; kind: string; men: P[] }>()
  for (const p of [...players].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const s = squadOf(p)
    if (!s) continue
    const key = `${s.kind}:${s.id}`
    if (!squads.has(key)) squads.set(key, { id: s.id, kind: s.kind, men: [] })
    squads.get(key)!.men.push(p)
  }

  /* ---- the plan, squad by squad, in id order --------------------------- */
  const changes: Change[] = []
  const before = new Map<string, string[]>()
  const after = new Map<string, string[]>()

  for (const key of [...squads.keys()].sort()) {
    const squad = squads.get(key)!
    const label = (squad.kind === 'academy' ? 'academy of ' : '')
      + (clubs.get(squad.id) ?? squad.id)
    before.set(key, squad.men.map((m) => m.name))

    /* group by surname, and separately by the whole name */
    const bySur = new Map<string, P[]>()
    for (const m of squad.men) {
      const s = surnameOf(m.name)
      if (!bySur.has(s)) bySur.set(s, [])
      bySur.get(s)!.push(m)
    }

    /* who must move: everyone in a group of more than one, except the one who
       keeps it. Walked in surname order so the plan does not depend on a map's
       iteration order. */
    const toRename: { man: P; reason: string }[] = []
    const keeping = new Map<string, P>()
    for (const sur of [...bySur.keys()].sort()) {
      const group = bySur.get(sur)!
      if (group.length < 2) continue
      const ranked = [...group].sort(established)
      const keeper = ranked[0]
      keeping.set(sur, keeper)
      for (const m of ranked.slice(1)) {
        toRename.push({
          man: m,
          reason: `${group.length} men called ${sur} in this squad; `
            + `${keeper.name} keeps it (${keeper.apps} apps, ${keeper.goals} goals, `
            + `rated ${keeper.overall_rating}, age ${keeper.age})`,
        })
      }
    }

    /* the same FULL name twice is a separate fault and is caught even where
       the surname group was already handled */
    const byFull = new Map<string, P[]>()
    for (const m of squad.men) {
      if (!byFull.has(m.name)) byFull.set(m.name, [])
      byFull.get(m.name)!.push(m)
    }
    const already = new Set(toRename.map((t) => t.man.id))
    for (const full of [...byFull.keys()].sort()) {
      const group = byFull.get(full)!
      if (group.length < 2) continue
      const ranked = [...group].sort(established)
      for (const m of ranked.slice(1)) {
        if (already.has(m.id)) continue
        already.add(m.id)
        toRename.push({
          man: m,
          reason: `${group.length} men called exactly "${full}" in this squad; `
            + `${ranked[0].name} (${ranked[0].apps} apps) keeps it`,
        })
      }
    }

    if (toRename.length === 0) {
      after.set(key, squad.men.map((m) => m.name))
      continue
    }

    /* the names that must be avoided: everyone staying as they are */
    const movingIds = new Set(toRename.map((t) => t.man.id))
    const taken = new Set(squad.men.filter((m) => !movingIds.has(m.id)).map((m) => m.name))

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
      })
    }
    after.set(key, squad.men.map((m) => newFor.get(m.id) ?? m.name))
  }

  /* ---- report ---------------------------------------------------------- */
  const squadsTouched = new Set(changes.map((c) => c.squad))
  console.log(`   squads counted             ${squads.size}`)
  console.log(`   on loan, never renamed     ${onLoan.length}`)
  console.log(`   squads needing a change    ${squadsTouched.size}`)
  console.log(`   players renamed            ${changes.length}`)
  console.log(`   of those, at a MANAGED club ${changes.filter((c) => c.managed).length}`)
  console.log(`   left exactly as they are   ${players.length - changes.length}`)

  /* ---- the files ------------------------------------------------------- */
  const q = (s: string) => `"${String(s).replace(/"/g, '""')}"`
  const csv = ['player_id,club,kind,managed,old_name,new_name,shown_as,reason']
  for (const c of changes.sort((a, b) => (a.squad + a.oldName).localeCompare(b.squad + b.oldName))) {
    csv.push([q(c.id), q(c.squad), q(c.squadKind), c.managed ? 'true' : 'false',
      q(c.oldName), q(c.newName), q(shortName(c.newName)), q(c.reason)].join(','))
  }
  const csvPath = path.join(OUT, `plan-${BATCH}.csv`)
  fs.writeFileSync(csvPath, csv.join('\n') + '\n')

  const sqlPath = path.join(OUT, `renames-${BATCH}.sql`)
  fs.writeFileSync(sqlPath, renameSql(changes))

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
  console.log(`   ${squadsPath}`)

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
  check('no free agent or market player is renamed',
    changes.every((c) => {
      const p = players.find((x) => x.id === c.id)!
      return Boolean(p.club_id || p.academy_club_id)
    }))
  let surClash = 0
  let lookClash = 0
  for (const key of [...squads.keys()]) {
    const a = after.get(key) ?? []
    if (new Set(a.map(surnameOf)).size !== a.length) surClash++
    if (new Set(a.map(shortName)).size !== a.length) lookClash++
  }
  check('AFTERWARDS no squad has a repeated surname', surClash === 0, `${surClash} squads`)
  check('AFTERWARDS no squad has two men who look the same', lookClash === 0, `${lookClash} squads`)
  check('every squad keeps exactly the number of men it had',
    [...squads.keys()].every((k) => (after.get(k) ?? before.get(k)!).length === before.get(k)!.length))

  console.log()
  console.log(bad === 0
    ? 'The plan is self-consistent. NOTHING HAS BEEN WRITTEN TO ANY DATABASE.'
    : `${bad} CHECK(S) FAILED -- do not run the SQL.`)
  process.exit(bad === 0 ? 0 : 1)
}

function renameSql(changes: Change[]): string {
  const lit = (s: string) => `'${s.replace(/'/g, "''")}'`
  const head = `/*
  renames-${BATCH}.sql  --  GENERATED by sim/plan-renames.ts. Do not hand-edit.

  WHO RUNS IT: Ola, in the Supabase SQL editor.
  WHICH PROJECT: the one the plan was built from. Check the count below
    against what NAME_AUDIT.sql reported before running it.
  WHAT IT DOES: WRITES. It updates players.name for ${changes.length} players
    and records every change in player_name_changes. It touches NO other
    column and NO other table.

  115_a_player_can_be_renamed.sql must have been run first.
  115_ROLLBACK.sql puts every one of these back, from the record alone.

  SAFE TO RUN TWICE. Each update is conditional on the player still carrying
  the OLD name, so a second run finds nothing to do; and the record insert is
  \`on conflict (player_id, batch) do nothing\`. If a run is interrupted
  halfway, run it again.

  IT IS ONE TRANSACTION. Either every name changes or none does.
*/

begin;

create temporary table _rename (
  player_id uuid primary key,
  old_name  text not null,
  new_name  text not null,
  reason    text not null
) on commit drop;

insert into _rename (player_id, old_name, new_name, reason) values
`
  const values = changes
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((c) => `  (${lit(c.id)}, ${lit(c.oldName)}, ${lit(c.newName)}, ${lit(c.reason)})`)
    .join(',\n')

  const tail = `;

/* 0 -- IS THIS BATCH ALREADY RECORDED AS SOMETHING ELSE?
      A batch name is the handle 115_ROLLBACK.sql undoes by, so one name must
      mean one plan. Reuse it for a DIFFERENT plan and the record says one
      thing while the database says another -- and the rollback, which only
      touches a player still carrying the name it recorded, quietly leaves
      those men behind.

      That is not hypothetical: it happened on the bench on 29 November 2026,
      when a second plan was generated under the first plan's name after a
      squad had been replaced. Two players were left on the wrong name and the
      only reason it was noticed is that the harness compares every column of
      every row. So this refuses to run at all rather than half-run. */
do $guard$
declare
  v_clash integer;
begin
  select count(*) into v_clash
    from public.player_name_changes c
    join _rename r on r.player_id = c.player_id
   where c.batch = ${lit(BATCH)}
     and (c.new_name <> r.new_name or c.old_name <> r.old_name);
  if v_clash > 0 then
    raise exception
      'Batch % is already recorded with % different change(s). Give this plan its own batch name (NAME_BATCH=...) and regenerate it.',
      ${lit(BATCH)}, v_clash;
  end if;
end
$guard$;

/* 1 -- what is actually there right now, before anything moves */
select 'to rename' as state, count(*) as players from _rename r
  join public.players p on p.id = r.player_id and p.name = r.old_name
union all
select 'already renamed', count(*) from _rename r
  join public.players p on p.id = r.player_id and p.name = r.new_name
union all
select 'name is neither -- LEFT ALONE', count(*) from _rename r
  join public.players p on p.id = r.player_id
 where p.name <> r.old_name and p.name <> r.new_name
union all
select 'player no longer exists', count(*) from _rename r
 where not exists (select 1 from public.players p where p.id = r.player_id);

/* 2 -- the record goes in FIRST, so a name can never change without one */
insert into public.player_name_changes (player_id, old_name, new_name, reason, batch)
select r.player_id, r.old_name, r.new_name, r.reason, ${lit(BATCH)}
  from _rename r
  join public.players p on p.id = r.player_id
 where p.name = r.old_name
on conflict (player_id, batch) do nothing;

/* 3 -- the name, and ONLY the name */
update public.players p
   set name = r.new_name
  from _rename r
 where p.id = r.player_id
   and p.name = r.old_name;

/* 4 -- what happened */
select count(*) as renamed_now from public.player_name_changes
 where batch = ${lit(BATCH)};

select count(*) as still_on_the_old_name
  from _rename r join public.players p on p.id = r.player_id
 where p.name = r.old_name;

commit;
`
  return head + values + tail
}

main().catch((e) => { console.error(e); process.exit(1) })
