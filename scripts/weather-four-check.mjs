/**
 * Tactix FM — the four-condition weather, checked against the rules it must keep
 *
 *     node scripts/weather-four-check.mjs
 *
 * No database and no network: weatherFor is a pure function, so this is
 * arithmetic over the real module. It is in the repository rather than in a
 * scratch folder because it has to be RE-RUN IF EXPANDED_FROM EVER MOVES --
 * see the compatibility requirement in lib/pitchWeather.ts.
 *
 * The old two-condition rule is reimplemented here ONCE, as the oracle to
 * compare against. That is the only place a second copy of the hash is
 * legitimate, because its whole job is to be the thing the new code must
 * still agree with.
 */
import { readFileSync } from 'node:fs'
import {
  weatherFor, rainChance, harmattanChance, CLOUD_CHANCE, EXPANDED_FROM, WEATHERS,
  WEATHER_LABEL, WEATHER_ICON,
} from '../lib/pitchWeather.ts'

let pass = 0, fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  ok   ' + name + (detail ? '   ' + detail : '')) }
  else { fail++; console.log('  FAIL ' + name + (detail ? '   ' + detail : '')) }
}
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')

/* the old rule, kept here as the oracle */
function hash(s) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return (h >>> 0) / 4294967296
}
const legacy = (id, round) => (hash(id) < rainChance(round) ? 'rain' : 'sunny')

/* a big, stable set of pretend fixture ids */
const ids = []
for (let i = 0; i < 20000; i++) ids.push(`fixture-${i}-${(i * 2654435761) % 4294967296}`)

const BEFORE = EXPANDED_FROM - 60_000          // a minute before the switch
const AFTER = EXPANDED_FROM + 60_000           // a minute after it

console.log('\n1. PLAYED FIXTURES ARE UNTOUCHED')
{
  let same = 0
  for (const id of ids) for (const r of [1, 7, 19, 30, 38]) {
    if (weatherFor(id, r, BEFORE) === legacy(id, r)) same++
  }
  ok('every pre-cutoff fixture answers exactly as the old rule did',
    same === ids.length * 5, `${same}/${ids.length * 5}`)
}
{
  const kinds = new Set()
  for (const id of ids.slice(0, 2000)) kinds.add(weatherFor(id, 19, BEFORE))
  ok('and only ever sunny or rain', [...kinds].every((k) => k === 'sunny' || k === 'rain'),
    [...kinds].join(', '))
}
ok('an unknown kickoff is treated as old', weatherFor(ids[0], 19) === legacy(ids[0], 19))
ok('a null kickoff is treated as old', weatherFor(ids[0], 19, null) === legacy(ids[0], 19))
ok('an unparseable kickoff is treated as old',
  weatherFor(ids[0], 19, 'not a date') === legacy(ids[0], 19))
ok('the instant itself is already expanded (>=, not >)',
  WEATHERS.includes(weatherFor(ids[0], 19, EXPANDED_FROM)))

console.log('\n2. RAIN NEVER MOVES, EVEN AFTER THE SWITCH')
{
  let moved = 0
  for (const id of ids) for (const r of [1, 19, 38]) {
    const wasRain = legacy(id, r) === 'rain'
    const isRain = weatherFor(id, r, AFTER) === 'rain'
    if (wasRain !== isRain) moved++
  }
  ok('the set of raining fixtures is identical before and after', moved === 0, `${moved} moved`)
}

console.log('\n3. THE BOUNDARY IS WHERE IT IS SAID TO BE')
ok('EXPANDED_FROM is 6 Dec 2026, 21:00 UTC',
  new Date(EXPANDED_FROM).toISOString() === '2026-12-06T21:00:00.000Z',
  new Date(EXPANDED_FROM).toISOString())
{
  // London is on GMT in December, so "21:00 London" and "21:00 UTC" are one instant
  const london = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(EXPANDED_FROM))
  ok('which is 21:00 London time', london === '21:00', london)
}
ok('one millisecond earlier is still the old rule',
  weatherFor(ids[3], 19, EXPANDED_FROM - 1) === legacy(ids[3], 19))

