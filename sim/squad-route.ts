/**
 * Tactix FM — does saving a side actually save it?
 *
 *   npx --yes tsx sim/squad-route.ts
 *
 * Ola, chat 49: "Add server-route tests alongside the pure-function tests.
 * Verify that the actual save operation persists the intended XI,
 * positions, formation and tactic, and that reloading reproduces them
 * exactly."
 *
 * So this runs the REAL GET and POST handlers out of app/api/squad/route.ts
 * -- their own queries, their own client, their own error messages --
 * against a Supabase that lives in memory (sim/fake-supabase.ts). Nothing
 * reaches the production project, which the local environment otherwise
 * shares.
 *
 * The case it exists for is the one that used to be silently wrong: a
 * manager's own arrangement surviving a save, and surviving the next
 * change of formation.
 */

import { startFakeSupabase } from './fake-supabase'
import type { Fake, Row } from './fake-supabase'

// ------------------------------------------------------------------ plumbing

let pass = 0
let fail = 0
const failures: string[] = []

/** Key order is the database's business, not the test's. */
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : val)
}

function ok(name: string, got: unknown, wanted: unknown) {
  if (stable(got) === stable(wanted)) { pass++; return }
  fail++
  failures.push(`${name}\n      got  ${stable(got)}\n      want ${stable(wanted)}`)
}
const okTrue = (name: string, cond: boolean) => ok(name, cond, true)
const head = (s: string) => console.log('\n' + s + '\n' + '-'.repeat(s.length))

const MANAGER = '11111111-1111-1111-1111-111111111111'
const CLUB = '22222222-2222-2222-2222-222222222222'
/** somebody else's club, to prove a token cannot reach past its own */
const RIVAL = '33333333-3333-3333-3333-333333333333'
const RIVAL_CLUB = '44444444-4444-4444-4444-444444444444'
/** a signed-in account with no club at all */
const CLUBLESS = '55555555-5555-5555-5555-555555555555'
const TOKEN = 'a-good-token'

/**
 * A squad with a shape to it: a keeper, five defenders, six midfielders and
 * four forwards, which is enough for every formation the game has.
 */
function squad(): Row[] {
  const men: [string, string, number, string][] = [
    ['p01', 'GK', 78, 'Starting XI'],
    ['p02', 'CB', 80, 'Starting XI'],
    ['p03', 'CB', 79, 'Starting XI'],
    ['p04', 'LB', 77, 'Starting XI'],
    ['p05', 'RB', 76, 'Starting XI'],
    ['p06', 'CDM', 81, 'Starting XI'],
    ['p07', 'CM', 75, 'Starting XI'],
    ['p08', 'LM', 74, 'Starting XI'],
    ['p09', 'RM', 73, 'Starting XI'],
    ['p10', 'ST', 82, 'Starting XI'],
    ['p11', 'ST', 72, 'Starting XI'],
    ['p12', 'GK', 70, 'Bench'],
    ['p13', 'CB', 71, 'Bench'],
    ['p14', 'CM', 69, 'Bench'],
    ['p15', 'LW', 68, 'Bench'],
    ['p16', 'ST', 67, 'Bench'],
    ['p17', 'RB', 66, 'Bench'],
    ['p18', 'CAM', 65, 'Bench'],
    ['p19', 'CB', 64, 'Reserve'],
    ['p20', 'CM', 63, 'Reserve'],
  ]
  return men.map(([id, position, overall_rating, squad_role]) => ({
    id,
    club_id: CLUB,
    name: `Player ${id}`,
    age: 24,
    position,
    squad_role,
    overall_rating,
    potential_rating: overall_rating + 3,
    profile: null,
    freshness: 100,
    injured_for: 0,
    plays: null,
    push: 0,
    retiring: false,
    apps: 0,
    training_focus: false,
    pace: 70, shooting: 70, passing: 70, defending: 70,
  }))
}

function seed(): { tables: Record<string, Row[]>; user: { id: string } } {
  return {
    user: { id: MANAGER },
    tables: {
      clubs: [{
        id: RIVAL_CLUB,
        name: 'Rivals FC',
        claimed_by: RIVAL,
        league_tier: 'Bronze',
        selected_formation: '4-4-2',
        selected_tactic: 'balanced',
        squad_selected_at: '2026-01-01T00:00:00Z',
        training_facilities_level: 1,
      }, {
        id: CLUB,
        name: 'Testers FC',
        claimed_by: MANAGER,
        league_tier: 'Bronze',
        selected_formation: '4-4-2',
        selected_tactic: 'balanced',
        squad_selected_at: '2026-01-01T00:00:00Z',
        training_facilities_level: 1,
      }],
      players: [
        ...squad(),
        {
          id: 'r01', club_id: RIVAL_CLUB, name: 'Rival Player', age: 25, position: 'CB',
          squad_role: 'Starting XI', overall_rating: 80, potential_rating: 83, profile: null,
          freshness: 100, injured_for: 0, plays: null, push: 0, retiring: false, apps: 0,
          training_focus: false, pace: 70, shooting: 70, passing: 70, defending: 70,
        },
      ],
      matches: [],
    },
  }
}

type Route = typeof import('../app/api/squad/route')

const get = (route: Route, token = TOKEN) =>
  route.GET(new Request('http://t/api/squad', { headers: { authorization: `Bearer ${token}` } }))
    .then((r) => r.json())

const post = (route: Route, body: unknown, token = TOKEN) =>
  route.POST(new Request('http://t/api/squad', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })).then(async (r) => ({ status: r.status, body: await r.json() }))

/** What the database holds now, in the shape the tests talk about. */
function stateOf(fake: Fake) {
  // scoped to OUR club: the seed holds a rival's too, so that a token
  // reaching past its own can be tested
  const players = (fake.tables.players as Row[]).filter((p) => p.club_id === CLUB)
  const club = (fake.tables.clubs as Row[]).find((c) => c.id === CLUB)!
  const xi = players.filter((p) => p.squad_role === 'Starting XI')
  return {
    formation: club.selected_formation as string,
    tactic: club.selected_tactic as string,
    xi: xi.map((p) => p.id as string).sort(),
    plays: Object.fromEntries(
      xi.map((p) => [p.id as string, (p.plays as string | null) ?? null]),
    ) as Record<string, string | null>,
    bench: players.filter((p) => p.squad_role === 'Bench').map((p) => p.id as string).sort(),
  }
}

