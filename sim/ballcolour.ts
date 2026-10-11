import { ballColour } from '../lib/pitchView'
const cases: [string, string, string][] = [
  ['#0000ff', '#FFFFFF', 'Da Newbreed v Lusaka, the match Ola recorded'],
  ['#E9A13B', '#5FB3F2', 'the dev pitch'],
  ['#1F7A4D', '#EDE7D9', 'green against cream'],
  ['#FFFFFF', '#FFC400', 'white against amber: both candidates clash'],
  ['#0B1712', '#0D47A1', 'two dark kits'],
]
console.log('WHAT COLOUR THE BALL TAKES\n')
for (const [h, a, why] of cases) {
  const c = ballColour(h, a)
  console.log(`  home ${h}  away ${a}  ->  ${c.fill}   ${why}`)
}