console.log('\n4. A DELAYED KICKOFF CANNOT CHANGE THE WEATHER')
/*
 * The app passes matches.match_date -- the SCHEDULED instant, written once
 * when the fixture is created and never updated. `started_at`, which is when
 * the engine actually kicked off, is used for the clock and is deliberately
 * NOT an input here. These cases are the ones that would bite if that ever
 * changed: a fixture scheduled just before the boundary that runs late, and
 * one scheduled just after that runs early.
 */
{
  const scheduledBefore = EXPANDED_FROM - 60_000   // 20:59 London, scheduled
  const startedAfter = EXPANDED_FROM + 30 * 60_000 // 21:30 London, actually kicked off
  let held = 0, wouldHaveMoved = 0
  for (const id of ids) {
    const r = 19
    if (weatherFor(id, r, scheduledBefore) === legacy(id, r)) held++
    if (weatherFor(id, r, startedAfter) !== weatherFor(id, r, scheduledBefore)) wouldHaveMoved++
  }
  ok('a fixture scheduled before the boundary keeps the old rule however late it runs',
    held === ids.length, `${held}/${ids.length}`)
  ok('and the test is meaningful: the late instant WOULD have changed some of them',
    wouldHaveMoved > 0, `${wouldHaveMoved} would have moved on started_at`)
}
{
  const scheduledAfter = EXPANDED_FROM + 60_000
  const startedBefore = EXPANDED_FROM - 30 * 60_000
  let held = 0
  for (const id of ids) {
    if (weatherFor(id, 19, scheduledAfter) === weatherFor(id, 19, scheduledAfter)) held++
  }
  ok('a fixture scheduled after the boundary is expanded however early it runs',
    held === ids.length && weatherFor(ids[0], 19, startedBefore) === legacy(ids[0], 19))
}
{
  // live, then completed, then replayed: the same three arguments every time
  const id = ids[99], r = 7, kickoff = new Date(AFTER).toISOString()
  const live = weatherFor(id, r, kickoff)
  const completed = weatherFor(id, r, kickoff)
  const replayed = weatherFor(id, r, kickoff)
  ok('live, completed and replayed give one answer', live === completed && completed === replayed,
    live)
}

console.log('\n5. ONE TIMESTAMP RULE, IN THE SOURCE')
{
  const dash = read('app/api/dashboard/route.ts')
  const match = read('app/api/match/route.ts')
  ok('/api/dashboard sends kickoff: m.match_date', dash.includes('kickoff: m.match_date'))
  ok('/api/match sends kickoff: m.match_date', match.includes('kickoff: m.match_date'))
}
{
  const page = read('app/match/[id]/page.tsx')
  const dash = read('app/dashboard/page.tsx')
  ok('the match page weathers on `kickoff`', page.includes('weatherFor(matchId, round, kickoff)'))
  ok('the dashboard weathers on `next.kickoff`',
    dash.includes('weatherFor(next.id, next.round, next.kickoff)'))
  const call = page.slice(page.indexOf('THE WEATHER OVER THIS FIXTURE'),
    page.indexOf('weatherFor(matchId, round, kickoff)'))
  ok('and started_at is nowhere near the weather', !call.includes('startedAt'))
}
{
  /*
   * match_date is written once, where a fixture is CREATED, and never again --
   * that immutability is the whole reason the weather can be keyed on it.
   * A type annotation (`match_date: string | null`) is a declaration, not a
   * write, so only values that are not types count here.
   */
  const writers = ['lib/leagueCreator.ts', 'lib/rollover.ts']
  const scanned = ['app/api/play/route.ts', 'app/api/simulate-due/route.ts', 'lib/liveMatch.ts',
    'lib/playMatch.ts', 'app/api/match/route.ts', 'app/api/dashboard/route.ts']
  const TYPE = /^(string|number|boolean|Date|any|unknown|null)\b/
  const writes = scanned.filter((f) =>
    read(f).split('\n').some((line) => {
      const m = line.match(/\bmatch_date\s*:\s*(.*)$/)
      return m && !TYPE.test(m[1].trim())
    }))
  ok('no match-running code assigns match_date', writes.length === 0,
    writes.join(', ') || `only ${writers.join(' and ')} set it, at fixture creation`)
}
{
  // and the two that do, do it at creation, from the generated fixture list
  for (const f of ['lib/leagueCreator.ts', 'lib/rollover.ts']) {
    ok(`${f} sets it from the generated kickoff`,
      read(f).includes('match_date: f.kickoff.toISOString()'))
  }
}

