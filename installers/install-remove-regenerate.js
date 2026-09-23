// install-remove-regenerate.js
//   node install-remove-regenerate.js
//
// Removes /api/regenerate-attributes (chat 40).
//
// It was a one-off: it rebuilt every player's attributes at his existing
// rating when profiles were introduced. It did that job on 14 September and
// has no reason to exist again.
//
// Leaving it deployed means a live endpoint that can rewrite every player in
// the database in seven seconds. It is behind CRON_SECRET, but a secret is one
// leak away from being no protection at all, and a tool that is never meant to
// run again should not be reachable. Git remembers it if it is ever needed.
//
// Deletes 1 file. Checks first; changes nothing unless it finds what it expects.

const fs = require('fs')
const path = require('path')

const TARGET = 'app/api/regenerate-attributes/route.ts'
const MUST_CONTAIN = 'Give existing players a profile'

if (!fs.existsSync(TARGET)) {
  console.log('STOPPED. Nothing was changed.')
  console.log('  - already removed, or never installed: ' + TARGET)
  process.exit(0)
}

if (!fs.readFileSync(TARGET, 'utf8').includes(MUST_CONTAIN)) {
  console.log('STOPPED. Nothing was changed.')
  console.log('  - this is not the file this expects: ' + TARGET)
  console.log('    (refusing to delete a file it does not recognise)')
  process.exit(1)
}

fs.unlinkSync(TARGET)
console.log('removed  ' + TARGET)

// take the empty folder with it
const dir = path.dirname(TARGET)
if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
  fs.rmdirSync(dir)
  console.log('removed  ' + dir + '  (empty)')
}

console.log('DONE. The endpoint is gone; redeploy to take it off the live site.')
