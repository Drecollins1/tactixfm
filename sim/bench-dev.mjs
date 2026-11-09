/**
 * Tactix FM — run the app against the bench (chat 60)
 *
 *   node sim/bench-dev.mjs              a worktree with only bench keys in it
 *   node sim/bench-dev.mjs --in-repo    the repository, with keys injected
 *   node sim/bench-dev.mjs --clean      remove the worktree
 *
 * WHAT IT IS FOR. Two pages -- the league table and the fixtures list --
 * can only be seen signed in, and they have changes in them that need
 * looking at rather than asserting: an F column that must not crowd a
 * phone, and a line under a fixture row that must wrap rather than push
 * the score off the edge. Production has neither the columns nor a forfeit
 * to show, and a real manager's credentials are not mine to use.
 *
 * ---------------------------------------------------------------------
 * WHATEVER MODE YOU USE, OPEN /dev/host FIRST.
 *
 * The first version of this file set the Supabase variables in the child
 * process's environment and ran `next dev` in the repository. The browser
 * signed in to the BENCH -- NEXT_PUBLIC_* are inlined at compile time and
 * took the injected values -- while the server rejected that session as
 * expired, because the server runtime had read .env.local. And .env.local
 * IS PRODUCTION.
 *
 * So for a few page loads the app in front of me held a bench session in
 * the browser and a production connection on the server. Nothing was
 * written, because none of those pages writes. That is luck, not a
 * safeguard, and the single symptom was a 401 that read like an expired
 * login.
 *
 * /dev/host now says which database the SERVER reached, in one line, and
 * it is the first thing to look at in either mode.
 *
 * THE DEFAULT MODE removes the ambiguity rather than managing it: a git
 * worktree of the current HEAD with an .env.local holding the bench and
 * nothing else. There is no production credential in that directory for
 * any precedence rule to find.
 * ---------------------------------------------------------------------
 */
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'
const PORT = 3100
const WORKTREE = join(tmpdir(), 'tactix-bench-preview')

const repo = process.cwd()
const sh = (cmd, args, opts = {}) =>
  spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32', ...opts })

/* -------------------------------------------------------------- --clean */

if (process.argv.includes('--clean')) {
  sh('git', ['worktree', 'remove', '--force', `"${WORKTREE}"`], { cwd: repo })
  if (existsSync(WORKTREE)) rmSync(WORKTREE, { recursive: true, force: true })
  sh('git', ['worktree', 'prune'], { cwd: repo })
  console.log(existsSync(WORKTREE) ? `could not remove ${WORKTREE}` : 'worktree removed')
  process.exit(0)
}

/* -------------------------------------------------------------- the gate */

const test = {}
for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  test[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}

const url = test.TEST_SUPABASE_URL ?? ''
if (!url.includes(BENCH_REF) || url.includes(PRODUCTION_REF)) {
  console.error(`REFUSING TO START: TEST_SUPABASE_URL is not the bench (${BENCH_REF}).`)
  console.error(`  got: ${url || '(empty)'}`)
  process.exit(2)
}
if (!test.TEST_SUPABASE_ANON_KEY || !test.TEST_SUPABASE_SECRET_KEY) {
  console.error('REFUSING TO START: the bench keys are missing from .env.test.local.')
  process.exit(2)
}

const BENCH_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: url,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: test.TEST_SUPABASE_ANON_KEY,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: test.TEST_SUPABASE_ANON_KEY,
  SUPABASE_SECRET_KEY: test.TEST_SUPABASE_SECRET_KEY,
  CRON_SECRET: 'bench-only-not-a-secret',
  TACTIX_ENFORCE_SHORT_SIDES: '1',
}

const start = (cwd, env) => {
  const child = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['next', 'dev', '--port', String(PORT)],
    { cwd, env, stdio: 'inherit', shell: process.platform === 'win32' },
  )
  child.on('exit', (code) => process.exit(code ?? 0))
}

/* ------------------------------------------------------------ --in-repo */

