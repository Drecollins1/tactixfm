// install-rename.js
//   node install-rename.js
//
// Club Empire becomes TACTIX FM (chat 40).
//
// The name changes everywhere it is written in the code: the wordmark at the
// top of every page, the browser tab, the homepage copy, the footer, and the
// comments at the top of every file.
//
// WHAT IT DOES NOT TOUCH, deliberately:
//   - the repo and the folder, both still called club-empire. Nobody sees
//     them, and renaming means a new Vercel project and re-entering every
//     environment variable.
//   - club-empire-sigma.vercel.app, which still works and still points here.
//   - the SQL migrations, which are a RECORD of what was run and when. Editing
//     them would be rewriting history.
//   - node_modules, .next, .git, and the install-*.js scripts.
//
// It prints every file it changes and how many mentions it replaced, so you
// can see exactly what happened. Run it twice and it will find nothing.

const fs = require('fs')
const path = require('path')

const FROM = 'Club Empire'
const TO = 'Tactix FM'

const LOOK_IN = ['app', 'components', 'lib']
const EXTENSIONS = ['.ts', '.tsx']
const SKIP = new Set(['node_modules', '.next', '.git', 'out', 'supabase'])

function walk(dir, found = []) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return found
  }
  for (const e of entries) {
    if (SKIP.has(e.name)) continue
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full, found)
    else if (EXTENSIONS.includes(path.extname(e.name))) found.push(full)
  }
  return found
}

const files = []
for (const dir of LOOK_IN) {
  if (fs.existsSync(dir)) walk(dir, files)
}

if (files.length === 0) {
  console.log('STOPPED. No app, components or lib folder here.')
  console.log('  Are you in C:\\Users\\adija\\Documents\\club-empire ?')
  process.exit(1)
}

let changedFiles = 0
let changedMentions = 0

for (const file of files) {
  const before = fs.readFileSync(file, 'utf8')
  if (!before.includes(FROM)) continue

  const count = before.split(FROM).length - 1
  fs.writeFileSync(file, before.split(FROM).join(TO))
  console.log(`  ${String(count).padStart(3)}x  ${file}`)
  changedFiles++
  changedMentions += count
}

if (changedFiles === 0) {
  console.log('Nothing to change: no mention of "' + FROM + '" found.')
} else {
  console.log('')
  console.log(`DONE. ${changedMentions} mentions in ${changedFiles} files.`)
  console.log('Check the browser tab and the top of any page.')
}
