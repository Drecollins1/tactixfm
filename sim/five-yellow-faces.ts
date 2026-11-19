/**
 * Tactix FM — a squad with every card state on it, for looking at
 *
 *   npx --yes tsx sim/five-yellow-faces.ts setup
 *   npx --yes tsx sim/five-yellow-faces.ts restore
 *
 * THE BENCH ONLY (zmbyehqbmvbooxrhxhkw), and it writes. The display added
 * in 109 cannot be checked by reading the code: a row that is correct in a
 * string is still a row that wraps onto three lines at 320px, and the one
 * reading that matters -- five pending BESIDE two newer, never a seven --
 * only exists once a real page has drawn it.
 *
 * So this puts one squad into every state the screen has to tell apart, on
 * the club the dedicated bench test account holds (sim/bench-squad-account.ts).
 * It writes nothing anywhere else, records every row it touches first, and
 * `restore` puts them back.
 *
 * THE STATES ARE HAND-WRITTEN, DELIBERATELY. sim/five-yellow-group.ts earns
 * these shapes by playing real fixtures through apply_match_discipline, and
 * that is where the claim "the database produces this" is proved. Here the
 * only question is what the screen does with a shape, so the shapes are set
 * directly -- including the legacy ones, which no live function can produce
 * any more and which the screen still has to render honestly.
 */
import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const MODE = process.argv.includes('restore') ? 'restore' : 'setup'
const DIR = '.evidence-109'
const SAVE = DIR + '/faces.json'
const P_COLS = 'id, name, squad_role, yellows_season, ban_matches, ban_since, ban_reason, bans'