if (process.argv.includes('--in-repo')) {
  console.log('--in-repo: running IN THE REPOSITORY, where .env.local is PRODUCTION.')
  console.log(`OPEN http://localhost:${PORT}/dev/host FIRST and read which database answered.`)
  start(repo, { ...process.env, ...BENCH_ENV, PORT: String(PORT) })
} else {
  /* --------------------------------------------------------- the worktree */

  if (!existsSync(join(WORKTREE, 'package.json'))) {
    if (existsSync(WORKTREE)) rmSync(WORKTREE, { recursive: true, force: true })
    // --detach, because the branch is checked out in the repository and a
    // worktree may not take the same branch twice. HEAD is what is tested.
    const add = sh('git', ['worktree', 'add', '--detach', `"${WORKTREE}"`, 'HEAD'], { cwd: repo })
    if (add.status !== 0) {
      console.error('could not create the worktree:')
      console.error(add.stderr || add.stdout)
      process.exit(1)
    }
    console.log(`worktree at ${WORKTREE}`)
  } else {
    const head = sh('git', ['rev-parse', 'HEAD'], { cwd: repo }).stdout.trim()
    sh('git', ['checkout', '--detach', head], { cwd: WORKTREE })
    console.log(`worktree reused, now at ${head.slice(0, 8)}`)
  }

  /**
   * A REAL INSTALL, not a link. A junction to the repository's
   * node_modules is what a sane person would reach for, and Turbopack
   * refuses it: "Symlink [project]/node_modules is invalid, it points out
   * of the filesystem root". So the worktree gets its own, from the warm
   * npm cache, which takes a minute the first time and nothing after.
   */
  if (!existsSync(join(WORKTREE, 'node_modules', 'next'))) {
    console.log('installing the worktree\'s packages (once; from the npm cache)...')
    const install = sh('npm', ['install', '--no-audit', '--no-fund', '--silent'],
      { cwd: WORKTREE, stdio: 'inherit', timeout: 15 * 60 * 1000 })
    if (!existsSync(join(WORKTREE, 'node_modules', 'next'))) {
      console.error('npm install did not produce node_modules/next:')
      console.error(install.stderr || install.stdout || '(no output)')
      process.exit(1)
    }
  }

  /**
   * THE ONLY ENVIRONMENT IN THAT DIRECTORY. .env.local is gitignored, so
   * the worktree did not inherit the repository's -- this is written from
   * scratch and names the bench alone. Whatever Next reads, and in
   * whatever order, there is no production credential to find.
   */
  writeFileSync(join(WORKTREE, '.env.local'),
    `# Written by sim/bench-dev.mjs. THE BENCH (${BENCH_REF}), never production.\n`
    + Object.entries(BENCH_ENV).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', 'utf8')

  console.log(`Tactix FM dev on port ${PORT}, against the BENCH (${BENCH_REF}).`)
  console.log('Production credentials do not exist in that directory.')
  console.log(`Check http://localhost:${PORT}/dev/host before anything else.`)

  /**
   * THE WHOLE ENVIRONMENT, MINUS EVERY SUPABASE VARIABLE.
   *
   * The first version handed the child a hand-picked environment -- PATH,
   * SystemRoot, TEMP and a few others -- on the reasoning that less is
   * safer. It could not make an outbound request: every call to Supabase
   * came back `fetch failed`, which surfaced as a 401 that read exactly
   * like an expired login. Stripping an environment down to what you
   * think a program needs is a guess, and this one was wrong.
   *
   * So the child gets everything, and the Supabase names are deleted
   * instead. That is the only thing that has to be controlled: those four
   * variables are the difference between the bench and production, and
   * the worktree's own .env.local supplies them. Nothing can leak in,
   * because there is nothing left to leak.
   */
  const clean = { ...process.env, NODE_ENV: 'development', PORT: String(PORT) }
  for (const key of Object.keys(clean)) {
    if (/SUPABASE/i.test(key)) delete clean[key]
  }
  start(WORKTREE, clean)
}
