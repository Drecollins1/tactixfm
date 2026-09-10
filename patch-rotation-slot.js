/**
 * One-off patch: make leagueCreator.ts save each club's rotation_slot.
 *
 * clubIds is already ordered with the pivot club first, so the array index
 * IS the rotation slot. We just need to write it down instead of relying on
 * it staying implicit.
 *
 * Run once:  node patch-rotation-slot.js
 */

const fs = require('fs')
const path = 'lib/leagueCreator.ts'

const before = `    clubIds.map((club_id) => ({
      league_id: leagueId,
      club_id,`

const after = `    clubIds.map((club_id, i) => ({
      league_id: leagueId,
      club_id,
      rotation_slot: i + 1,`

const source = fs.readFileSync(path, 'utf8')

if (source.includes('rotation_slot')) {
  console.log('ALREADY PATCHED - no change made.')
  process.exit(0)
}

const occurrences = source.split(before).length - 1

if (occurrences !== 1) {
  console.log(`FAILED - expected to find the target text once, found ${occurrences}.`)
  console.log('Nothing was changed. Report this number back.')
  process.exit(1)
}

fs.writeFileSync(path, source.replace(before, after), 'utf8')
console.log('PATCHED OK - rotation_slot added.')
