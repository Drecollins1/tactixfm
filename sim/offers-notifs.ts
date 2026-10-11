import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
let bad = 0
const say = (w: string, ok: boolean, d = '') => { if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${w}${d ? '  ->  ' + d : ''}`) }

async function main() {
  const { data: ns } = await db.from('notifications')
    .select('id, club_id, kind, title, body, href, subject_id, read_at, created_at')
    .order('created_at', { ascending: false })
  const { data: cs } = await db.from('clubs').select('id, name, claimed_by')
  const name = new Map((cs ?? []).map(c => [c.id as string, c.name as string]))
  const managed = new Set((cs ?? []).filter(c => c.claimed_by).map(c => c.id as string))
  const all = ns ?? []

  const byKind = new Map<string, number>()
  for (const n of all) byKind.set(String(n.kind), (byKind.get(String(n.kind)) ?? 0) + 1)
  console.log('=== EVERY NOTIFICATION, BY KIND ===')
  for (const [k, v] of [...byKind].sort()) console.log(`  ${k.padEnd(22)} ${v}`)
  console.log(`  ${'total'.padEnd(22)} ${all.length}`)

  console.log('\n=== THE OFFER NOTIFICATIONS ===')
  const offers = all.filter(n => String(n.kind).startsWith('offer_'))
  for (const n of offers.slice(0, 12)) {
    console.log(`  ${String(name.get(n.club_id as string)).padEnd(18)} ${String(n.kind).padEnd(16)} ${n.body}`)
  }

  console.log('\n=== CHECKS ===')
  say('the 11 live bids were announced', offers.length === 11, `${offers.length}`)

  // no duplicates, which is what makes a rerun safe
  const seen = new Set<string>()
  let dupes = 0
  for (const n of all) {
    const k = `${n.club_id}|${n.kind}|${n.subject_id}`
    if (seen.has(k)) dupes++
    seen.add(k)
  }
  say('no duplicate club+kind+subject anywhere', dupes === 0, `${dupes}`)

  // every offer notice goes to a club that is actually in that offer
  const { data: os } = await db.from('offers').select('id, from_club_id, to_club_id, status')
  const party = new Map((os ?? []).map(o => [o.id as string, [o.from_club_id, o.to_club_id]]))
  say('no club was told about an offer it is not in',
    offers.every(n => (party.get(n.subject_id as string) ?? []).includes(n.club_id as string)))
  say('every offer notice went to the club being bid FOR',
    offers.every(n => {
      const o = (os ?? []).find(x => x.id === n.subject_id)
      return !o || n.club_id === o.to_club_id
    }))
  say('nothing was announced for the 127 expired offers',
    offers.every(n => {
      const o = (os ?? []).find(x => x.id === n.subject_id)
      return !o || o.status !== 'expired'
    }))
  say('every notification belongs to a managed club',
    all.every(n => managed.has(n.club_id as string)))

  console.log('\n=== WHAT EACH MANAGER NOW SEES ===')
  for (const c of cs ?? []) {
    if (!c.claimed_by) continue
    const mine = all.filter(n => n.club_id === c.id)
    if (mine.length === 0) continue
    const unread = mine.filter(n => n.read_at === null).length
    const shelves = { friendlies: 0, offers: 0, league: 0 }
    for (const n of mine) {
      const k = String(n.kind)
      if (k.startsWith('friendly_')) shelves.friendlies++
      else if (k.startsWith('offer_')) shelves.offers++
      else shelves.league++
    }
    console.log(`  ${String(c.name).padEnd(18)} ${mine.length} messages, ${unread} unread   ` +
      `[friendlies ${shelves.friendlies}  offers ${shelves.offers}  league ${shelves.league}]`)
  }
  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
}
main()