/** The same thing, read back through the route the page actually calls. */
async function reloaded(route: Route) {
  const body = await get(route)
  const xi = (body.players as Row[]).filter((p) => p.squad_role === 'Starting XI')
  return {
    formation: body.club.formation as string,
    tactic: body.club.tactic as string,
    xi: xi.map((p) => p.id as string).sort(),
    plays: Object.fromEntries(
      xi.map((p) => [p.id as string, (p.plays as string | null) ?? null]),
    ) as Record<string, string | null>,
    bench: (body.players as Row[])
      .filter((p) => p.squad_role === 'Bench').map((p) => p.id as string).sort(),
  }
}

// ------------------------------------------------------------------- the run

async function main() {
  const fake = await startFakeSupabase(seed())
  process.env.NEXT_PUBLIC_SUPABASE_URL = fake.url
  process.env.SUPABASE_SECRET_KEY = 'fake-secret-key'

  // imported only now, so the client it builds points at the fake
  const route = (await import('../app/api/squad/route')) as Route

  head('1. READING THE SIDE BACK')
  {
    fake.reset()
    const body = await get(route)
    ok('the route answers', body.ok, true)
    ok('the club', [body.club.name, body.club.formation, body.club.tactic], ['Testers FC', '4-4-2', 'balanced'])
    ok('the whole squad', (body.players as Row[]).length, 20)
    ok('eleven of them are starting', (await reloaded(route)).xi.length, 11)
    ok('no token, no squad', (await get(route, 'bad-token')).ok, false)
  }

  head('2. SAVING A SIDE — the eleven, the positions, the shape and the tactic')
  {
    fake.reset()
    // 4-3-3, with the manager's own arrangement: his holding midfielder
    // stays a holding midfielder, a centre-back goes to left-back, and a
    // winger comes off the bench
    const xi = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p10', 'p11', 'p15']
    const positions = [
      { playerId: 'p01', plays: null },
      { playerId: 'p02', plays: null },
      { playerId: 'p03', plays: 'LB' },   // a centre-back at left-back
      { playerId: 'p04', plays: 'CB' },   // and the left-back inside
      { playerId: 'p05', plays: null },
      { playerId: 'p06', plays: null },   // CDM stays CDM
      { playerId: 'p07', plays: null },
      { playerId: 'p08', plays: 'CM' },   // left midfielder into the middle
      { playerId: 'p10', plays: null },
      { playerId: 'p11', plays: 'RW' },   // a striker out to the right
      { playerId: 'p15', plays: 'LW' },   // the winger stays a winger
    ]
    const res = await post(route, { formation: '4-3-3', tactic: 'attacking', startingXI: xi, positions })
    ok('the save is accepted', [res.status, res.body.ok], [200, true])
    ok('and says what it saved', [res.body.lineupSaved, res.body.positionsSaved], [true, true])

    const want = {
      formation: '4-3-3',
      tactic: 'attacking',
      xi: [...xi].sort(),
      plays: {
        p01: null, p02: null, p03: 'LB', p04: 'CB', p05: null,
        p06: null, p07: null, p08: 'CM', p10: null, p11: 'RW', p15: null,
      },
    }
    const now = stateOf(fake)
    ok('the eleven is the eleven that was sent', now.xi, want.xi)
    ok('every position is the position that was sent', now.plays, want.plays)
    ok('the formation is stored', now.formation, want.formation)
    ok('the tactic is stored', now.tactic, want.tactic)

    const back = await reloaded(route)
    ok('reloading reproduces the eleven', back.xi, want.xi)
    ok('reloading reproduces the positions', back.plays, want.plays)
    ok('reloading reproduces the shape and tactic', [back.formation, back.tactic], ['4-3-3', 'attacking'])
    okTrue('a substitute keeper was kept on the bench',
      back.bench.some((id) => (fake.tables.players as Row[]).find((p) => p.id === id)!.position === 'GK'))
  }

  head('3. SAVING THE SAME SIDE AGAIN — nothing should move, and nothing should be written')
  {
    const before = stateOf(fake)
    const writesBefore = fake.writes.length
    const positions = Object.entries(before.plays).map(([playerId, plays]) => ({ playerId, plays }))
    const res = await post(route, {
      formation: before.formation, tactic: before.tactic, startingXI: before.xi, positions,
    })
    ok('it is accepted', res.body.ok, true)
    const after = stateOf(fake)
    ok('the eleven is unchanged', after.xi, before.xi)
    ok('the positions are unchanged', after.plays, before.plays)

    // the route still clears everyone OUTSIDE the eleven, which is its own
    // rule; what must not happen is a write per man in the side
    const perPlayer = fake.writes.slice(writesBefore)
      .filter((w) => w.table === 'players' && w.matched === 1)
    ok('not one man in the eleven was written again', perPlayer.length, 0)
  }

  head('4. CHANGING FORMATION ALONE — manual positions must survive it')
  {
    fake.reset()
    const players = fake.tables.players as Row[]
    // the manager has arranged a 4-4-2 by hand: his holding midfielder wide
    // left, his left-back in the middle of the back four
    const byHand: Record<string, string> = { p06: 'LM', p08: 'CM', p04: 'CB', p02: 'LB' }
    for (const [id, plays] of Object.entries(byHand)) {
      players.find((p) => p.id === id)!.plays = plays
    }

    const res = await post(route, { formation: '4-5-1' })
    ok('the change of shape is accepted', res.body.ok, true)

    const now = stateOf(fake)
    ok('the shape is stored', now.formation, '4-5-1')
    // 4-5-1 wants 4 defenders, 5 midfielders, 1 forward. The side has 4, 4
    // and 2, so exactly one forward must drop into midfield and nobody else
    // may be touched.
    ok('the holding midfielder is still wide left', now.plays.p06, 'LM')
    ok('the left midfielder is still inside', now.plays.p08, 'CM')
    ok('the left-back is still in the middle', now.plays.p04, 'CB')
    ok('the centre-back is still at left-back', now.plays.p02, 'LB')
    const forwards = Object.entries(now.plays).filter(([, v]) => ['ST', 'CF', 'LW', 'RW'].includes(v ?? ''))
    ok('one forward is left up front', forwards.length + (now.plays.p10 === null ? 1 : 0), 1)
    okTrue('and one of the two was moved into midfield',
      now.plays.p11 !== null || now.plays.p10 !== null)
  }

  head('5. THE BUG THIS REPLACED — a manual position used to be wiped')
  {
    fake.reset()
    const players = fake.tables.players as Row[]
    players.find((p) => p.id === 'p06')!.plays = 'LM'   // CDM told to play wide left

    // 4-4-2 is the shape already stored, and the side already fits it, so
    // the old code still rewrote every man and sent this one back to null
    await post(route, { formation: '4-4-2' })
    ok('his manual position is still there', (stateOf(fake)).plays.p06, 'LM')
    ok('and nobody else was given one', Object.values(stateOf(fake).plays).filter(Boolean), ['LM'])
  }

  head('6. WHAT A SAVE MAY NOT DO')
  {
    fake.reset()
    const xi = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11']

    const outsider = await post(route, {
      startingXI: xi, positions: [{ playerId: 'p19', plays: 'CB' }],
    })
    ok('a man outside the eleven cannot be given a position',
      [outsider.status, outsider.body.error], [400, 'One of those players is not in your Starting XI.'])

    const keeperOut = await post(route, {
      startingXI: xi, positions: [{ playerId: 'p01', plays: 'CB' }],
    })
    ok('a goalkeeper stays in goal',
      [keeperOut.status, keeperOut.body.error], [400, 'A goalkeeper stays in goal.'])

    const intoGoal = await post(route, {
      startingXI: xi, positions: [{ playerId: 'p02', plays: 'GK' }],
    })
    ok('and nobody else goes in it',
      [intoGoal.status, intoGoal.body.error], [400, 'Only a goalkeeper can play in goal.'])

    const nonsense = await post(route, {
      startingXI: xi, positions: [{ playerId: 'p02', plays: 'SWEEPER' }],
    })
    ok('an invented position is refused',
      [nonsense.status, nonsense.body.error], [400, 'That is not a position.'])

    const twice = await post(route, {
      startingXI: xi,
      positions: [{ playerId: 'p02', plays: 'LB' }, { playerId: 'p02', plays: 'RB' }],
    })
    ok('a man cannot be given two positions',
      [twice.status, twice.body.error], [400, 'A player was given two positions.'])
  }

  head('7. A MAN WHO LEAVES THE ELEVEN LEAVES HIS POSITION BEHIND')
  {
    fake.reset()
    const players = fake.tables.players as Row[]
    players.find((p) => p.id === 'p08')!.plays = 'CM'

    const xi = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p14', 'p09', 'p10', 'p11']
    const res = await post(route, {
      startingXI: xi,
      positions: xi.map((playerId) => ({ playerId, plays: null })),
    })
    ok('the substitution is accepted', res.body.ok, true)
    ok('the man who came off has no position', players.find((p) => p.id === 'p08')!.plays, null)
    ok('and no instruction either', players.find((p) => p.id === 'p08')!.push, 0)
    ok('the man who came on is in his own position', (stateOf(fake)).plays.p14, null)
  }

  head('8. NOT WHILE THE MATCH IS ON')
  {
    fake.reset()
    ;(fake.tables.matches as Row[]).push({ id: 'm1', status: 'live', home_club_id: CLUB, away_club_id: 'other' })
    const xi = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11']

    const side = await post(route, { startingXI: xi })
    ok('the side cannot be changed', side.status, 400)
    okTrue('and it says where to do it', String(side.body.error).includes('match screen'))

    const shape = await post(route, { formation: '4-3-3' })
    ok('nor the shape', shape.status, 400)

    const spots = await post(route, { positions: [{ playerId: 'p02', plays: 'LB' }] })
    ok('nor the positions', spots.status, 400)

    const mood = await post(route, { tactic: 'defensive' })
    ok('but the tactic still can be', mood.body.ok, true)
    ok('and it is stored', (fake.tables.clubs as Row[]).find((c) => c.id === CLUB)!.selected_tactic, 'defensive')
  }

  head('9. WHO IS ASKING — authentication and permissions')
  {
    fake.reset()
    const xi = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11']

    // the fake refuses an empty or unknown token exactly as GoTrue does
    ok('no token, no read', [(await get(route, '')).ok], [false])
    ok('a bad token is refused', [(await get(route, 'bad-token')).ok], [false])
    const noToken = await post(route, { tactic: 'defensive' }, '')
    ok('and nothing can be saved without one', [noToken.status, noToken.body.ok], [401, false])
    ok('the tactic was not touched', (fake.tables.clubs as Row[]).find((c) => c.id === CLUB)!.selected_tactic, 'balanced')

    // a signed-in account with no club of its own
    fake.user = { id: CLUBLESS }
    const stranger = await post(route, { tactic: 'attacking' })
    ok('an account with no club is told so',
      [stranger.status, stranger.body.error], [400, 'You have not claimed a club yet.'])
    ok('and still nothing was saved',
      (fake.tables.clubs as Row[]).find((c) => c.id === CLUB)!.selected_tactic, 'balanced')

    // somebody else's player, reached for from this club's save
    fake.user = { id: MANAGER }
    const theirs = await post(route, { startingXI: [...xi.slice(0, 10), 'r01'] })
    ok('a player of another club cannot be put in your eleven',
      [theirs.status, theirs.body.error], [400, 'One of those players is not in your squad.'])

    const theirSpot = await post(route, { startingXI: xi, positions: [{ playerId: 'r01', plays: 'LB' }] })
    ok('nor given a position in it',
      [theirSpot.status, theirSpot.body.error], [400, 'One of those players is not in your Starting XI.'])

    const theirMan = await post(route, { action: 'player', playerId: 'r01', plays: 'LB' })
    ok('nor moved one at a time',
      [theirMan.status, theirMan.body.error], [400, 'That player is not in your squad.'])
    ok('their player is untouched',
      (fake.tables.players as Row[]).find((p) => p.id === 'r01')!.plays, null)

    // and the other way round: their token cannot touch this club
    fake.user = { id: RIVAL }
    const read = await get(route)
    ok('a rival reads his own club, not yours', read.club.name, 'Rivals FC')
    const reach = await post(route, { startingXI: xi })
    ok('and cannot pick your eleven',
      [reach.status, reach.body.error], [400, 'One of those players is not in your squad.'])
    ok('your side is still your side',
      (fake.tables.players as Row[]).filter((p) => p.club_id === CLUB && p.squad_role === 'Starting XI').length, 11)

    fake.user = { id: MANAGER }
  }

  head('10. A BENCH WITH NO KEEPER — and why a round trip is not symmetric')
  {
    /**
     * Ola's own club, chat 52: his bench holds no goalkeeper while a fit one
     * sits in the reserves. The server refuses to save a bench like that, so
     * (a) it explains the 400 his page returned, and (b) correcting the bench
     * cannot be undone through the API -- the original arrangement is one the
     * server will not accept back. He spotted that before anyone tried it.
     */
    fake.reset()
    const players = fake.tables.players as Row[]
    // p12 is the substitute keeper: send him to the reserves, as Ola's is
    players.find((p) => p.id === 'p12')!.squad_role = 'Reserve'
    players.find((p) => p.id === 'p19')!.squad_role = 'Bench'
    const xi = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11']
    const benchNoKeeper = ['p13', 'p14', 'p15', 'p16', 'p17', 'p18', 'p19']

    ok('the bench starts with no fit keeper',
      (fake.tables.players as Row[]).filter(
        (p) => p.squad_role === 'Bench' && p.position === 'GK' && (p.injured_for ?? 0) === 0).length, 0)

    /**
     * (a) This is the payload that returned 400 in the browser in chat 52.
     * It is accepted now: the rule asks whether a save TAKES the last fit
     * keeper off the bench, not whether the bench happens to be short, so a
     * manager already in that state is no longer locked out of saving
     * anything at all (chat 56). The bench is left exactly as he sent it.
     */
    const asThePageSends = await post(route, {
      formation: '4-4-2', tactic: 'balanced', startingXI: xi, bench: benchNoKeeper,
      positions: xi.map((playerId) => ({ playerId, plays: null })),
    })
    ok('a save carrying that same bench now goes through',
      [asThePageSends.status, asThePageSends.body.ok], [200, true])
    ok('and the bench is untouched, not rebuilt', stateOf(fake).bench.sort(), [...benchNoKeeper].sort())

    // (b) correcting it is accepted
    const corrected = ['p12', 'p13', 'p14', 'p15', 'p16', 'p17', 'p18']
    const fixed = await post(route, { startingXI: xi, bench: corrected })
    ok('putting the keeper back on the bench is accepted', fixed.body.ok, true)
    ok('and it stuck', stateOf(fake).bench.sort(), [...corrected].sort())

    // (c) THE ASYMMETRY: the original bench can no longer be restored
    const restore = await post(route, { startingXI: xi, bench: benchNoKeeper })
    ok('restoring the ORIGINAL keeper-less bench is refused',
      [restore.status, restore.body.error],
      [400, 'Keep a fit goalkeeper among your substitutes. Swap him for one of your reserve keepers instead.'])
    ok('so the bench stays corrected', stateOf(fake).bench.sort(), [...corrected].sort())

    // and omitting the bench does not restore it either -- the server picks
    const omitted = await post(route, { startingXI: xi })
    ok('omitting the bench is accepted', omitted.body.ok, true)
    okTrue('but the server chooses its own seven, not the original',
      JSON.stringify(stateOf(fake).bench.sort()) !== JSON.stringify([...benchNoKeeper].sort()))
  }

  head('11. THE SAFE ROUND TRIP — positions only, nothing that touches the bench')
  {
    /**
     * A save with no startingXI never reaches set_lineup, the bench rules or
     * the two statements that clear plays and push outside the eleven. It
     * writes the named positions and the club's shape and tactic, and
     * nothing else -- so every step of it can be put back exactly.
     */
    fake.reset()
    const players = fake.tables.players as Row[]
    players.find((p) => p.id === 'p12')!.squad_role = 'Reserve'   // Ola's bench, keeper-less
    players.find((p) => p.id === 'p19')!.squad_role = 'Bench'

    const before = stateOf(fake)
    ok('nothing is stored to begin with', Object.values(before.plays).filter(Boolean), [])

    // one man moved, and the shape and tactic sent as they already are
    const out = await post(route, {
      formation: before.formation,
      tactic: before.tactic,
      positions: [{ playerId: 'p04', plays: 'CB' }],
    })
    ok('a positions-only save is accepted even with a keeper-less bench', out.body.ok, true)
    ok('the man moved', stateOf(fake).plays.p04, 'CB')
    ok('nobody else did', Object.entries(stateOf(fake).plays).filter(([, v]) => v).length, 1)
    ok('the eleven is untouched', stateOf(fake).xi, before.xi)
    ok('the bench is untouched', stateOf(fake).bench, before.bench)
    ok('set_lineup was never called', fake.rpcs.filter((r) => r.name === 'set_lineup').length, 0)

    const back = await reloaded(route)
    ok('reloading shows the move', back.plays.p04, 'CB')

    // and the restore puts it back exactly
    const undo = await post(route, {
      formation: before.formation,
      tactic: before.tactic,
      positions: [{ playerId: 'p04', plays: null }],
    })
    ok('the restore is accepted', undo.body.ok, true)
    ok('the positions are as they were', stateOf(fake).plays, before.plays)
    ok('the eleven is as it was', stateOf(fake).xi, before.xi)
    ok('the bench is as it was', stateOf(fake).bench, before.bench)
    ok('the shape and tactic are as they were',
      [stateOf(fake).formation, stateOf(fake).tactic], [before.formation, before.tactic])
    const reread = await reloaded(route)
    ok('and a reload agrees', [reread.plays, reread.xi, reread.bench], [before.plays, before.xi, before.bench])
  }

  head('12. SWAPPING KEEPERS WITH A BENCH THAT HAS NONE')
  {
    /**
     * Ola's club, chat 56: his bench holds no goalkeeper and his spare one
     * is in the reserves. Swapping the two keepers is a legitimate thing to
     * want, and Save has to succeed -- without rebuilding his bench behind
     * his back and without softening the rule for anyone whose bench does
     * have a keeper to lose.
     */
    const setup = () => {
      fake.reset()
      const players = fake.tables.players as Row[]
      players.find((p) => p.id === 'p12')!.squad_role = 'Reserve'  // the spare keeper
      players.find((p) => p.id === 'p19')!.squad_role = 'Bench'    // an outfielder takes his place
      return players
    }
    const XI = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11']
    const BENCH = ['p13', 'p14', 'p15', 'p16', 'p17', 'p18', 'p19']

    // --- the keeper swap, exactly as the page sends it
    setup()
    const keeperSwapXI = XI.map((id) => (id === 'p01' ? 'p12' : id))
    const swap = await post(route, {
      formation: '4-4-2', tactic: 'balanced',
      startingXI: keeperSwapXI, bench: BENCH,
      positions: keeperSwapXI.map((playerId) => ({ playerId, plays: null })),
    })
    ok('swapping the starting keeper for the reserve keeper saves', [swap.status, swap.body.ok], [200, true])

    const after = stateOf(fake)
    ok('the reserve keeper is now starting', after.xi.includes('p12'), true)
    ok('the old keeper is out of the eleven', after.xi.includes('p01'), false)
    ok('the eleven is still eleven', after.xi.length, 11)
    ok('the bench was NOT rebuilt', after.bench, [...BENCH].sort())
    ok('nobody else moved', after.xi, [...keeperSwapXI].sort())

    const back = await reloaded(route)
    ok('reopening finds the right keeper starting', back.xi.includes('p12'), true)
    ok('and the old one not', back.xi.includes('p01'), false)
    ok('and the bench as it was', back.bench, [...BENCH].sort())
    ok('the old keeper is a reserve now',
      (fake.tables.players as Row[]).find((p) => p.id === 'p01')!.squad_role, 'Reserve')

    // --- an ordinary outfield swap under the same conditions
    setup()
    const outfieldXI = XI.map((id) => (id === 'p09' ? 'p13' : id))
    const plain = await post(route, {
      formation: '4-4-2', tactic: 'balanced',
      startingXI: outfieldXI, bench: ['p09', 'p14', 'p15', 'p16', 'p17', 'p18', 'p19'],
      positions: outfieldXI.map((playerId) => ({ playerId, plays: null })),
    })
    ok('an ordinary outfield swap saves too', [plain.status, plain.body.ok], [200, true])
    ok('the man coming on is in', stateOf(fake).xi.includes('p13'), true)
    ok('the man going off took his place on the bench',
      stateOf(fake).bench.includes('p09'), true)

    // --- the protection still holds where there IS a keeper to lose
    fake.reset()   // seed: p12 is a fit keeper ON the bench
    ok('this club starts with a keeper on the bench',
      (fake.tables.players as Row[]).some(
        (p) => p.squad_role === 'Bench' && p.position === 'GK' && (p.injured_for ?? 0) === 0), true)
    const strip = await post(route, {
      startingXI: XI, bench: ['p13', 'p14', 'p15', 'p16', 'p17', 'p18', 'p19'],
    })
    ok('taking the last fit bench keeper off is still refused',
      [strip.status, strip.body.error],
      [400, 'Keep a fit goalkeeper among your substitutes. Swap him for one of your reserve keepers instead.'])

    // --- and swapping that bench keeper INTO the side still works,
    //     because the man going out takes his place
    fake.reset()
    const upXI = XI.map((id) => (id === 'p01' ? 'p12' : id))
    const promote = await post(route, {
      startingXI: upXI, bench: ['p01', 'p13', 'p14', 'p15', 'p16', 'p17', 'p18'],
    })
    ok('promoting the bench keeper, the old one dropping to the bench, is accepted',
      [promote.status, promote.body.ok], [200, true])
    ok('and the bench still has a fit keeper',
      (fake.tables.players as Row[]).some(
        (p) => p.squad_role === 'Bench' && p.position === 'GK' && (p.injured_for ?? 0) === 0), true)
  }

  head('13. SUBSTITUTE AND RESERVE CHANGING PLACES')
  {
    /**
     * Ola's case, chat 57: his reserve keeper takes a substitute's place on
     * the bench, and the substitute goes to the reserves. Nobody's position
     * is decided by it, so the goalkeeper-for-goalkeeper rule does not
     * apply -- a keeper may replace a right-back on the bench. The eleven
     * is untouched and the bench stays seven.
     */
    fake.reset()
    const players = fake.tables.players as Row[]
    players.find((p) => p.id === 'p12')!.squad_role = 'Reserve'  // the keeper, in the reserves
    players.find((p) => p.id === 'p19')!.squad_role = 'Bench'    // an outfielder on the bench

    const XI = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11']
    const before = stateOf(fake)
    ok('the bench starts seven strong', before.bench.length, 7)
    ok('and holds no keeper',
      before.bench.filter((id) => players.find((p) => p.id === id)!.position === 'GK').length, 0)

    // the keeper takes p19's place; p19 goes to the reserves
    const bench = before.bench.map((id) => (id === 'p19' ? 'p12' : id))
    const res = await post(route, {
      formation: '4-4-2', tactic: 'balanced', startingXI: XI, bench,
      positions: XI.map((playerId) => ({ playerId, plays: null })),
    })
    ok('a keeper replacing an outfielder on the bench saves', [res.status, res.body.ok], [200, true])

    const after = stateOf(fake)
    ok('the keeper is a substitute now',
      players.find((p) => p.id === 'p12')!.squad_role, 'Bench')
    ok('the outfielder is a reserve now',
      players.find((p) => p.id === 'p19')!.squad_role, 'Reserve')
    ok('the bench is still seven', after.bench.length, 7)
    ok('and now holds a fit keeper',
      after.bench.filter((id) => players.find((p) => p.id === id)!.position === 'GK').length, 1)
    ok('the eleven never moved', after.xi, before.xi)
    ok('nobody was given a position', Object.values(after.plays).filter(Boolean), [])
    ok('nor did the other six substitutes move',
      after.bench.filter((id) => id !== 'p12').sort(),
      before.bench.filter((id) => id !== 'p19').sort())

    const back = await reloaded(route)
    ok('reopening keeps the keeper on the bench', back.bench.includes('p12'), true)
    ok('and the outfielder out of it', back.bench.includes('p19'), false)
    ok('and the eleven as it was', back.xi, before.xi)

    // the reverse direction works too
    const undo = await post(route, {
      formation: '4-4-2', tactic: 'balanced', startingXI: XI, bench: before.bench,
      positions: XI.map((playerId) => ({ playerId, plays: null })),
    })
    ok('putting it back is refused, because that bench loses its only keeper',
      [undo.status, undo.body.error],
      [400, 'Keep a fit goalkeeper among your substitutes. Swap him for one of your reserve keepers instead.'])
    ok('so the bench keeps its keeper', stateOf(fake).bench.includes('p12'), true)

    // swapping two OUTFIELD men between bench and reserves is ordinary
    const nowBench = stateOf(fake).bench
    const outfieldSwap = nowBench.map((id) => (id === 'p13' ? 'p20' : id))
    const plain = await post(route, {
      formation: '4-4-2', tactic: 'balanced', startingXI: XI, bench: outfieldSwap,
      positions: XI.map((playerId) => ({ playerId, plays: null })),
    })
    ok('an outfielder changing places with a reserve saves', [plain.status, plain.body.ok], [200, true])
    ok('he is a substitute', players.find((p) => p.id === 'p20')!.squad_role, 'Bench')
    ok('and the other a reserve', players.find((p) => p.id === 'p13')!.squad_role, 'Reserve')
    ok('the bench is still seven', stateOf(fake).bench.length, 7)
  }

  head('14. WHERE EACH MAN STANDS — two centre-backs, saved and read back')
  /**
   * The case the recording showed. Two men of the same position trade
   * places, so `positions` is identical before and after -- both still
   * play CB. Unless the PLACES are stored as well, the whole thing is
   * invisible to a save and dies with the page (Ola, 9 November).
   */
  {
    fake.reset()
    const players = fake.tables.players as Row[]
    const XI = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11']
    const BENCH = ['p12', 'p13', 'p14', 'p15', 'p16', 'p17', 'p18']
    const mine = XI.map((playerId, i) => ({ playerId, slot: i }))
    const sideOf = (places: { playerId: string; slot: number }[]) => ({
      formation: '4-4-2', tactic: 'balanced', startingXI: XI, bench: BENCH,
      positions: XI.map((playerId) => ({ playerId, plays: null })),
      places,
    })

    const first = await post(route, sideOf(mine))
    ok('an arrangement saves',
      [first.status, first.body.ok, first.body.placesSaved], [200, true, true])

    // p02 and p03 are the two centre-backs: they change places, nobody else does
    const swapped = mine.map((p) =>
      p.playerId === 'p02' ? { ...p, slot: 2 }
        : p.playerId === 'p03' ? { ...p, slot: 1 } : p)
    const again = await post(route, sideOf(swapped))
    ok('and so does the swap', [again.status, again.body.ok], [200, true])

    const back = await get(route)
    const where = Object.fromEntries(
      (back.players as Row[])
        .filter((p) => p.squad_role === 'Starting XI')
        .map((p) => [p.id as string, (p.pitch_slot as number | null) ?? null]),
    )
    ok('READING IT BACK PUTS THEM IN EACH OTHER’S PLACES',
      [where.p02, where.p03], [2, 1])
    ok('and nobody else moved',
      XI.filter((id) => id !== 'p02' && id !== 'p03').map((id) => where[id]),
      [0, 3, 4, 5, 6, 7, 8, 9, 10])
    ok('while what they play is untouched, which is what the engine reads',
      [stateOf(fake).plays.p02, stateOf(fake).plays.p03], [null, null])
    ok('a man outside the eleven holds no place',
      (players.find((p) => p.id === 'p19')!.pitch_slot as number | null) ?? null, null)

    const twice = await post(route, sideOf(mine.map((p) => ({ ...p, slot: 0 }))))
    ok('two men cannot be given one place',
      [twice.status, twice.body.error],
      [400, 'Two players cannot stand in the same place.'])
    const far = await post(route, sideOf([{ playerId: 'p01', slot: 11 }]))
    ok('and a place off the pitch is refused',
      [far.status, far.body.error], [400, 'That is not a place on the pitch.'])
  }

  head('15. WHEN THE ARRANGEMENT CANNOT BE STORED')
  /**
   * Ola, 9 November, reviewing the first version: "a failed read returns
   * null as though successful, individual update errors are ignored, and
   * the response sets placesSaved based on whether a payload was supplied.
   * The page can consequently announce 'Saved' when the arrangement was not
   * stored."
   *
   * All of that was true. These are the four ways it can go wrong, each
   * told apart from the others, because the mistake underneath was treating
   * every failure as the one harmless failure.
   */
  {
    const XI = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11']
    const BENCH = ['p12', 'p13', 'p14', 'p15', 'p16', 'p17', 'p18']
    const mine = XI.map((playerId, i) => ({ playerId, slot: i }))
    const sideOf = (places: { playerId: string; slot: number }[] | undefined) => ({
      formation: '4-4-2', tactic: 'attacking', startingXI: XI, bench: BENCH,
      positions: XI.map((playerId) => ({ playerId, plays: null })),
      ...(places ? { places } : {}),
    })

    // ---- a database that has never had migration 087 ---------------------
    fake.reset()
    fake.absent('players.pitch_slot', 'rpc:set_pitch_slots')
    {
      const body = await get(route)
      ok('AN OLDER DATABASE STILL LOADS THE SQUAD',
        [body.ok, (body.players as Row[]).length > 0], [true, true])
      ok('and says plainly that arrangements are off',
        (body.arrangements as { available: boolean }).available, false)
      ok('naming the migration rather than blaming the database',
        /087/.test(String((body.arrangements as { why: string }).why)), true)

      const saved = await post(route, sideOf(mine))
      ok('a save still goes through', [saved.status, saved.body.ok], [200, true])
      ok('AND DOES NOT CLAIM THE ARRANGEMENT WAS STORED', saved.body.placesSaved, false)
      ok('the side itself did save', stateOf(fake).tactic, 'attacking')
    }

    // ---- a read that fails for some OTHER reason -------------------------
    fake.reset()
    fake.breakOn({ select: 'pitch_slot' },
      { status: 500, code: '57P01', message: 'terminating connection due to administrator command' })
    {
      const body = await get(route)
      ok('a broken read still lets the squad load', body.ok, true)
      ok('but arrangements are off', (body.arrangements as { available: boolean }).available, false)
      ok('AND THE REASON IS THE DATABASE’S, NOT "087 IS MISSING"',
        [/087/.test(String((body.arrangements as { why: string }).why)),
          /terminating connection/.test(String((body.arrangements as { why: string }).why))],
        [false, true])
    }

    // ---- a write that fails for some OTHER reason ------------------------
    fake.reset()
    fake.breakOn({ rpc: 'set_pitch_slots' },
      { status: 500, code: '40001', message: 'could not serialize access due to concurrent update' })
    {
      const before = stateOf(fake)
      const saved = await post(route, sideOf(mine))
      ok('THE SAVE IS NOT REPORTED AS A SUCCESS', [saved.status, saved.body.ok], [400, false])
      ok('and it does not claim the arrangement was stored', saved.body.placesSaved, false)
      ok('the message says the side saved and the arrangement did not',
        [/side was saved/.test(String(saved.body.error)),
          /could not serialize/.test(String(saved.body.error))],
        [true, true])
      ok('which is true: the tactic really did save',
        [before.tactic, stateOf(fake).tactic], ['balanced', 'attacking'])
      ok('and not one man holds a place',
        (fake.tables.players as Row[]).filter((p) => p.pitch_slot !== null
          && p.pitch_slot !== undefined).length, 0)
    }

    // ---- an arrangement that does not cover the eleven -------------------
    fake.reset()
    {
      const before = stateOf(fake)
      const short = await post(route, sideOf(mine.slice(0, 10)))
      ok('AN ARRANGEMENT MISSING A MAN IS REFUSED',
        [short.status, short.body.error],
        [400, 'An arrangement must place all 11 of your eleven, not 10.'])
      ok('AND NOTHING AT ALL WAS WRITTEN FIRST',
        [stateOf(fake).tactic, fake.writes.length, fake.rpcs.length],
        [before.tactic, 0, 0])

      const twice = await post(route, sideOf(mine.map((p) => ({ ...p, slot: 0 }))))
      ok('two men in one place is refused before any write',
        [twice.status, twice.body.error, fake.rpcs.length],
        [400, 'Two players cannot stand in the same place.', 0])

      const doubled = await post(route, sideOf([
        ...mine.slice(0, 10), { playerId: 'p01', slot: 10 },
      ]))
      ok('a man given two places is refused before any write',
        [doubled.status, doubled.body.error, fake.rpcs.length],
        [400, 'A player was given two places.', 0])

      const far = await post(route, sideOf(
        mine.map((p) => (p.playerId === 'p01' ? { ...p, slot: 11 } : p))))
      ok('a place off the pitch is refused before any write',
        [far.status, far.body.error, fake.rpcs.length],
        [400, 'That is not a place on the pitch.', 0])

      const stranger = await post(route, sideOf(
        mine.map((p) => (p.playerId === 'p01' ? { playerId: 'p19', slot: 0 } : p))))
      ok('a man outside the eleven is refused before any write',
        [stranger.status, stranger.body.error, fake.rpcs.length],
        [400, 'One of those players is not in your Starting XI.', 0])
    }

    // ---- and the ordinary case still works, with the faults cleared ------
    fake.reset()
    {
      const saved = await post(route, sideOf(mine))
      ok('a mended database stores it and says so',
        [saved.status, saved.body.ok, saved.body.placesSaved], [200, true, true])
      const back = await get(route)
      ok('one call to the function, not eleven updates',
        fake.rpcs.filter((r) => r.name === 'set_pitch_slots').length, 1)
      ok('and every man came back in his place',
        (back.players as Row[])
          .filter((p) => p.squad_role === 'Starting XI')
          .map((p) => p.pitch_slot)
          .sort((a, b) => Number(a) - Number(b)),
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
      ok('and arrangements are reported as on',
        (back.arrangements as { available: boolean }).available, true)
    }
  }

  head('16. A FAULT IS NOT AN ABSENT MIGRATION')
  /**
   * Ola, 9 November, reviewing the second version: "{code:'42501',
   * message:'permission denied for function set_pitch_slots'} is classified
   * as an absent migration. A known permission error must never be
   * overridden by text mentioning the function."
   *
   * It was, and the fallback it came from was worse than that one example
   * suggests. plpgsql writes 'PL/pgSQL function set_pitch_slots(uuid,jsonb)
   * line 58' into the CONTEXT of every error raised anywhere inside the
   * function, so a regex looking for the function's name in the message
   * matched very nearly every real fault the function could produce --
   * timeouts, deadlocks, dropped connections, a revoked grant -- and
   * answered all of them with "arrangements are not switched on yet".
   *
   * That is the original bug wearing a different hat. A manager told
   * "arrangements are off" puts his swap down to a feature not being ready
   * and stops trying; a manager told the save failed presses Save again.
   *
   * So: the code is the evidence. These are the messages designed to fool
   * the prose, each of them now a reported failure.
   */
  {
    const XI = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11']
    const BENCH = ['p12', 'p13', 'p14', 'p15', 'p16', 'p17', 'p18']
    const mine = XI.map((playerId, i) => ({ playerId, slot: i }))
    const sideOf = (places: { playerId: string; slot: number }[] | undefined) => ({
      formation: '4-4-2', tactic: 'attacking', startingXI: XI, bench: BENCH,
      positions: XI.map((playerId) => ({ playerId, plays: null })),
      ...(places ? { places } : {}),
    })

    /** Every one of these names the function, and none is an absent migration. */
    const liars = [
      {
        what: 'a revoked grant',
        err: {
          status: 403, code: '42501',
          message: 'permission denied for function set_pitch_slots',
        },
        shows: /permission denied/,
      },
      {
        what: 'a statement timeout inside the function',
        err: {
          status: 500, code: '57014',
          message: 'canceling statement due to statement timeout\n'
            + 'CONTEXT:  SQL statement "update players p set pitch_slot = g.slot '
            + 'from (select (e->>\'playerId\')::uuid as player_id from '
            + 'jsonb_array_elements(p_places) e) g where p.id = g.player_id"\n'
            + 'PL/pgSQL function set_pitch_slots(uuid,jsonb) line 58 at SQL statement',
        },
        shows: /statement timeout/,
      },
      {
        what: 'a deadlock inside the function',
        err: {
          status: 500, code: '40P01',
          message: 'deadlock detected\n'
            + 'CONTEXT:  PL/pgSQL function set_pitch_slots(uuid,jsonb) line 58 at SQL statement',
        },
        shows: /deadlock detected/,
      },
      {
        what: 'the function existing twice over',
        err: {
          status: 300, code: 'PGRST203',
          message: 'Could not choose the best candidate function between: '
            + 'public.set_pitch_slots(p_club_id => uuid, p_places => jsonb), '
            + 'public.set_pitch_slots(p_club_id => uuid, p_places => json)',
        },
        shows: /best candidate function/,
      },
      {
        what: 'a failure carrying no code at all',
        err: {
          status: 500, code: '',
          message: 'column players.pitch_slot does not exist',
        },
        shows: /does not exist/,
      },
    ]

    for (const liar of liars) {
      fake.reset()
      fake.breakOn({ rpc: 'set_pitch_slots' }, liar.err)
      const saved = await post(route, sideOf(mine))
      ok(`${liar.what} IS A FAILURE, NOT A MISSING MIGRATION`,
        [saved.status, saved.body.ok, saved.body.placesSaved,
          (saved.body.arrangements as { available: boolean }).available],
        [400, false, false, true])
      ok('  the manager is told what actually went wrong',
        [liar.shows.test(String(saved.body.error)),
          /087/.test(String(saved.body.error))],
        [true, false])
      ok('  and no man was left holding a place',
        (fake.tables.players as Row[])
          .filter((p) => p.pitch_slot !== null && p.pitch_slot !== undefined).length, 0)
    }

    /**
     * The same two liars on the READ, where the cost of getting it wrong is
     * that the page hides the warning banner and goes on promising to keep a
     * swap it cannot keep.
     */
    for (const liar of liars.slice(0, 2)) {
      fake.reset()
      fake.breakOn({ select: 'pitch_slot' }, liar.err)
      const body = await get(route)
      ok(`on the read, ${liar.what} is the database's own reason`,
        [body.ok, (body.arrangements as { available: boolean }).available,
          liar.shows.test(String((body.arrangements as { why: string }).why)),
          /087/.test(String((body.arrangements as { why: string }).why))],
        [true, false, true, false])
    }

    /* ---- and the two that genuinely are an absent migration -------------- */
    fake.reset()
    fake.breakOn({ rpc: 'set_pitch_slots' }, {
      status: 404, code: 'PGRST202',
      message: 'Could not find the function public.set_pitch_slots(p_club_id, p_places) in the schema cache',
    })
    {
      const saved = await post(route, sideOf(mine))
      ok('AN ABSENT FUNCTION IS STILL AN ABSENT MIGRATION',
        [saved.status, saved.body.ok, saved.body.placesSaved,
          (saved.body.arrangements as { available: boolean }).available],
        [200, true, false, false])
      ok('  and it names 087', /087/.test(
        String((saved.body.arrangements as { why: string }).why)), true)
    }

    fake.reset()
    fake.breakOn({ select: 'pitch_slot' }, {
      status: 400, code: '42703', message: 'column players.pitch_slot does not exist',
    })
    {
      const body = await get(route)
      ok('AN ABSENT COLUMN IS STILL AN ABSENT MIGRATION',
        [body.ok, (body.arrangements as { available: boolean }).available,
          /087/.test(String((body.arrangements as { why: string }).why))],
        [true, false, true])
    }

    /* ---- a failed save can be retried, and the retry stores it ----------- */
    /**
     * "Preserve the manager's pending changes when saving fails, so they can
     * retry" (Ola, 9 November). The page keeps them because it only clears
     * what it is holding on a 200 -- section 15 of sim/squad-swap.ts has the
     * page's side of that. What is provable here is the other half: that the
     * identical arrangement, sent again once the fault has gone, is stored.
     */
    fake.reset()
    fake.breakOn({ rpc: 'set_pitch_slots' }, {
      status: 403, code: '42501',
      message: 'permission denied for function set_pitch_slots',
    })
    {
      const refused = await post(route, sideOf(mine))
      ok('A REFUSED SAVE LEAVES NOTHING BEHIND TO UNDO',
        [refused.status, refused.body.placesSaved,
          (fake.tables.players as Row[])
            .filter((p) => p.pitch_slot !== null && p.pitch_slot !== undefined).length],
        [400, false, 0])
      ok('  and invites the manager to try again',
        /Press Save again/.test(String(refused.body.error)), true)

      fake.mend()
      const again = await post(route, sideOf(mine))
      ok('  AND THE SAME ARRANGEMENT, SENT AGAIN, IS STORED',
        [again.status, again.body.ok, again.body.placesSaved], [200, true, true])
      const back = await get(route)
      ok('  with every man in the place he was given',
        (back.players as Row[])
          .filter((p) => p.squad_role === 'Starting XI')
          .map((p) => p.pitch_slot)
          .sort((a, b) => Number(a) - Number(b)),
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    }
  }

  head('VERDICT')
  console.log(`${pass} checks passed, ${fail} failed`)
  for (const f of failures) console.log('  FAIL  ' + f)
  await fake.close()
  process.exit(fail === 0 ? 0 : 1)
}

void main()
