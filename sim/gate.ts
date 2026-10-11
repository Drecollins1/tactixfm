import { rolloverGate } from '../lib/seasonGate'
const ends = '2026-10-11T23:59:00+00:00'
const gate = rolloverGate(ends)
const fmt = (ms: number) =>
  new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC  =  ' +
  new Date(ms + 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' WAT'
console.log('season 8 end_date :', ends)
console.log('rollover gate     :', fmt(gate))
console.log('now               :', fmt(Date.now()))
console.log('hours to go       :', ((gate - Date.now()) / 3600000).toFixed(1))
