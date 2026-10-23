/** READ ONLY. Real game data for the Fixtures and Table designs. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
const WAT = (iso: string) => new Date(new Date(iso).getTime() + 3600_000).toISOString()
;(async () => {
  const { data: me } = await db.from('clubs')
    .select('id, name, league_tier, claimed_by').eq('name', 'Da Newbreed FC').maybeSingle()
  const { data: lc } = await db.from('league_clubs').select('league_id').eq('club_id', me!.id).maybeSingle()
  const { data: lg } = await db.from('leagues').select('id, name, tier').eq('id', lc!.league_id).maybeSingle()
  console.log(`=== ${me!.name} — ${lg!.name} (${lg!.tier}) ===\n`)

  const { data: members } = await db.from('league_clubs').select('club_id').eq('league_id', lg!.id)
  const ids = (members ?? []).map(m => m.club_id as string)
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').in('id', ids)
  const nameOf = new Map((clubs ?? []).map(c => [c.id as string, c.name as string]))
  const human = new Map((clubs ?? []).map(c => [c.id as string, Boolean(c.claimed_by)]))

  const { data: ms } = await db.from('matches')
    .select('id, round, match_date, status, home_club_id, away_club_id, home_score, away_score')
    .eq('league_id', lg!.id).order('match_date')

  // ---- the table ----
  type R = {n:string;h:boolean;p:number;w:number;d:number;l:number;gf:number;ga:number;pts:number;form:string[]}
  const tbl = new Map<string, R>()
  for (const id of ids) tbl.set(id, {n:nameOf.get(id)!,h:human.get(id)!,p:0,w:0,d:0,l:0,gf:0,ga:0,pts:0,form:[]})
  for (const m of (ms ?? []).filter(x => x.status === 'completed')) {
    const h = tbl.get(m.home_club_id as string), a = tbl.get(m.away_club_id as string)
    if (!h || !a) continue
    const hs = Number(m.home_score), as_ = Number(m.away_score)
    h.p++; a.p++; h.gf+=hs; h.ga+=as_; a.gf+=as_; a.ga+=hs
    if (hs>as_){h.w++;a.l++;h.pts+=3;h.form.push('W');a.form.push('L')}
    else if (hs<as_){a.w++;h.l++;a.pts+=3;a.form.push('W');h.form.push('L')}
    else {h.d++;a.d++;h.pts++;a.pts++;h.form.push('D');a.form.push('D')}
  }
  const rows = [...tbl.values()].sort((x,y)=> y.pts-x.pts || (y.gf-y.ga)-(x.gf-x.ga) || y.gf-x.gf || x.n.localeCompare(y.n))
  console.log('POS CLUB                   P  W  D  L   GD  PTS  FORM      HUMAN')
  rows.forEach((r,i)=>console.log(
    `${String(i+1).padStart(2)}  ${r.n.padEnd(22)} ${String(r.p).padStart(2)} ${String(r.w).padStart(2)} ${String(r.d).padStart(2)} ${String(r.l).padStart(2)} ${String(r.gf-r.ga).padStart(4)} ${String(r.pts).padStart(4)}  ${r.form.slice(-5).join('').padEnd(8)} ${r.h?'yes':''}`))

  // ---- my fixtures ----
  const mine = (ms ?? []).filter(m => m.home_club_id === me!.id || m.away_club_id === me!.id)
  console.log(`\n=== my fixtures (${mine.length}) ===`)
  for (const m of mine) {
    const atHome = m.home_club_id === me!.id
    const opp = nameOf.get((atHome ? m.away_club_id : m.home_club_id) as string)
    const t = WAT(m.match_date as string).slice(11,16)
    const d = WAT(m.match_date as string).slice(0,10)
    if (m.status === 'completed') {
      const us = atHome ? m.home_score : m.away_score, them = atHome ? m.away_score : m.home_score
      console.log(`R${String(m.round).padStart(2)} ${d} ${t}  ${atHome?'H':'A'} v ${String(opp).padEnd(20)} ${us}-${them}  ${Number(us)>Number(them)?'W':Number(us)<Number(them)?'L':'D'}`)
    } else {
      console.log(`R${String(m.round).padStart(2)} ${d} ${t}  ${atHome?'H':'A'} v ${String(opp).padEnd(20)} ${m.status}`)
    }
  }

  // ---- live right now, across the league ----
  const live = (ms ?? []).filter(m => m.status === 'live')
  console.log(`\n=== live in this league now: ${live.length} ===`)
  for (const m of live) console.log(`   ${nameOf.get(m.home_club_id as string)} ${m.home_score}-${m.away_score} ${nameOf.get(m.away_club_id as string)}`)

  const { data: season } = await db.from('seasons').select('season_number, end_date').eq('is_active', true).maybeSingle()
  console.log(`\nseason ${season?.season_number}, ends ${season?.end_date}`)
  console.log(`clubs in league: ${ids.length} | managed: ${[...human.values()].filter(Boolean).length}`)
})().catch(e => { console.error(e); process.exit(1) })
