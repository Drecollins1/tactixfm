/** READ ONLY. Are any clubs nameless, and does any transfer reference one? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { count: nameless } = await db.from('clubs')
    .select('id', { count: 'exact', head: true }).is('name', null)
  const { count: empty } = await db.from('clubs')
    .select('id', { count: 'exact', head: true }).eq('name', '')
  console.log(`clubs with a NULL name: ${nameless} | with an empty name: ${empty}`)

  const { data: bad } = await db.from('clubs').select('id, name, claimed_by').or('name.is.null,name.eq.')
  for (const c of bad ?? []) console.log(`   ${c.id} name=${JSON.stringify(c.name)} claimed=${Boolean(c.claimed_by)}`)

  const ids = (bad ?? []).map(c => c.id as string)
  if (ids.length) {
    const { count: refs } = await db.from('transfers')
      .select('id', { count: 'exact', head: true })
      .or(ids.map(i => `from_club_id.eq.${i},to_club_id.eq.${i}`).join(','))
    console.log(`transfer rows referencing one: ${refs}`)
  } else {
    console.log('transfer rows referencing one: 0 (there are none)')
  }
})().catch(e => { console.error(e); process.exit(1) })
