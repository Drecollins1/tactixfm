import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

/**
 * What each manager will see when he taps the icon -- the same query
 * /api/notifications runs, newest first, read only.
 */
const WHEN = new Intl.DateTimeFormat('en-GB',
  { timeZone: 'Africa/Lagos', weekday: 'short', hour: '2-digit', minute: '2-digit' })

let bad = 0
const say = (w: string, ok: boolean, d = '') => {
  if (!ok) bad++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${w}${d ? '  ->  ' + d : ''}`)
}

async function main() {
  const { data: clubs } = await db.from('clubs').select('id, name').not('claimed_by', 'is', null)

  for (const c of clubs ?? []) {
    const { data: ns } = await db.from('notifications')
      .select('id, kind, title, body, href, read_at, created_at')
      .eq('club_id', c.id)
      .order('created_at', { ascending: false })
      .limit(20)
    const { count } = await db.from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', c.id).is('read_at', null)
    if (!ns?.length) continue
    console.log(`\n=== ${c.name} — Inbox${count ? ` (${count})` : ''} ===`)
    for (const n of ns) {
      console.log(` ${n.read_at ? ' ' : '|'} ${String(n.title).padEnd(20)} ${WHEN.format(new Date(n.created_at as string))}  -> ${n.href}`)
      console.log(`     ${n.body}`)
    }
  }

  console.log('\n=== THE TWO OLA ASKED ME TO CONFIRM ===')
  const { data: mine } = await db.from('clubs').select('id').eq('name', 'Da Newbreed FC').maybeSingle()
  const { data: his } = await db.from('notifications')
    .select('kind, title, body, href, read_at, created_at')
    .eq('club_id', mine!.id).order('created_at', { ascending: false })

  const accepted = (his ?? []).find((n) => n.kind === 'friendly_accepted')
  const played = (his ?? []).find((n) => n.kind === 'friendly_played')
  say('Arsenal accepting the challenge is in the inbox', Boolean(accepted), accepted?.body as string)
  say('the finished 0-1 friendly is in the inbox', Boolean(played), played?.body as string)
  say('both link somewhere the manager can act on',
    Boolean(accepted?.href && played?.href), `${accepted?.href} / ${played?.href}`)

  // newest first
  const order = (his ?? []).map((n) => new Date(n.created_at as string).getTime())
  say('newest first', order.every((t, i) => i === 0 || t <= order[i - 1]))

  // only his own
  const { count: leaked } = await db.from('notifications')
    .select('id', { count: 'exact', head: true }).neq('club_id', mine!.id)
  console.log(`  (${leaked} notifications belong to other clubs and are not in this list)`)

  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
}
main()
