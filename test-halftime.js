/**
 * Checks the half-time fix.
 *
 * Before the fix, minutes 46 to 49 were simulated twice: once as first-half
 * stoppage, then again at the start of the second half. Goals in those
 * minutes counted twice.
 *
 * This prints the minutes around half time in order, and checks whether the
 * minute numbers ever go backwards -- which is what duplication looks like.
 *
 * Run:  node test-halftime.js
 */

const ENGINE = 'https://club-empire-engine.onrender.com/api/simulate-match'

function team(name, tactic) {
  return {
    name,
    formation: '4-4-2',
    tactic,
    players: [
      { name: 'A. Okafor', position: 'GK', rating: 58 },
      { name: 'B. Eze', position: 'CB', rating: 57 },
      { name: 'C. Diallo', position: 'CB', rating: 56 },
      { name: 'D. Musa', position: 'LB', rating: 55 },
      { name: 'E. Taiwo', position: 'RB', rating: 55 },
      { name: 'F. Mensah', position: 'CM', rating: 60 },
      { name: 'G. Toure', position: 'CM', rating: 59 },
      { name: 'H. Keita', position: 'LM', rating: 56 },
      { name: 'I. Owusu', position: 'RM', rating: 56 },
      { name: 'J. Dlamini', position: 'ST', rating: 61 },
      { name: 'K. Ndlovu', position: 'ST', rating: 58 },
    ],
  }
}

async function once(run) {
  const res = await fetch(ENGINE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      homeTeam: team('Home', 'balanced'),
      awayTeam: team('Away', 'balanced'),
    }),
  })

  const body = await res.json()
  const events = body.events ?? []

  // does the minute ever go backwards?
  let backwards = 0
  for (let i = 1; i < events.length; i++) {
    if (events[i].minute < events[i - 1].minute) backwards++
  }

  // do the goal events add up to the reported score?
  const goalTypes = ['goal', 'own_goal', 'penalty_goal']
  const homeGoals = events.filter(
    (e) => goalTypes.includes(e.type) && e.team === 'home',
  ).length
  const awayGoals = events.filter(
    (e) => goalTypes.includes(e.type) && e.team === 'away',
  ).length

  const scoreMatches =
    homeGoals === body.homeScore && awayGoals === body.awayScore

  return { run, backwards, scoreMatches, body, events }
}

async function main() {
  console.log('Running 5 matches and checking the minute order.\n')

  let anyBackwards = 0
  let anyMismatch = 0
  let sample = null

  for (let i = 1; i <= 5; i++) {
    const r = await once(i)
    if (r.backwards > 0) anyBackwards++
    if (!r.scoreMatches) anyMismatch++
    if (i === 1) sample = r

    console.log(
      `Match ${i}: ${r.body.homeScore}-${r.body.awayScore}, ` +
        `${r.events.length} events, ` +
        `minutes go backwards ${r.backwards} time(s), ` +
        `score matches events: ${r.scoreMatches ? 'yes' : 'NO'}`,
    )
  }

  console.log('')
  console.log(`Matches with out-of-order minutes: ${anyBackwards} of 5`)
  console.log(`Matches where the score did not match the events: ${anyMismatch} of 5`)
  console.log('')

  console.log('Minutes 42 to 52 from match 1:')
  for (const e of sample.events) {
    if (e.minute >= 42 && e.minute <= 52) {
      console.log(`  ${e.minute}'  ${e.type}`)
    }
  }
}

main().catch((err) => {
  console.log('FAILED TO REACH THE ENGINE:')
  console.log(err.message)
})
