/**
 * Tactix FM — the league results list says which fixtures were awarded
 *
 *   1) a dev server on the BENCH:   npx next dev --port 3120
 *   2) npx --yes tsx sim/league-results-labels.ts
 *
 * Ola, 10 November: "league-wide results should identify awarded and abandoned
 * matches, including archived results. Reuse the existing club-fixture
 * terminology for forfeits and abandonment, and the stored awarded scores."
 *
 * WHAT WAS WRONG. /api/league-results selected `home_score, away_score` and
 * neither `forfeit` nor `abandoned`, from either table. So the league table
 * showed an F, the manager's own fixture row explained itself in a sentence,
 * and this list -- the same fixture, one tab away -- read it as an ordinary
 * score with nothing to say why. For an archived season it was the only
 * record of that fixture anybody could still look at.
 *
 * THERE ARE THREE DATA PATHS, not two, and all three are exercised here:
 *
 *   1. the season being played, from `matches`
 *   2. a finished season, from `match_archive`
 *   3. the season being played, from `match_archive` -- a rollover drains the
 *      old season in batches, so for the length of the drain a current season
 *      has some results in each table and the route reads and merges both
 *
 * PART A WRITES NOTHING AND NEEDS NOTHING. Part B drives the real route over
 * HTTP against the bench, and every row it touches is recorded before it is
 * changed and read back field by field afterwards.
 */
import './env'
import fs from 'node:fs'
import path from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { leagueForfeitNote, awardedFrom, type ForfeitSide } from '../lib/forfeit'
import { BENCH_REF, PRODUCTION_REF, assertBenchHttpUrl } from './benchOnly'

const ROOT = process.cwd()
const BASE = process.env.E2E_BASE ?? 'http://localhost:3120'
const OUT = path.join(ROOT, '.league-labels')

let failures = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, pass: boolean, got = '') => {
  say(`   ${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : '   -- ' + got}`)
  if (!pass) failures++
  return pass
}

function readEnvFile(name: string): Record<string, string> {
  const file = path.join(ROOT, name)
  if (!fs.existsSync(file)) throw new Error(`${name} is missing.`)
  const out: Record<string, string> = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at < 1 || line.trim().startsWith('#')) continue
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
  }
  return out
}

/* ------------------------------------------------------------------ A */

say('THE LEAGUE RESULTS LIST, AWARDED AND ABANDONED')
rule('A. THE WORDING, WHICH IS THE CLUB ROW\'S WORDING WITH THE CLUBS NAMED')
/**
 * forfeitNote() says "we" and "us" because it sits on one manager's own
 * fixture. A league-wide list has no "us", so leagueForfeitNote() says the
 * same sentences with the clubs named. Same words, same rule: which club was
 * awarded what comes from the stored award, not from a second decision here.
 */
const H = 'Lagos Rangers'
const A = 'Kano Pillars'

const walkover = leagueForfeitNote('away', { home: 0, away: 0 }, null, H, A)
say(`   "${walkover}"`)
ok('a pre-match forfeit is a walkover, and names who could not field a side',
  walkover === `Walkover: ${A} could not field the minimum side. Awarded to ${H}.`,
  walkover)

const other = leagueForfeitNote('home', { home: 0, away: 0 }, null, H, A)
ok('and the other way round names the other club',
  other === `Walkover: ${H} could not field the minimum side. Awarded to ${A}.`, other)

const dbl = leagueForfeitNote('both', { home: 0, away: 0 }, null, H, A)
say(`   "${dbl}"`)
ok('a double forfeit says neither club, and no points to either',
  dbl === 'Double forfeit: neither club could field a side. No points to either.', dbl)
ok('AND IT IS NEVER CALLED A DRAW', !/draw/i.test(dbl), dbl)

const stopped = leagueForfeitNote('away', { home: 2, away: 1 }, 63, H, A)
say(`   "${stopped}"`)
ok('an abandonment names the minute AND the score it stopped at',
  stopped === `Abandoned in the 63rd minute at 2–1: ${A} went below the minimum`
    + ` side. Awarded to ${H}.`, stopped)

const stands = leagueForfeitNote('away', { home: 5, away: 0 }, 58, H, A)
say(`   "${stands}"`)
ok('and when the award did not change the score, it says so instead',
  /The score it stopped at stands\.$/.test(stands)
  /* and it does NOT print the score, which would be saying it twice */
  && !/\d+–\d+/.test(stands), stands)
