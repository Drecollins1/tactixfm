/**
 * run-rollover.js -- Tactix FM, chat 42
 *
 * Calls the rollover endpoint by hand and prints exactly what it says.
 *
 * Season 7's matches were all complete and 22:00 WAT had passed, but the
 * season had not rolled and nothing was in rollover_log -- so either the
 * scheduler never knocked, or the rollover failed and the error went nowhere.
 * This shows which.
 *
 *   node run-rollover.js            <- preview: what WOULD happen, changes nothing
 *   node run-rollover.js --apply    <- actually roll the season over
 *
 * It reads CRON_SECRET from .env.local, so run it in the project folder.
 */

const fs = require('fs')

const APPLY = process.argv.includes('--apply')
const SITE = process.argv.find((a) => a.startsWith('http')) || 'https://tactixfm.com'

function env(name) {
  for (const file of ['.env.local', '.env']) {
    let text = ''
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      const at = line.indexOf('=')
      if (at < 1 || line.trim().startsWith('#')) continue
      if (line.slice(0, at).trim() !== name) continue
      return line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
    }
  }
  return ''
}

async function main() {
  const secret = env('CRON_SECRET')
  if (!secret) {
    console.log('Could not find CRON_SECRET in .env.local. Nothing was done.')
    process.exit(1)
  }

  const url = `${SITE}/api/rollover`
  console.log(`${APPLY ? 'Applying' : 'Previewing'} at ${url}`)

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
    body: JSON.stringify({ mode: APPLY ? 'apply' : 'preview' }),
  })

  const text = await res.text()
  console.log(`\nHTTP ${res.status}\n`)

  try {
    const body = JSON.parse(text)
    if (body.error) console.log('ERROR:', body.error)
    if (body.reason) console.log('REASON:', body.reason)
    if (body.ready !== undefined) console.log('ready:', body.ready)
    if (body.remainingMatches !== undefined) console.log('matches left:', body.remainingMatches)
    if (body.rolled !== undefined) console.log('rolled:', body.rolled)
    if (body.result) console.log('result:', JSON.stringify(body.result))
    if (body.aged) console.log('aged:', JSON.stringify(body.aged).slice(0, 300))
    if (body.summary && body.summary.eligibility) {
      console.log('eligibility decisions:', body.summary.eligibility.length)
    }
  } catch {
    console.log(text.slice(0, 1500))
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
