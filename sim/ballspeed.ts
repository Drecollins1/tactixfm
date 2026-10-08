import './env'
import { spot, W, HOLD, type Moment } from '../lib/pitchMotion'

const fs = require('fs') as typeof import('fs')
const v = new Map<string,string>()
for (const l of fs.readFileSync('.env.local','utf8').split(/\r?\n/)) {
  const a = l.indexOf('='); if (a<1||l.trim().startsWith('#')) continue
  if(!v.has(l.slice(0,a).trim())) v.set(l.slice(0,a).trim(), l.slice(a+1).trim().replace(/^["']|["']$/g,''))
}
const { createClient } = require('@supabase/supabase-js')
const db = createClient(v.get('NEXT_PUBLIC_SUPABASE_URL')!, v.get('SUPABASE_SECRET_KEY')!)

const SEC_PER_MIN = Number(process.argv[2] ?? 4)
const TRAVEL = SEC_PER_MIN * (1 - HOLD)      // seconds the ball is actually moving
const M_PER_PX = 105 / W                      // pitch is 105 m long

;(async () => {
  const { data } = await db.from('matches')
    .select('commentary').eq('status','completed')
    .order('match_date',{ascending:false}).limit(12)

  const hops: number[] = []
  for (const m of data ?? []) {
    const ev = (Array.isArray(m.commentary) ? m.commentary : []) as Moment[]
    for (let i = 0; i + 1 < ev.length; i++) {
      const a = spot(ev[i]), b = spot(ev[i+1])
      hops.push(Math.hypot(a[0]-b[0], a[1]-b[1]))
    }
  }
  hops.sort((x,y)=>x-y)
  const mean = hops.reduce((s,x)=>s+x,0)/hops.length
  const p = (q:number)=>hops[Math.floor(hops.length*q)]
  const speed = (px:number)=> (px * M_PER_PX) / TRAVEL

  console.log(`12 real matches, ${hops.length} ball journeys between consecutive moments`)
  console.log(`each journey is covered in ${TRAVEL.toFixed(1)}s of real time\n`)
  console.log(`              distance        implied speed`)
  for (const [label,q] of [['median',0.5],['75th',0.75],['90th',0.9],['99th',0.99]] as const)
    console.log(`  ${label.padEnd(8)} ${p(q).toFixed(0).padStart(5)}px = ${(p(q)*M_PER_PX).toFixed(0).padStart(3)}m   ${speed(p(q)).toFixed(0).padStart(4)} m/s`)
  console.log(`  mean     ${mean.toFixed(0).padStart(5)}px = ${(mean*M_PER_PX).toFixed(0).padStart(3)}m   ${speed(mean).toFixed(0).padStart(4)} m/s`)
  console.log(`  worst    ${hops[hops.length-1].toFixed(0).padStart(5)}px = ${(hops[hops.length-1]*M_PER_PX).toFixed(0).padStart(3)}m   ${speed(hops[hops.length-1]).toFixed(0).padStart(4)} m/s`)
  console.log(`\n  a struck football is about 25 m/s; a firm pass about 15`)
  const silly = hops.filter(h => speed(h) > 25).length
  console.log(`  journeys faster than a struck ball: ${silly} of ${hops.length} (${(100*silly/hops.length).toFixed(0)}%)`)
})()
