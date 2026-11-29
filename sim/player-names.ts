/**
 * Tactix FM — the naming system, held to every promise it makes.
 *
 *   npx --yes tsx sim/player-names.ts
 *
 * Pure. It touches no database and no network, so it can be run on any branch
 * at any time, and it is the thing to run first after editing lib/namePool.ts.
 *
 * WHAT IT IS FOR. The complaint that started this was not "the names are
 * wrong", it was "a squad reads as the same man five times". That is a
 * property of a WHOLE SQUAD, so most of what is below generates whole squads
 * -- hundreds of them -- and asks what a manager would see.
 */
import {
  generateSquad,
  generatePool,
  generateSelectionPool,
  generateAtPositions,
  generateStar,
  generateYouth,
  generateProspect,
  generateVeteran,
  generateFor,
  type GeneratedPlayer,
  type Position,
  type Tier,
} from '../lib/playerGenerator'
import { GROUPS, SquadNamer, poolSize, seededRandom } from '../lib/namePool'
import {
  forenameOf,
  isInitialOnly,
  listName,
  matchName,
  shortName,
  surnameOf,
} from '../lib/playerName'
import { groupStrengthOf } from '../lib/engine/attributes'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
function ok(name: string, cond: boolean, got = '') {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
  return cond
}

const TIERS: Tier[] = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']

/** which naming tradition a surname belongs to, for the mix report */
const groupOfSurname = new Map<string, string>()
for (const g of GROUPS) for (const s of g.sur) if (!groupOfSurname.has(s)) groupOfSurname.set(s, g.key)

const AFRICAN = new Set([
  'nigeria-yoruba', 'nigeria-igbo', 'nigeria-hausa', 'nigeria-south-south',
  'ghana', 'senegal-mali', 'ivory-guinea-cameroon', 'southern-africa',
  'east-africa', 'north-africa',
])
const NIGERIAN = new Set([
  'nigeria-yoruba', 'nigeria-igbo', 'nigeria-hausa', 'nigeria-south-south',
])

/** every complaint, measured on one squad */
function squadFaults(squad: GeneratedPlayer[]) {
  const full = new Map<string, number>()
  const short = new Map<string, number>()
  const sur = new Map<string, number>()
  let empty = 0
  for (const p of squad) {
    if (!p.name || !p.name.trim()) empty++
    full.set(p.name, (full.get(p.name) ?? 0) + 1)
    short.set(shortName(p.name), (short.get(shortName(p.name)) ?? 0) + 1)
    sur.set(surnameOf(p.name), (sur.get(surnameOf(p.name)) ?? 0) + 1)
  }
  const dup = (m: Map<string, number>) => [...m.entries()].filter(([, n]) => n > 1)
  return {
    empty,
    dupFull: dup(full),
    dupShort: dup(short),
    dupSur: dup(sur),
  }
}

