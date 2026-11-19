/**
 * Tactix FM — hand the bench dev server a signed-in session, without the
 * credential passing through a terminal
 *
 *   npx --yes tsx sim/bench-signin-page.ts          write the page
 *   npx --yes tsx sim/bench-signin-page.ts clean    remove it
 *
 * THE BENCH ONLY (zmbyehqbmvbooxrhxhkw), and only ever the throwaway account
 * sim/bench-squad-account.ts made.
 *
 * WHY IT EXISTS. The squad screen cannot be checked signed out -- the page
 * reads the manager's own club -- and typing a password into a browser I am
 * driving puts that password in the transcript of whatever is driving it.
 * So the sign-in happens HERE, where the credential is read from the
 * gitignored file and never printed, and what reaches the browser is a
 * session the Supabase client itself issued.
 *
 * WHAT IT WRITES, AND THAT IT MUST BE REMOVED. public/__bench-signin.html,
 * served by the dev server at /__bench-signin.html. It holds a short-lived
 * bench access token, so `clean` deletes it and the file name is in
 * .gitignore. It is not a route, not imported by anything, and nothing in
 * the app looks for it.
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { assertBenchHttpUrl, BENCH_REF } from './benchOnly'

const PAGE = 'public/__bench-signin.html'
const CLEAN = process.argv.includes('clean')

function read(file: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at < 1 || line.trim().startsWith('#')) continue
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
  }
  return out
}

async function main() {
  if (CLEAN) {
    if (existsSync(PAGE)) rmSync(PAGE)
    console.log(existsSync(PAGE) ? 'could not remove ' + PAGE : PAGE + ' removed')
    return
  }

  const test = read('.env.test.local')
  const url = test.TEST_SUPABASE_URL ?? ''
  assertBenchHttpUrl(url)
  const who = read('.bench-test-account.local')
  if (!who.EMAIL || !who.PASSWORD) {
    throw new Error('.bench-test-account.local is incomplete: run sim/bench-squad-account.ts setup')
  }

  const anon = createClient(url, test.TEST_SUPABASE_ANON_KEY ?? '', {
    auth: { persistSession: false },
  })
  const { data, error } = await anon.auth.signInWithPassword({
    email: who.EMAIL, password: who.PASSWORD,
  })
  if (error || !data.session) throw new Error('sign-in failed: ' + (error?.message ?? 'no session'))

  const key = 'sb-' + BENCH_REF + '-auth-token'
  const to = process.argv.find((a) => a.startsWith('/')) ?? '/squad'

  /* The session is written by the page, so it never crosses a terminal. */
  const html = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
    + '<title>bench sign-in</title></head><body>'
    + '<p>Signing in to the bench as the throwaway test account...</p>'
    + '<script id="s" type="application/json">'
    + JSON.stringify(data.session).replace(/</g, '\\u003c')
    + '</script><script>\n'
    + 'try {\n'
    + '  localStorage.setItem(' + JSON.stringify(key) + ', document.getElementById("s").textContent);\n'
    + '  location.replace(' + JSON.stringify(to) + ');\n'
    + '} catch (e) { document.body.textContent = "could not store the session: " + e; }\n'
    + '</script></body></html>\n'
  writeFileSync(PAGE, html, 'utf8')

  console.log('signed in as the bench test account (' + BENCH_REF + ')')
  console.log('open  http://localhost:3100/__bench-signin.html   -> redirects to ' + to)
  console.log('then  npx --yes tsx sim/bench-signin-page.ts clean')
}

void main().catch((e) => { console.error(String(e instanceof Error ? e.message : e)); process.exit(1) })
