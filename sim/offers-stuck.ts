/** READ-ONLY. Counts offers by status and age; writes nothing. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

async function main() {
  const { data, error } = await supabaseAdmin
    .from('offers')
    .select('id, status, created_at, expires_at, decided_at, from_club_id, to_club_id')
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) throw new Error(error.message)

  const now = Date.now()
  const by = new Map<string, number>()
  for (const o of data ?? []) by.set(String(o.status), (by.get(String(o.status)) ?? 0) + 1)
  console.log('offers by status:', Object.fromEntries([...by].sort()))

  const live = (data ?? []).filter((o) => ['pending', 'countered'].includes(String(o.status)))
  const past = live.filter((o) => new Date(String(o.expires_at)).getTime() <= now)
  console.log(`\npending/countered: ${live.length}`)
  console.log(`of those, PAST their expires_at and never swept: ${past.length}`)

  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name, claimed_by')
  const human = new Map((clubs ?? []).map((c) => [String(c.id), Boolean(c.claimed_by)]))
  const name = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))

  for (const o of past.slice(0, 20)) {
    const hrs = ((now - new Date(String(o.expires_at)).getTime()) / 3600000).toFixed(1)
    console.log(
      `  ${o.status}  expired ${hrs}h ago   ${name.get(String(o.from_club_id))}` +
      `${human.get(String(o.from_club_id)) ? ' (manager)' : ''} -> ${name.get(String(o.to_club_id))}` +
      `${human.get(String(o.to_club_id)) ? ' (manager)' : ''}`,
    )
  }

  const bothHuman = past.filter(
    (o) => human.get(String(o.from_club_id)) && human.get(String(o.to_club_id)),
  )
  console.log(`\nstale offers where BOTH clubs have a real manager: ${bothHuman.length}`)

  const wat = (d: string) => new Date(new Date(d).getTime() + 3600000).toISOString().slice(0, 16).replace('T', ' ')
  const dow = (d: string) => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(new Date(d).getTime() + 3600000).getUTCDay()]
  console.log('\nwhen the stale ones were created (WAT):')
  for (const o of past.slice(0, 20)) console.log(`  ${dow(String(o.created_at))} ${wat(String(o.created_at))}  ->  expires ${dow(String(o.expires_at))} ${wat(String(o.expires_at))}`)
}
main()