function main() {
  say(`THE NAMING SYSTEM   ${new Date().toISOString()}`)

  // ----------------------------------------------------------------- 0
  rule('0. THE POOL IS ACTUALLY BIGGER')
  const size = poolSize()
  say(`   groups                      ${GROUPS.length}`)
  say(`   forenames                   ${size.fore}`)
  say(`   surnames                    ${size.sur}`)
  say(`   plausible full names        ${size.combinations.toLocaleString('en-GB')}`)
  say(`   what it replaces            483  (21 initials x 23 surnames)`)
  ok('more than ten thousand plausible names', size.combinations > 10000, String(size.combinations))
  ok('at least 300 surnames, so a 25-man squad never runs out', size.sur >= 300, String(size.sur))
  ok('every group can pair (no empty list)',
    GROUPS.every((g) => g.fore.length > 0 && g.sur.length > 0),
    GROUPS.filter((g) => !g.fore.length || !g.sur.length).map((g) => g.key).join(','))
  const dupInGroup = GROUPS.filter((g) => new Set(g.sur).size !== g.sur.length)
  ok('no group repeats a surname inside itself',
    dupInGroup.length === 0, dupInGroup.map((g) => g.key).join(','))
  const dupFore = GROUPS.filter((g) => new Set(g.fore).size !== g.fore.length)
  ok('no group repeats a forename inside itself',
    dupFore.length === 0, dupFore.map((g) => g.key).join(','))

  /**
   * THE NAMES THE POOL MUST NOT PRODUCE. The lists hold real forenames and
   * real surnames on purpose, so a draw can land on a living person --
   * "Kwame Nkrumah" and "Kofi Annan" were both drawable from the Ghanaian
   * lists until this was written. AVOID_FULL is not exhaustive and cannot be;
   * this holds it to the ones that are known about, and a draw that lands on
   * one is redrawn rather than shipped.
   */
  {
    const forbidden = [
      'Kwame Nkrumah', 'Kofi Annan', 'Thabo Mbeki', 'Shehu Shagari',
      'Babatunde Fashola', 'Kwadwo Asamoah', 'Riyad Mahrez', 'Serge Gnabry',
      'Franck Kessie', 'Vincent Aboubakar', 'Carlos Valderrama',
    ]
    const namer = new SquadNamer()
    const seen = new Set<string>()
    for (let i = 0; i < 40000; i++) seen.add(new SquadNamer().next())
    const hit = forbidden.filter((f) => seen.has(f))
    ok('40,000 draws produce none of the names that are somebody',
      hit.length === 0, hit.join(', '))
    void namer
  }

  // ----------------------------------------------------------------- 1
  rule('1. SHOWING A NAME -- and the old shape still works')
  ok('a full name shortens', shortName('Chukwuemeka Okafor') === 'C. Okafor',
    shortName('Chukwuemeka Okafor'))
  ok('shortening is idempotent', shortName(shortName('Chukwuemeka Okafor')) === 'C. Okafor',
    shortName(shortName('Chukwuemeka Okafor')))
  ok('an OLD name is left alone', shortName('C. Okafor') === 'C. Okafor', shortName('C. Okafor'))
  ok('an old name without the stop is tidied', shortName('C Okafor') === 'C. Okafor',
    shortName('C Okafor'))
  ok('one word is not initialised', shortName('Okafor') === 'Okafor', shortName('Okafor'))
  ok('a middle name is dropped, not shown',
    shortName('Chukwuemeka A. Okafor') === 'C. Okafor', shortName('Chukwuemeka A. Okafor'))
  ok('the surname is found in both shapes',
    surnameOf('Chukwuemeka Okafor') === 'Okafor' && surnameOf('C. Okafor') === 'Okafor')
  ok('commentary says the surname', matchName('Chukwuemeka Okafor') === 'Okafor')
  ok('commentary on an old name says the surname too', matchName('C. Okafor') === 'Okafor')
  ok('an initial-only name is recognised as such',
    isInitialOnly('C. Okafor') && !isInitialOnly('Chukwuemeka Okafor'))
  ok('a forename is read off', forenameOf('Chukwuemeka Okafor') === 'Chukwuemeka')
  ok('a short name fits the list untouched', listName('C. Okafor') === 'C. Okafor')
  ok('a very long name is shortened for a list',
    listName('Oluwatobi Netherwood') === 'O. Netherwood', listName('Oluwatobi Netherwood'))
  ok('nothing throws on rubbish',
    shortName('') === '' && surnameOf('') === '' && matchName('') === '')

  // ----------------------------------------------------------------- 2
  rule('2. A GENERATED SQUAD -- every path, 200 squads each')
  const paths: { name: string; make: (t: Tier) => GeneratedPlayer[]; size: number }[] = [
    { name: 'generateSquad      (computer clubs, rollover)', make: (t) => generateSquad(t), size: 25 },
    { name: 'generatePool       (signup)', make: (t) => generatePool(t), size: 18 },
    { name: 'generateSelectionPool (the 30 to pick from)', make: (t) => generateSelectionPool(t), size: 30 },
    {
      name: 'generateAtPositions (squad top-up)',
      make: (t) => generateAtPositions(t, ['GK', 'CB', 'CB', 'CM', 'CM', 'ST', 'ST'] as Position[]),
      size: 7,
    },
  ]
  for (const path of paths) {
    let empty = 0, dupFull = 0, dupShort = 0, dupSur = 0, wrongSize = 0
    for (let i = 0; i < 200; i++) {
      const squad = path.make(TIERS[i % TIERS.length])
      if (squad.length !== path.size) wrongSize++
      const f = squadFaults(squad)
      empty += f.empty
      dupFull += f.dupFull.length
      dupShort += f.dupShort.length
      dupSur += f.dupSur.length
    }
    say(`   ${path.name}`)
    ok('      right number of players every time', wrongSize === 0, `${wrongSize} wrong`)
    ok('      nobody is nameless', empty === 0, `${empty} empty`)
    ok('      no two men share a full name', dupFull === 0, `${dupFull} squads`)
    ok('      no two men even LOOK the same', dupShort === 0, `${dupShort} squads`)
    ok('      no two men share a surname', dupSur === 0, `${dupSur} squads`)
  }

  // ----------------------------------------------------------------- 3
  rule('3. THE ONE-AT-A-TIME PATHS RESPECT THE SQUAD THEY JOIN')
  {
    const squad = generateSquad('Gold')
    const taken = squad.map((p) => p.name)
    const takenSur = new Set(taken.map(surnameOf))
    let clashes = 0
    for (let i = 0; i < 400; i++) {
      const made = [
        generateYouth('Gold', 'CM', taken),
        generateProspect('Gold', 'ST', taken),
        generateVeteran('Gold', 'CB', taken),
        generateStar('Gold', 'LW', taken),
      ]
      for (const m of made) {
        if (!m.name) clashes++
        else if (takenSur.has(surnameOf(m.name))) clashes++
      }
    }
    ok('a youth, a prospect, a veteran and a star all avoid the squad', clashes === 0,
      `${clashes} of 1600 clashed`)
  }
  {
    /* the real shape of a retirement intake: each new boy must also avoid the
       boy added a moment ago, which is what the accumulating list is for */
    let clashes = 0
    for (let r = 0; r < 200; r++) {
      const squad = generateSquad('Bronze')
      const names = squad.map((p) => p.name)
      for (let i = 0; i < 5; i++) {
        const y = generateYouth('Bronze', 'CM', names)
        if (names.map(surnameOf).includes(surnameOf(y.name))) clashes++
        names.push(y.name)
      }
    }
    ok('five replacements in one season avoid each other too', clashes === 0,
      `${clashes} of 1000`)
  }
  ok('generateFor still names the man it is asked for',
    Boolean(generateFor('Elite', 'ST', { rating: 90 }).name))

  // ----------------------------------------------------------------- 4
  rule('4. WHEN THE NAMES RUN OUT -- the fallbacks, forced')
  {
    /* hand the namer every surname in the pool and ask for twenty more men */
    const everySurname = GROUPS.flatMap((g) => g.sur.map((s) => `Zzz ${s}`))
    const namer = new SquadNamer(everySurname)
    const made = namer.take(20)
    ok('it still produces twenty names', made.length === 20 && made.every(Boolean))
    ok('none of them is empty or a bare number',
      made.every((n) => n.trim().length > 2 && /[A-Za-z]/.test(n)), made.slice(0, 3).join(' | '))
    ok('they are still distinct from each other',
      new Set(made).size === 20, `${new Set(made).size} distinct`)
    ok('and no two of them LOOK the same',
      new Set(made.map(shortName)).size === 20, `${new Set(made.map(shortName)).size} distinct`)
    say(`   a few of them: ${made.slice(0, 4).join(' | ')}`)
  }
  {
    /* the absurd case: every surname AND a thousand drawn names already taken */
    const namer = new SquadNamer(GROUPS.flatMap((g) => g.sur.map((s) => `Zzz ${s}`)))
    const many = namer.take(500)
    ok('five hundred into an exhausted pool, still all distinct',
      new Set(many).size === 500, `${new Set(many).size}`)
    ok('still nobody nameless', many.every((n) => n.trim().length > 0))
  }

  // ----------------------------------------------------------------- 5
  rule('5. THE MIX -- 20,000 draws')
  {
    const counts = new Map<string, number>()
    let unknown = 0
    const namer = () => new SquadNamer()
    let n = namer()
    for (let i = 0; i < 20000; i++) {
      if (i % 25 === 0) n = namer() // a fresh squad every 25, as in life
      const name = n.next()
      const g = groupOfSurname.get(surnameOf(name))
      if (!g) { unknown++; continue }
      counts.set(g, (counts.get(g) ?? 0) + 1)
    }
    const total = [...counts.values()].reduce((a, b) => a + b, 0)
    const pct = (keys: Set<string>) =>
      ([...counts.entries()].filter(([k]) => keys.has(k)).reduce((s, [, v]) => s + v, 0) / total) * 100
    const nigeria = pct(NIGERIAN)
    const africa = pct(AFRICAN)
    const england = ((counts.get('england') ?? 0) / total) * 100
    say(`   Nigerian names              ${nigeria.toFixed(1)}%`)
    say(`   African names in total      ${africa.toFixed(1)}%`)
    say(`   English names               ${england.toFixed(1)}%`)
    say(`   everything else             ${(100 - africa - england).toFixed(1)}%`)
    say()
    for (const [k, v] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
      say(`      ${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`)
    }
    ok('a surname always belongs to a group', unknown === 0, `${unknown} orphans`)
    ok('Nigeria is the largest single presence', nigeria > 30, `${nigeria.toFixed(1)}%`)
    ok('Africa is the majority', africa > 60, `${africa.toFixed(1)}%`)
    ok('England is present rather than token', england > 8, `${england.toFixed(1)}%`)
    ok('the rest of the world is there too', 100 - africa - england > 8,
      `${(100 - africa - england).toFixed(1)}%`)
    ok('every group turns up at least once in 20,000',
      counts.size === GROUPS.length,
      `${counts.size} of ${GROUPS.length}: missing ${GROUPS.map((g) => g.key).filter((k) => !counts.has(k)).join(',')}`)
  }

  // ----------------------------------------------------------------- 6
  rule('6. A NAME SAYS NOTHING ABOUT A FOOTBALLER')
  {
    /* the same position and the same rating, drawn five hundred times: if any
       of it leaked into naming, one group would dominate */
    const byGroup = new Map<string, number>()
    for (let i = 0; i < 500; i++) {
      const p = generateFor('Elite', 'ST', { rating: 92 })
      const g = groupOfSurname.get(surnameOf(p.name)) ?? '?'
      byGroup.set(g, (byGroup.get(g) ?? 0) + 1)
    }
    ok('a 92-rated Elite striker is named from many traditions',
      byGroup.size >= 10, `${byGroup.size} groups`)

    const weakest = new Map<string, number>()
    for (let i = 0; i < 500; i++) {
      const p = generateFor('Bronze', 'GK', { rating: 50 })
      const g = groupOfSurname.get(surnameOf(p.name)) ?? '?'
      weakest.set(g, (weakest.get(g) ?? 0) + 1)
    }
    ok('and so is a 50-rated Bronze keeper', weakest.size >= 10, `${weakest.size} groups`)
    /* the two distributions should look alike; compare the Nigerian share */
    const share = (m: Map<string, number>) =>
      [...m.entries()].filter(([k]) => NIGERIAN.has(k)).reduce((s, [, v]) => s + v, 0) / 500
    const d = Math.abs(share(byGroup) - share(weakest))
    ok('the best and the worst player are named from the same mix', d < 0.12,
      `the Nigerian share differs by ${(d * 100).toFixed(1)} points`)
  }

  // ----------------------------------------------------------------- 7
  rule('7. ABILITY IS UNTOUCHED -- the zero-sum rule still holds exactly')
  {
    /**
     * THE BAR IS 1.0, AND IT IS NOT A FUDGE.
     *
     * buildPlayer corrects a player onto his rating in at most six passes and
     * stops early at 0.02. An attribute clamped at 20 or 99 cannot be taken
     * any further, so a heavily tilted profile keeps a small residue -- a
     * fraction of a rating point. That is the generator's own behaviour and
     * has nothing to do with names.
     *
     * MEASURED BOTH WAYS on 29 November 2026, 5,000 players each from
     * origin/main's generator and from this branch:
     *
     *   origin/main   worst gap 0.735   over 0.6: 9   mean gap 0.1097
     *                 ratings mean 69.23  sd 9.15
     *   this branch   worst gap 0.698   over 0.6: 5   mean gap 0.1080
     *                 ratings mean 69.21  sd 9.25
     *
     * So the residue is pre-existing and slightly SMALLER here, and the
     * rating distribution is the same distribution. What this check is for is
     * the thing that would matter: a naming change that moved abilities.
     */
    let offBy = 0
    let worst = 0
    const byTier = new Map<Tier, { n: number; sum: number; min: number; max: number }>()
    for (const tier of TIERS) {
      byTier.set(tier, { n: 0, sum: 0, min: 99, max: 0 })
      for (let i = 0; i < 40; i++) {
        for (const p of generateSquad(tier)) {
          const strength = groupStrengthOf(p)
          const gap = Math.abs(strength - p.overall_rating)
          if (gap > 1.0) offBy++
          worst = Math.max(worst, gap)
          const b = byTier.get(tier)!
          b.n++
          b.sum += p.overall_rating
          b.min = Math.min(b.min, p.overall_rating)
          b.max = Math.max(b.max, p.overall_rating)
        }
      }
    }
    ok('every generated player still lands on his own rating', offBy === 0,
      `${offBy} players off; worst gap ${worst.toFixed(2)}`)
    for (const [t, b] of byTier) {
      say(`   ${t.padEnd(9)} n=${b.n}  mean ${(b.sum / b.n).toFixed(1)}  range ${b.min}-${b.max}`)
    }
    const bands: Record<Tier, [number, number]> = {
      Bronze: [50, 65], Silver: [56, 72], Gold: [62, 78], Platinum: [68, 84], Elite: [74, 92],
    }
    let outside = 0
    for (const [t, b] of byTier) {
      if (b.min < bands[t][0] || b.max > bands[t][1]) outside++
    }
    ok('and every tier still fills its own band and no other', outside === 0, `${outside} tiers`)
  }

  // ----------------------------------------------------------------- 8
  rule('8. THE SAME SEED GIVES THE SAME NAME -- what makes a rename list reviewable')
  {
    const id = '7f3a1c22-9b64-4e01-8a55-0c1d2e3f4a5b'
    const a = new SquadNamer([], seededRandom(id)).next()
    const b = new SquadNamer([], seededRandom(id)).next()
    const c = new SquadNamer([], seededRandom(id + 'x')).next()
    ok('one id, one name, every time', a === b, `${a} vs ${b}`)
    ok('a different id gives a different name', a !== c, `${a} vs ${c}`)
    say(`   ${id.slice(0, 8)} -> ${a}`)
  }

  // ----------------------------------------------------------------- 9
  rule('9. WHAT A MANAGER WOULD SEE -- three squads, as a list')
  for (const tier of ['Bronze', 'Gold', 'Elite'] as Tier[]) {
    const squad = generateSquad(tier).sort((x, y) => y.overall_rating - x.overall_rating)
    say(`   ${tier}`)
    for (const p of squad.slice(0, 8)) {
      say(`      ${p.position.padEnd(4)} ${String(p.overall_rating).padStart(2)}  `
        + `${p.name.padEnd(26)} shown as ${shortName(p.name).padEnd(16)} "${matchName(p.name)} scores!"`)
    }
    const longest = squad.reduce((m, p) => Math.max(m, p.name.length), 0)
    const longestShort = squad.reduce((m, p) => Math.max(m, shortName(p.name).length), 0)
    say(`      longest full name ${longest} chars; longest shown ${longestShort}`)
  }
  {
    let worst = 0
    for (let i = 0; i < 400; i++) {
      for (const p of generateSquad(TIERS[i % 5])) {
        worst = Math.max(worst, shortName(p.name).length)
      }
    }
    ok('no shortened name is wider than a phone can take', worst <= 22, `${worst} chars`)
  }

  say()
  say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} CHECK(S) FAILED.`)
  process.exit(fail === 0 ? 0 : 1)
}

main()