ok('which is the same rule awardedFrom() applies, not a second one',
  awardedFrom('away', { home: 5, away: 0 }).home === 5
  && awardedFrom('away', { home: 2, away: 1 }).home === 3)

const bothStopped = leagueForfeitNote('both', { home: 1, away: 1 }, 71, H, A)
ok('two sides that could not carry on is a double forfeit, with the minute',
  /Abandoned after 71 minutes/.test(bothStopped) && /Double forfeit/.test(bothStopped),
  bothStopped)

ok('every sentence names a club rather than "us" or "we"',
  [walkover, other, stopped, stands].every((s) => !/\b(we|us|our)\b/i.test(s)))

/* ------------------------------------------------------------------ B */

interface MatchRow {
  id: string
  forfeit: string | null
  abandoned: unknown
  awarded_home: number | null
  awarded_away: number | null
}
interface ArchRow extends Omit<MatchRow, 'abandoned'> {
  abandoned_minute: number | null
}
interface Listed {
  id: string
  home: string
  away: string
  homeScore: number
  awayScore: number
  awardedHome?: number
  awardedAway?: number
  forfeit?: ForfeitSide | null
  abandonedAt?: number | null
}

void (async () => {
  const test = readEnvFile('.env.test.local')
  const SUPA = test.TEST_SUPABASE_URL ?? ''
  const SECRET = test.TEST_SUPABASE_SECRET_KEY ?? ''
  const ANON = test.TEST_SUPABASE_ANON_KEY ?? ''
  /* the address, before a client exists (sim/benchOnly.ts) */
  assertBenchHttpUrl(SUPA)
  if (!SECRET || !ANON) {
    console.error('REFUSING TO RUN: the bench keys are missing from .env.test.local.')
    process.exit(2)
  }

  const db: SupabaseClient = createClient(SUPA, SECRET, { auth: { persistSession: false } })
  const who = readEnvFile('.bench-test-account.local')
  const pub = createClient(SUPA, ANON, { auth: { persistSession: false } })
  const { data: signed, error: bad } = await pub.auth
    .signInWithPassword({ email: who.EMAIL ?? '', password: who.PASSWORD ?? '' })
  if (bad || !signed.session) throw new Error('the bench test account could not sign in')
  const token = signed.session.access_token

  const { data: club } = await db.from('clubs')
    .select('id, name').eq('claimed_by', signed.session.user.id).maybeSingle()
  if (!club) throw new Error('that test manager has no club on the bench')

  const results = async (season?: string, round?: number) => {
    const u = new URL(`${BASE}/api/league-results`)
    if (season) u.searchParams.set('season', season)
    if (round !== undefined) u.searchParams.set('round', String(round))
    const r = await fetch(u, { headers: { Authorization: `Bearer ${token}` } })
      .catch((e: Error) => { throw new Error(`no dev server at ${BASE}: ${e.message}`) })
    return await r.json() as {
      ok?: boolean; error?: string; season?: string; round?: number
      seasons?: { id: string; number: number; current: boolean }[]
      matches?: Listed[]
    }
  }

  /** The dev server must be the bench one, or nothing below means anything. */
  const probe = await results()
  if (!probe.ok) {
    console.error(`REFUSING TO RUN: ${probe.error ?? 'the route did not answer'}`)
    process.exit(2)
  }

  fs.mkdirSync(OUT, { recursive: true })
  const recorded: { matches: MatchRow[]; archive: ArchRow[]; inserted: string[] } = {
    matches: [], archive: [], inserted: [],
  }
  const file = path.join(OUT, 'recorded.json')
  const write = () => fs.writeFileSync(file, JSON.stringify(recorded, null, 2))

  say()
  say(`   bench ${BENCH_REF} · server ${BASE} · ${club.name}`)
  say(`   every row is recorded to ${file} BEFORE it is changed`)

  try {
    /* ---------------------------------------------------------------- B1 */
    rule('B1. THE SEASON BEING PLAYED, FROM `matches`')
    const seasons = probe.seasons ?? []
    const current = seasons.find((s) => s.current)
    if (!current) throw new Error('the bench has no current season for this club')

    const list = await results(current.id)
    const first = (list.matches ?? [])[0]
    if (!first) throw new Error(`no completed matches in round ${list.round} on the bench`)
    say(`   season ${current.number}, round ${list.round}, ${list.matches?.length} results`)

    /* record, then mark it a walkover against the away side */
    const { data: before } = await db.from('matches')
      .select('id, forfeit, abandoned, awarded_home, awarded_away').eq('id', first.id).single()
    recorded.matches.push(before as MatchRow)
    write()

    const plain = (list.matches ?? []).find((m) => m.id === first.id)!
    ok('an ordinary result carries no forfeit and no abandonment',
      (plain.forfeit ?? null) === null && (plain.abandonedAt ?? null) === null,
      JSON.stringify(plain))
    ok('and its awarded score is its played score, so nothing moved',
      plain.awardedHome === plain.homeScore && plain.awardedAway === plain.awayScore,
      JSON.stringify(plain))

    await db.from('matches').update({
      forfeit: 'away', awarded_home: null, awarded_away: null,
    }).eq('id', first.id)

    const asForfeit = (await results(current.id, list.round)).matches?.find((m) => m.id === first.id)
    ok('THE ROUTE NOW REPORTS THE FORFEIT', asForfeit?.forfeit === 'away',
      JSON.stringify(asForfeit))
    const note1 = leagueForfeitNote('away',
      { home: asForfeit!.homeScore, away: asForfeit!.awayScore }, null,
      asForfeit!.home, asForfeit!.away)
    say(`   "${note1}"`)
    ok('and the note names the club that could not field a side',
      note1.includes(asForfeit!.away) && note1.startsWith('Walkover'), note1)

    /* and an abandonment, where the played and awarded scores differ */
    await db.from('matches').update({
      forfeit: 'home', abandoned: { minute: 63, side: 'home' },
      awarded_home: 0, awarded_away: 3,
    }).eq('id', first.id)

    const asAband = (await results(current.id, list.round)).matches?.find((m) => m.id === first.id)
    ok('an abandonment reports its minute', asAband?.abandonedAt === 63,
      JSON.stringify(asAband))
    ok('THE PLAYED AND AWARDED SCORES ARE BOTH THERE, AND THEY DIFFER',
      asAband?.awardedHome === 0 && asAband?.awardedAway === 3
      && (asAband.homeScore !== 0 || asAband.awayScore !== 3),
      JSON.stringify(asAband))
    const note2 = leagueForfeitNote('home',
      { home: asAband!.homeScore, away: asAband!.awayScore }, 63,
      asAband!.home, asAband!.away)
    say(`   "${note2}"`)
    ok('and the note says the minute and who went below the minimum',
      /63rd minute/.test(note2) && note2.includes(asAband!.home), note2)

    /* ---------------------------------------------------------------- B2 */
    rule('B2. A FINISHED SEASON, FROM `match_archive`')
    const old = seasons.find((s) => !s.current)
    if (!old) {
      ok('SKIPPED: the bench has no archived season for this club', true)
    } else {
      const oldList = await results(old.id)
      const oldFirst = (oldList.matches ?? [])[0]
      if (!oldFirst) throw new Error(`no archived results in season ${old.number}`)
      say(`   season ${old.number}, round ${oldList.round}, ${oldList.matches?.length} results`)

      const { data: aBefore } = await db.from('match_archive')
        .select('id, forfeit, abandoned_minute, awarded_home, awarded_away')
        .eq('id', oldFirst.id).single()
      recorded.archive.push(aBefore as ArchRow)
      write()

      await db.from('match_archive').update({
        forfeit: 'both', abandoned_minute: null, awarded_home: 0, awarded_away: 0,
      }).eq('id', oldFirst.id)

      const arch = (await results(old.id, oldList.round))
        .matches?.find((m) => m.id === oldFirst.id)
      ok('AN ARCHIVED SEASON REPORTS ITS FORFEIT TOO', arch?.forfeit === 'both',
        JSON.stringify(arch))
      const note3 = leagueForfeitNote('both',
        { home: arch!.homeScore, away: arch!.awayScore }, null, arch!.home, arch!.away)
      say(`   "${note3}"`)
      ok('and a double forfeit in the archive is still not a draw',
        /Double forfeit/.test(note3) && !/draw/i.test(note3), note3)
      ok('with nought each, whatever was stored as the score',
        arch?.awardedHome === 0 && arch?.awardedAway === 0, JSON.stringify(arch))
    }

    /* ---------------------------------------------------------------- B3 */
    rule('B3. MID-ROLLOVER: THE CURRENT SEASON, PART-DRAINED INTO THE ARCHIVE')
    /**
     * The path nobody would think to test. A rollover drains the old season
     * in batches over as many cron ticks as it takes, so for the length of
     * the drain a CURRENT season has some of its results in `matches` and the
     * rest in `match_archive`, and the route reads both and merges them. A
     * forfeit label that worked in each table separately could still be lost
     * on the way through that merge.
     */
    const { data: anyArch } = await db.from('match_archive')
      .select('id, season_id, league_id, league_name, season_number, round, played_at,'
        + ' home_club_id, home_name, home_score, away_club_id, away_name, away_score')
      .limit(1).single()
    const drained = {
      ...(anyArch as unknown as Record<string, unknown>),
      id: '00000000-dead-4bee-8000-00000000d001',
      season_id: current.id,
      season_number: current.number,
      round: list.round,
      forfeit: 'away',
      abandoned_minute: 77,
      awarded_home: 3,
      awarded_away: 0,
      home_score: 1,
      away_score: 0,
    }
    recorded.inserted.push(drained.id as string)
    write()
    const { error: insErr } = await db.from('match_archive').insert(drained)
    ok('an archived row for the CURRENT season can be planted', !insErr, String(insErr?.message))

    const merged = (await results(current.id, list.round))
      .matches?.find((m) => m.id === drained.id)
    ok('THE MERGED ROW IS IN THE LIST AT ALL', Boolean(merged), 'it was dropped')
    ok('and it kept its forfeit, its minute and its award through the merge',
      merged?.forfeit === 'away' && merged?.abandonedAt === 77
      && merged?.awardedHome === 3 && merged?.awardedAway === 0,
      JSON.stringify(merged))
    if (merged) {
      const note4 = leagueForfeitNote('away',
        { home: merged.homeScore, away: merged.awayScore }, 77, merged.home, merged.away)
      say(`   "${note4}"`)
      ok('with the played score named, because the award changed it',
        /at 1–0/.test(note4), note4)
    }

    say()
    say(failures === 0 ? 'ALL CHECKS PASSED.' : `${failures} FAILED.`)
  } catch (e) {
    failures++
    say()
    say(`THREW: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    /* ------------------------------------------------------------ put back */
    rule('PUTTING THE BENCH BACK')
    const db2: SupabaseClient = createClient(
      readEnvFile('.env.test.local').TEST_SUPABASE_URL ?? '',
      readEnvFile('.env.test.local').TEST_SUPABASE_SECRET_KEY ?? '',
      { auth: { persistSession: false } })

    for (const m of recorded.matches) {
      await db2.from('matches').update({
        forfeit: m.forfeit, abandoned: m.abandoned,
        awarded_home: m.awarded_home, awarded_away: m.awarded_away,
      }).eq('id', m.id)
      const { data: now } = await db2.from('matches')
        .select('forfeit, abandoned, awarded_home, awarded_away').eq('id', m.id).single()
      const same = JSON.stringify({
        forfeit: now?.forfeit ?? null, abandoned: now?.abandoned ?? null,
        awarded_home: now?.awarded_home ?? null, awarded_away: now?.awarded_away ?? null,
      }) === JSON.stringify({
        forfeit: m.forfeit, abandoned: m.abandoned ?? null,
        awarded_home: m.awarded_home, awarded_away: m.awarded_away,
      })
      say(`   match ${m.id.slice(0, 8)} back to the recorded value: ${same}`)
      if (!same) failures++
    }
    for (const a of recorded.archive) {
      await db2.from('match_archive').update({
        forfeit: a.forfeit, abandoned_minute: a.abandoned_minute,
        awarded_home: a.awarded_home, awarded_away: a.awarded_away,
      }).eq('id', a.id)
      const { data: now } = await db2.from('match_archive')
        .select('forfeit, abandoned_minute, awarded_home, awarded_away').eq('id', a.id).single()
      const same = (now?.forfeit ?? null) === a.forfeit
        && (now?.abandoned_minute ?? null) === a.abandoned_minute
        && (now?.awarded_home ?? null) === a.awarded_home
        && (now?.awarded_away ?? null) === a.awarded_away
      say(`   archive ${a.id.slice(0, 8)} back to the recorded value: ${same}`)
      if (!same) failures++
    }
    for (const id of recorded.inserted) {
      await db2.from('match_archive').delete().eq('id', id)
      const { data: gone } = await db2.from('match_archive').select('id').eq('id', id)
      say(`   planted row ${id.slice(0, 8)} removed: ${(gone ?? []).length === 0}`)
      if ((gone ?? []).length !== 0) failures++
    }
    say('   (the bench is a rehearsal database; production was never touched)')
    if (failures) process.exit(1)
  }
})()
