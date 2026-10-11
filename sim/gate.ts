import { rolloverGate, latestFriendlyKickoff, MATCH_ROOM_MS } from '../lib/seasonGate'
const ends = '2026-10-11T23:59:00+00:00'
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')
const wat = (ms: number) => new Date(ms + 3600000).toISOString().slice(0, 16).replace('T', ' ')
console.log('season 8 end_date, as stored :', ends, ' (UTC)')
console.log('rollover gate                :', utc(rolloverGate(ends)), 'UTC  =', wat(rolloverGate(ends)), 'WAT')
console.log('buffer                       :', MATCH_ROOM_MS / 60000, 'minutes')
console.log('last friendly kick-off       :', utc(latestFriendlyKickoff(ends)), 'UTC  =', wat(latestFriendlyKickoff(ends)), 'WAT')
console.log('now                          :', utc(Date.now()), 'UTC  =', wat(Date.now()), 'WAT')