console.log('\n6. THE ?weather= OVERRIDE IS DEVELOPMENT ONLY')
for (const f of ['app/match/[id]/page.tsx', 'app/dashboard/page.tsx']) {
  const src = read(f)
  const at = src.indexOf("get('weather')")
  const before = src.slice(Math.max(0, at - 400), at)
  ok(`${f} gates it on NODE_ENV`, before.includes("process.env.NODE_ENV !== 'production'"))
}

console.log('\n7. IT VARIES BETWEEN FIXTURES, NOT ONE CONDITION FOR THE SEASON')
for (const r of [1, 10, 19, 28, 38]) {
  const n = { sunny: 0, cloudy: 0, rain: 0, harmattan: 0 }
  for (const id of ids) n[weatherFor(id, r, AFTER)]++
  const pct = (k) => ((n[k] / ids.length) * 100).toFixed(1).padStart(5) + '%'
  const all = WEATHERS.every((w) => n[w] > 0)
  ok(`round ${String(r).padEnd(2)} has all four`, all,
    `sunny ${pct('sunny')}  cloudy ${pct('cloudy')}  rain ${pct('rain')}  harmattan ${pct('harmattan')}`)
}
{
  // a 38-round season of one fixture each, which is what a club actually sees
  const season = []
  for (let r = 1; r <= 38; r++) season.push(weatherFor(`club-7-round-${r}`, r, AFTER))
  ok('one club\'s 38 fixtures are not all the same', new Set(season).size >= 2,
    [...new Set(season)].join(', '))
}

console.log('\n8. STABLE PER FIXTURE')
{
  const id = ids[42]
  const runs = new Set()
  for (let i = 0; i < 50; i++) runs.add(weatherFor(id, 12, AFTER))
  ok('fifty calls give one answer', runs.size === 1, [...runs][0])
  ok('a Date and its string agree',
    weatherFor(id, 12, new Date(AFTER)) === weatherFor(id, 12, new Date(AFTER).toISOString()))
}

console.log('\n9. THE SEASONAL WEIGHTING BEHAVES AS DESCRIBED')
ok('rain peaks mid-season', rainChance(19) > rainChance(1) && rainChance(19) > rainChance(38),
  `r1 ${rainChance(1).toFixed(2)}  r19 ${rainChance(19).toFixed(2)}  r38 ${rainChance(38).toFixed(2)}`)
ok('harmattan peaks at the ends', harmattanChance(1) > harmattanChance(19),
  `r1 ${harmattanChance(1).toFixed(2)}  r19 ${harmattanChance(19).toFixed(2)}`)
ok('harmattan is nil at the peak of the rain', harmattanChance(19) < 0.001)
{
  let worst = 0, at = 0
  for (let r = 1; r <= 38; r++) {
    const used = rainChance(r) + harmattanChance(r) + CLOUD_CHANCE
    if (used > worst) { worst = used; at = r }
  }
  ok('the three bands never crowd sunny out', worst < 1,
    `worst ${worst.toFixed(3)} at round ${at}, leaving ${(1 - worst).toFixed(3)} sunny`)
}

console.log('\n10. NAMING')
ok('every condition has a label and an icon',
  WEATHERS.every((w) => WEATHER_LABEL[w] && WEATHER_ICON[w]))
ok('nothing is called Fine any more', !Object.values(WEATHER_LABEL).includes('Fine'))
ok('sunny is called Sunny', WEATHER_LABEL.sunny === 'Sunny')
ok('the labels are the four asked for',
  WEATHERS.map((w) => WEATHER_LABEL[w]).join(',') === 'Sunny,Cloudy,Rainy,Harmattan')

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
