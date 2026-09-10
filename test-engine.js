/**
 * Smoke test for the match engine.
 *
 * Sends two small but legal squads and prints what comes back, so we know
 * the exact response shape before writing anything that depends on it.
 *
 * Run:  node test-engine.js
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

async function main() {
  console.log('Calling the engine. Free Render services sleep, so the first')
  console.log('call can take up to a minute.\n')

  const started = Date.now()

  const res = await fetch(ENGINE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      homeTeam: team('Kaduna Kings', 'balanced'),
      awayTeam: team('Abuja Kings', 'defensive'),
    }),
  })

  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  console.log(`HTTP ${res.status} in ${seconds}s\n`)

  const body = await res.json()

  if (!res.ok) {
    console.log('REJECTED:')
    console.log(JSON.stringify(body, null, 2))
    return
  }

  console.log('TOP-LEVEL KEYS:', Object.keys(body).join(', '))
  console.log('')

  // print the whole thing, but trim long arrays so the output stays readable
  const trimmed = JSON.parse(JSON.stringify(body))
  for (const [key, value] of Object.entries(trimmed)) {
    if (Array.isArray(value) && value.length > 4) {
      console.log(`${key}: array of ${value.length}, first 3:`)
      console.log(JSON.stringify(value.slice(0, 3), null, 2))
      console.log('')
    } else {
      console.log(`${key}:`, JSON.stringify(value, null, 2))
      console.log('')
    }
  }
}

main().catch((err) => {
  console.log('FAILED TO REACH THE ENGINE:')
  console.log(err.message)
})
