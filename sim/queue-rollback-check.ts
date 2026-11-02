/**
 * Tactix FM — what a rollback of 078 would throw away
 *
 *   npx --yes tsx sim/queue-rollback-check.ts            (the bench)
 *   TARGET=production npx --yes tsx sim/queue-rollback-check.ts
 *
 * READ-ONLY. Three counts and a list; nothing written anywhere.
 *
 * Ola: "Ensure a rollback cannot silently discard pending substitutions
 * during an active match."
 *
 * Dropping home_queue and away_queue destroys every change a manager has
 * confirmed and the engine has not yet made. No result, no counter and no
 * player moves -- a queue is a list of intentions -- but a manager who
 * queued three changes and saw none of them happen has been let down just
 * the same, and would have no way of knowing why.
 *
 * So the rollback is not a bare DROP. It is: run this, read it, and only
 * then decide. It exits 1 when anything is waiting, so it can gate a
 * script as well as a person.
 */
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const say = (s = '') => console.log(s)
const target = process.env.TARGET ?? 'bench'

const env = Object.fromEntries(
  fs.readFileSync(target === 'production' ? '.env.local' : '.env.test.local', 'utf8')
    .split('\n').filter((l) => l.includes('='))
    .map((l) => {
      const i = l.indexOf('=')
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]
    }),
)
const url = target === 'production' ? env.NEXT_PUBLIC_SUPABASE_URL : env.TEST_SUPABASE_URL
const key = target === 'production' ? env.SUPABASE_SECRET_KEY : env.TEST_SUPABASE_SECRET_KEY
if (!url || !key) throw new Error(`No credentials for ${target}`)

const db = createClient(url, key, { auth: { persistSession: false } })

interface MatchRow {
  id: string
  status: string
  home_club_id: string
  away_club_id: string
  home_queue: { subs?: unknown[] } | null
  away_queue: { subs?: unknown[] } | null
}

;(async () => {
  say(`ROLLBACK CHECK FOR 078   ${new Date().toISOString()}`)
  say(`   ${target}: ${url}`)

  const { data, error } = await db.from('matches')
    .select('id, status, home_club_id, away_club_id, home_queue, away_queue')
    .eq('status', 'live')
  if (error) {
    if (error.message.includes('home_queue')) {
      say()
      say('   The columns are not there. 078 has not been applied here, so')
      say('   there is nothing to roll back and nothing to lose.')
      return
    }
    throw error
  }

  const live = (data ?? []) as MatchRow[]
  const waiting = live.filter((m) =>
    (m.home_queue?.subs?.length ?? 0) > 0 || (m.away_queue?.subs?.length ?? 0) > 0)

  say()
  say(`   live matches          ${live.length}`)
  say(`   with changes waiting  ${waiting.length}`)

  if (waiting.length === 0) {
    say()
    say('   Nothing is waiting. The rollback at the foot of the migration')
    say('   discards nothing a manager is expecting:')
    say()
    say('     drop function if exists public.flush_sub_queue(uuid, integer);')
    say('     drop function if exists public.set_sub_queue(uuid, uuid, jsonb);')
    say('     alter table public.matches drop column if exists home_queue;')
    say('     alter table public.matches drop column if exists away_queue;')
    return
  }

  say()
  say('   THESE WOULD BE THROWN AWAY:')
  for (const m of waiting) {
    const names = async (ids: string[]) => {
      const { data: p } = await db.from('players').select('id, name').in('id', ids)
      return new Map((p ?? []).map((x) => [x.id as string, x.name as string]))
    }
    for (const side of ['home', 'away'] as const) {
      const q = (side === 'home' ? m.home_queue : m.away_queue) as
        { subs?: { off: string; on: string }[] } | null
      if (!q?.subs?.length) continue
      const who = await names(q.subs.flatMap((s) => [s.off, s.on]))
      say(`   match ${m.id}  ${side}`)
      for (const s of q.subs) {
        say(`      ${who.get(s.off) ?? s.off}  ->  ${who.get(s.on) ?? s.on}`)
      }
    }
  }
  say()
  say('   DO NOT DROP THE COLUMNS YET. Either wait for these matches to')
  say('   finish -- a queue dies with its match -- or tell those managers.')
  say('   Nothing is corrupted by waiting: the code reads the queue through')
  say('   hasQueue(), which is simply false when the columns are gone.')
  process.exit(1)
})().catch((e) => { console.error(e); process.exit(2) })
