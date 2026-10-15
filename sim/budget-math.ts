/** What a device must simulate per frame, against what it can afford. */
const STEP_MS = 0.148
const FRAME_MS = 1000 / 60
console.log('A passage holds this much more football than its window (measured, seed 7):')
console.log('  median 3.49x    p90 5.89x    worst 9.42x\n')
console.log('So per 16.7ms frame the renderer must simulate:')
console.log('  rate   football/frame   steps   cost on desktop   cost on 3x   cost on 6x')
for (const [rate, label] of [[3.49, 'median'], [5.89, 'p90   '], [9.42, 'worst ']] as [number, string][]) {
  const football = (FRAME_MS / 1000) * rate
  const steps = Math.round(football * 120)
  const d = steps * STEP_MS
  console.log(`  ${label}  ${football.toFixed(3)}s         ${String(steps).padStart(3)}    ` +
    `${(d).toFixed(1).padStart(6)} ms      ${(d * 3).toFixed(1).padStart(6)} ms   ${(d * 6).toFixed(1).padStart(6)} ms` +
    `   ${d * 6 > FRAME_MS ? '<-- over budget on a 6x phone' : ''}`)
}
console.log('\nA 16.7ms frame cannot spend more than 16.7ms. Where the last column')
console.log('exceeds that, the device cannot render that passage in real time at all:')
console.log('it can freeze (keep sync) or lag (keep smoothness). There is no third option')
console.log('without changing how much football a passage contains.')
