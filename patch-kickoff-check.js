/**
 * Stops a match being played before its kickoff time.
 *
 * The fixtures page already hides the Play button until kickoff, but that is
 * a courtesy, not a rule -- anyone can call the route directly. Without this
 * check a manager could play all 38 rounds the moment the season started.
 *
 * Run once:  node patch-kickoff-check.js
 */

const fs = require('fs')
const path = 'app/api/play/route.ts'

let source = fs.readFileSync(path, 'utf8')

if (source.includes('has not kicked off yet')) {
  console.log('ALREADY PATCHED - no change made.')
  process.exit(0)
}

// 1. select the kickoff time along with the rest of the fixture
const selectBefore = `      .select('id, league_id, round, status, home_club_id, away_club_id')`
const selectAfter = `      .select('id, league_id, round, status, home_club_id, away_club_id, match_date')`

if (source.split(selectBefore).length - 1 !== 1) {
  console.log('FAILED - could not find the fixture query. Nothing changed.')
  process.exit(1)
}
source = source.replace(selectBefore, selectAfter)

// 2. refuse anything that has not kicked off yet
const guardBefore = `    // ---- claim it before doing any work ----------------------------------`

const guardAfter = `    // ---- has it kicked off? ----------------------------------------------
    // Checked here rather than only in the page. A hidden button is not a
    // rule; this is.
    if (match.match_date) {
      const kickoff = new Date(match.match_date).getTime()
      if (Number.isFinite(kickoff) && kickoff > Date.now()) {
        const when = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Africa/Lagos',
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date(match.match_date))

        return NextResponse.json(
          {
            ok: false,
            error: \`That match has not kicked off yet. It starts \${when} WAT.\`,
          },
          { status: 400 },
        )
      }
    }

    // ---- claim it before doing any work ----------------------------------`

if (source.split(guardBefore).length - 1 !== 1) {
  console.log('FAILED - could not find the claim block. Nothing changed.')
  process.exit(1)
}
source = source.replace(guardBefore, guardAfter)

fs.writeFileSync(path, source, 'utf8')
console.log('PATCHED OK - matches cannot be played early.')
