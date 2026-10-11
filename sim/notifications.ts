/**
 * Tactix FM — did the notifications actually get written, and to the right
 * people?  (057)
 *
 * Read only. Every number here comes out of the database as it stands; the
 * script writes nothing, because the thing being checked is other managers'
 * inboxes.
 *
 *   npx tsx sim/notifications.ts
 */

import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

let bad = 0
function check(what: string, ok: boolean, saw = '') {
  if (!ok) bad++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${what}${saw ? '  ->  ' + saw : ''}`)
}

async function main() {
  const { data: probe, error: tableErr } = await db.from('notifications').select('id').limit(1)
  void probe
  if (tableErr) {
    console.log('migration 057 has NOT been applied:', tableErr.message)
    process.exit(1)
  }

  const { data: ns } = await db
    .from('notifications')
    // subject_id matters: every check below pairs a notification with the
    // friendly it is about, and leaving it out of the select made all four
    // of them fail against rows that were in fact correct
    .select('id, club_id, kind, title, body, href, subject_id, read_at, created_at')
    .order('created_at', { ascending: true })

  const { data: cs } = await db.from('clubs').select('id, name, claimed_by')
  const name = new Map((cs ?? []).map((c) => [c.id as string, c.name as string]))
  const managed = new Set((cs ?? []).filter((c) => c.claimed_by).map((c) => c.id as string))

  console.log('=== EVERY NOTIFICATION IN THE DATABASE ===')
  for (const n of ns ?? []) {
    console.log(
      ` ${String(name.get(n.club_id as string)).padEnd(16)} ${String(n.kind).padEnd(20)}` +
        ` ${n.read_at ? 'read  ' : 'UNREAD'}  ${n.href}`,
    )
    console.log(`   "${n.body}"`)
  }
  console.log(' total:', (ns ?? []).length)

  console.log('\n=== THE ONE OLA DID NOT GET ===')
  const { data: acc } = await db
    .from('friendlies')
    .select('id, from_club_id, to_club_id, status, kickoff_at, match_id')
    .in('status', ['accepted', 'played'])
  for (const f of acc ?? []) {
    const got = (ns ?? []).find(
      (n) => n.club_id === f.from_club_id && n.kind === 'friendly_accepted' && n.subject_id === f.id,
    ) as { body?: string } | undefined
    check(
      `${name.get(f.from_club_id as string)} was told ${name.get(f.to_club_id as string)} accepted`,
      Boolean(got),
    )
    if (got) console.log(`        "${got.body}"`)
    // and the man who did the accepting is NOT told about his own answer
    check(
      `${name.get(f.to_club_id as string)} was not told about his own acceptance`,
      !(ns ?? []).some(
        (n) => n.club_id === f.to_club_id && n.kind === 'friendly_accepted' && n.subject_id === f.id,
      ),
    )
  }

  console.log('\n=== ONLY THE RIGHT CLUBS, AND NO DUPLICATES ===')
  const seen = new Set<string>()
  let dupes = 0
  for (const n of ns ?? []) {
    const k = `${n.club_id}|${n.kind}|${n.subject_id}`
    if (seen.has(k)) dupes++
    seen.add(k)
  }
  check('no duplicate club+kind+subject', dupes === 0, String(dupes))
  check(
    'every notification belongs to a club somebody actually manages',
    (ns ?? []).every((n) => managed.has(n.club_id as string)),
  )

  // a notification may only be about a friendly one of its own clubs is in
  const { data: all } = await db.from('friendlies').select('id, from_club_id, to_club_id')
  const party = new Map((all ?? []).map((f) => [f.id as string, [f.from_club_id, f.to_club_id]]))
  check(
    'no club was told about a friendly it is not part of',
    (ns ?? []).every((n) => {
      const p = party.get(n.subject_id as string)
      return !p || p.includes(n.club_id as string)
    }),
  )

  console.log('\n=== EACH FLOW, FROM THE STATE ITS FRIENDLY IS IN ===')
  const { data: fs } = await db.from('friendlies').select('id, from_club_id, to_club_id, status')
  const want: Record<string, { club: 'from' | 'to'; kind: string }[]> = {
    pending: [{ club: 'to', kind: 'friendly_challenge' }],
    accepted: [{ club: 'from', kind: 'friendly_accepted' }],
    rejected: [{ club: 'from', kind: 'friendly_rejected' }],
    withdrawn: [{ club: 'to', kind: 'friendly_called_off' }],
    played: [
      { club: 'from', kind: 'friendly_played' },
      { club: 'to', kind: 'friendly_played' },
    ],
    expired: [],
  }
  for (const f of fs ?? []) {
    for (const w of want[f.status as string] ?? []) {
      const club = w.club === 'from' ? (f.from_club_id as string) : (f.to_club_id as string)
      check(
        `${String(f.status).padEnd(10)} -> ${name.get(club)} has ${w.kind}`,
        (ns ?? []).some((n) => n.club_id === club && n.kind === w.kind && n.subject_id === f.id),
      )
    }
    if ((want[f.status as string] ?? []).length === 0) {
      check(
        `${String(f.status).padEnd(10)} -> nothing announced, on purpose`,
        !(ns ?? []).some((n) => n.subject_id === f.id && n.kind !== 'friendly_challenge'),
      )
    }
  }

  console.log('\n=== THE BADGE EACH MANAGER SEES ===')
  for (const c of cs ?? []) {
    if (!c.claimed_by) continue
    const { count } = await db
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', c.id)
      .is('read_at', null)
    const { count: challenges } = await db
      .from('friendlies')
      .select('id', { count: 'exact', head: true })
      .eq('to_club_id', c.id)
      .eq('status', 'pending')
      .gt('kickoff_at', new Date().toISOString())
    if (count || challenges) {
      console.log(
        ` ${String(c.name).padEnd(16)} "Your club (${count} new)"` +
          `   Friendlies${challenges ? ` (${challenges})` : ''}`,
      )
    }
  }

  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
  process.exit(bad === 0 ? 0 : 1)
}
main()
