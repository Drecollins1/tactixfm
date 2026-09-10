/**
 * Fixes the bottom nav covering the last row of content.
 *
 * The spacer div did not work: every page sets min-height 100dvh, so the
 * page fills the screen and the spacer lands underneath the fixed bar rather
 * than pushing content clear of it. Padding the body works regardless of what
 * any individual page does with its own height.
 *
 * Run once:  node patch-nav-overlap.js
 */

const fs = require('fs')
const path = 'components/Nav.tsx'

let source = fs.readFileSync(path, 'utf8')

if (source.includes('body.ce-has-nav')) {
  console.log('ALREADY PATCHED - no change made.')
  process.exit(0)
}

const edits = [
  {
    label: 'remove spacer element',
    before: `    <>
      <div className="ce-nav-spacer" />
      <nav className="ce-nav" aria-label="Main">`,
    after: `    <>
      <nav className="ce-nav" aria-label="Main">`,
  },
  {
    label: 'pad the body instead',
    before: `.ce-nav-spacer { height: 4rem; }`,
    after: `/* Keeps the last row of any page clear of the fixed bar. Applied to the
   body so it works no matter what height an individual page sets. */
body.ce-has-nav { padding-bottom: 4rem; }`,
  },
]

for (const e of edits) {
  const hits = source.split(e.before).length - 1
  if (hits !== 1) {
    console.log(`FAILED at "${e.label}" - expected 1 match, found ${hits}. Nothing changed.`)
    process.exit(1)
  }
  source = source.replace(e.before, e.after)
}

// add and remove the body class as the bar appears and disappears
const hookBefore = `  if (!checked || !signedIn) return null
  if (HIDE_ON.includes(pathname)) return null`

const hookAfter = `  // the class is what creates the space at the foot of the page
  useEffect(() => {
    const show = checked && signedIn && !HIDE_ON.includes(pathname)
    document.body.classList.toggle('ce-has-nav', show)
    return () => document.body.classList.remove('ce-has-nav')
  }, [checked, signedIn, pathname])

  if (!checked || !signedIn) return null
  if (HIDE_ON.includes(pathname)) return null`

if (source.split(hookBefore).length - 1 !== 1) {
  console.log('FAILED at "body class hook" - guard block not found. Nothing changed.')
  process.exit(1)
}

source = source.replace(hookBefore, hookAfter)

fs.writeFileSync(path, source, 'utf8')
console.log('PATCHED OK - nav no longer covers content.')
