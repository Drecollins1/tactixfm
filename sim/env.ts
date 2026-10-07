/**
 * Tactix FM — .env.local into process.env, before anything else loads
 *
 * Imported for its side effect and nothing else. Several modules under lib/
 * build a Supabase client at import time, and that refuses to exist without a
 * URL -- so a measurement of pure functions that happen to live in the same
 * file as a database call cannot even load without this. Import it FIRST:
 * modules are evaluated in the order they are imported.
 */

import { readFileSync } from 'node:fs'

for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  const key = line.slice(0, at).trim()
  if (!process.env[key]) {
    process.env[key] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
  }
}