function env() {
  let t = ''
  try { t = readFileSync('.env.test.local', 'utf8') } catch { return }
  for (const line of t.split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

type Row = Record<string, unknown>

/** What to show, where to show it, and what the screen should then say. */
const STATES: {
  where: 'reserve' | 'bench' | 'xi'
  why: string; yellows: number; bans: unknown[]; expect: string
}[] = [
  {
    where: 'reserve',
    why: 'four bookings, no ban',
    yellows: 4, bans: [],
    expect: 'row: 4 bookings, nothing pending',
  },
  {
    where: 'reserve',
    why: 'five bookings, serving the suspension, nothing since',
    yellows: 0,
    bans: [{ since: null, matches: 1, why: 'five-yellows', fives: 1 }],
    expect: 'row: 5 pending. panel: suspension pending',
  },
  {
    where: 'reserve',
    why: 'A COMBINED SANCTION: a straight red that also carried him through five',
    yellows: 2,
    bans: [{ since: null, matches: 4, why: 'straight-red', fives: 1 }],
    expect: 'row: 5 pending AND 2 new, never 7. This is the case `why` alone cannot describe.',
  },
  {
    where: 'reserve',
    why: 'a second-yellow dismissal, and one booking from before it',
    yellows: 1,
    bans: [{ since: null, matches: 1, why: 'second-yellow', fives: 0 }],
    expect: 'row: 1 booking. The two cards of the dismissal are NOT in the cycle.',
  },
  {
    where: 'reserve',
    why: 'LEGACY: a pre-109 straight red, which cannot say what is inside it',
    yellows: 2,
    bans: [{ since: null, matches: 3, why: 'straight-red' }],
    expect: 'row: 2 bookings only. panel: says the record cannot tell.',
  },
  {
    where: 'reserve',
    why: 'two sanctions at once, the red older than the five',
    yellows: 1,
    bans: [
      { since: '2026-10-01T12:00:00Z', matches: 3, why: 'straight-red', fives: 0 },
      { since: '2026-10-08T12:00:00Z', matches: 1, why: 'five-yellows', fives: 1 },
    ],
    expect: 'panel: both sanctions listed, 5 pending, 1 new',
  },
  {
    where: 'bench',
    why: 'a suspended substitute, who cannot come on either',
    yellows: 3,
    bans: [{ since: null, matches: 1, why: 'five-yellows', fives: 1 }],
    expect: 'the bench strip carries the red badge the pitch already had',
  },
  {
    where: 'xi',
    why: 'a suspended man still standing in the saved eleven',
    yellows: 2,
    bans: [{ since: null, matches: 4, why: 'straight-red', fives: 1 }],
    expect: 'pitch badge, the warning above the pitch, and the full panel on a tap',
  },
]

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)

    if (MODE === 'restore') {
      if (!existsSync(SAVE)) throw new Error('nothing recorded at ' + SAVE)
      const saved = JSON.parse(readFileSync(SAVE, 'utf8')) as Row[]
      for (const p of saved) {
        await c.query(
          'update players set squad_role = $2, yellows_season = $3, ban_matches = $4,'
          + ' ban_since = $5, ban_reason = $6, bans = $7::jsonb where id = $1',
          [p.id, p.squad_role, p.yellows_season, p.ban_matches, p.ban_since, p.ban_reason,
            JSON.stringify(p.bans ?? [])])
      }
      console.log('put ' + saved.length + ' players back from ' + SAVE)
      return
    }

    /* the club the bench test account holds, found by its own manager row */
    const club = await c.query(
      "select c.id, c.name from clubs c join managers m on m.id = c.claimed_by"
      + " where m.email like 'bench-%' or c.name = 'Club 2' order by c.name limit 1")
    if (!club.rows.length) {
      throw new Error('no bench test club: run sim/bench-squad-account.ts setup first')
    }
    const CLUB = (club.rows[0] as { id: string; name: string })
    console.log('club: ' + CLUB.name + ' (' + CLUB.id.slice(0, 8) + ')')

    /**
     * WHERE EACH STATE HAS TO GO, because the three parts of this screen draw
     * a man differently and only one of them has room for a subtitle.
     *
     *   the RESERVES list is rows, with the subtitle this change extends
     *   the BENCH strip and the PITCH are discs, which carry badges only
     *
     * The bench test account leaves 11 in the eleven and 7 on the bench and
     * no reserves at all, so six of the substitutes are moved to Reserve --
     * the eleven is untouched, one substitute is left to carry the badge, and
     * squad_role is recorded and put back with everything else.
     */
    const sq = await c.query(
      'select ' + P_COLS + ', overall_rating from players where club_id = $1'
      + ' order by overall_rating desc', [CLUB.id])
    const squad = sq.rows as (Row & { id: string; name: string; squad_role: string })[]

    mkdirSync(DIR, { recursive: true })
    writeFileSync(SAVE, JSON.stringify(squad, null, 2))
    console.log('recorded ' + squad.length + ' players to ' + SAVE)

    const onBench = squad.filter((p) => p.squad_role === 'Bench')
    const inXi = squad.filter((p) => p.squad_role === 'Starting XI')
    const wantReserve = STATES.filter((s) => s.where === 'reserve').length
    if (onBench.length < wantReserve + 1 || inXi.length < 1) {
      throw new Error('this club cannot hold the fixture: ' + onBench.length
        + ' on the bench, ' + inXi.length + ' in the eleven')
    }

    /* everyone starts clean, so nothing left over reads as a result */
    await c.query(
      "update players set yellows_season = 0, ban_matches = 0, ban_since = null,"
      + " ban_reason = null, bans = '[]'::jsonb where club_id = $1", [CLUB.id])

    const pick = { reserve: 0, bench: 0, xi: 0 }
    console.log()
    for (const s of STATES) {
      let man: (Row & { id: string; name: string })
      if (s.where === 'reserve') {
        man = onBench[pick.reserve++]
        await c.query("update players set squad_role = 'Reserve' where id = $1", [man.id])
      } else if (s.where === 'bench') {
        man = onBench[onBench.length - 1 - pick.bench++]
      } else {
        man = inXi[pick.xi++]
      }
      await c.query('update players set yellows_season = $2, bans = $3::jsonb where id = $1',
        [man.id, s.yellows, JSON.stringify(s.bans)])
      /**
       * ban_matches, ban_since and ban_reason come from ban_summary(), the
       * same function apply_match_discipline uses, rather than from numbers
       * worked out here. A fixture whose three derived fields disagree with
       * its own list is not a fixture, it is a second bug to chase.
       */
      await c.query(
        "update players set ban_matches = (ban_summary(bans) ->> 'matches')::int,"
        + " ban_since = nullif(ban_summary(bans) ->> 'since', '')::timestamptz,"
        + " ban_reason = ban_summary(bans) ->> 'why' where id = $1", [man.id])
      const back = await c.query('select ' + P_COLS + ' from players where id = $1', [man.id])
      const r = back.rows[0] as Row
      console.log(String(man.name).padEnd(12) + s.why)
      console.log('             squad_role=' + String(r.squad_role)
        + ' yellows_season=' + String(r.yellows_season)
        + ' ban_matches=' + String(r.ban_matches)
        + ' ban_reason=' + String(r.ban_reason))
      console.log('             bans=' + JSON.stringify(r.bans))
      console.log('             EXPECT ' + s.expect)
      console.log()
    }
    console.log('restore with: npx --yes tsx sim/five-yellow-faces.ts restore')
  } finally {
    await c.end()
  }
}

void main()
