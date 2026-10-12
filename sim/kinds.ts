import './env'
import { buildReplay } from '../lib/replayMatch'
const m = buildReplay(Number(process.argv[2] ?? 7))
const kinds = new Map<string, number>()
for (const b of m.beats) for (const a of b.ev.sequence!.actions) kinds.set(a.kind, (kinds.get(a.kind) ?? 0) + 1)
console.log('actions in this seed:', JSON.stringify(Object.fromEntries([...kinds].sort((a, b) => b[1] - a[1]))))
console.log('passages of 7+ actions:', m.beats.filter((b) => b.ev.sequence!.actions.length >= 7).length)
console.log('passages with a cross :', m.beats.filter((b) => b.ev.sequence!.actions.some((a) => a.kind === 'cross')).length)
