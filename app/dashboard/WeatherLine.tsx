/**
 * Tactix FM — the weather line on the Next Match card
 *
 * Its own file for the same reason ReadinessPanel has one: the dashboard
 * interpolates `weatherLineCss` into its own stylesheet and renders
 * `<WeatherLine>` in the card, and /dev/weather renders THE SAME TWO so the
 * four conditions can be looked at without signing in and without waiting for
 * four fixtures that happen to hash to one each. A hand-built copy in the
 * fixture would prove nothing about what a manager sees.
 *
 * It takes a Weather and draws it. It does not decide one -- weatherFor does
 * that, in lib/pitchWeather.ts, and the glyph and the word both come from the
 * same module as the sky, so the card cannot drift from the pitch it is
 * describing.
 *
 * "Weather", never "Forecast": these conditions are invented for a picture and
 * are not a prediction about anywhere real.
 */

import { WEATHER_ICON, WEATHER_LABEL, type Weather } from '../../lib/pitchWeather'

export function WeatherLine({ weather }: { weather: Weather }) {
  return (
    <p className="tx-weather">
      <span className="tx-wicon" aria-hidden>{WEATHER_ICON[weather]}</span>
      Weather
      <i />
      <b>{WEATHER_LABEL[weather]}</b>
    </p>
  )
}

/*
  deliberately the same small print as tx-meta: its size, colour, dot and
  centring, so it reads as part of the same run rather than a new kind of
  thing.

  IT WRAPS NOW, WHERE IT USED TO BE nowrap, and that is the ONLY change to the
  line that was approved in #40. The old note said "Weather · Fine" holds one
  line at 320px -- true, but "Harmattan" is nine characters longer than "Fine",
  and nowrap does not break a line that no longer fits, it pushes it out under
  the card's padding. Measured at 320px and 375px all four still hold one line,
  so nothing about the approved appearance moves; wrap is the net underneath,
  for a wider emoji font or a longer word later. line-height stays at 1 and the
  existing gap:7px doubles as the row gap, so a line that did wrap would sit
  correctly rather than collide.

  The dot keeps flex:none so it is never squeezed to nothing when the row is
  tight.
*/
export const weatherLineCss = `
.tx-weather{position:relative;margin:10px 0 0;padding:0 15px;font-size:12.5px;color:var(--dim);
  display:flex;align-items:center;gap:7px;flex-wrap:wrap;justify-content:center;line-height:1}
.tx-weather b{color:var(--text);font-weight:600}
.tx-weather i{width:3px;height:3px;border-radius:50%;background:var(--dim);opacity:.6;
  display:block;flex:none}
/* the glyph carries its own colour; keeping it near the text size stops it
   towering over the words on Android, where the emoji font runs large */
.tx-wicon{font-size:13px;line-height:1}
/* the dashboard's own desktop breakpoint, carried here with the rest of the
   line's rules so nothing about it is left behind in another file */
@media (min-width:1024px){
  .tx-weather{margin-top:16px;font-size:13px}
}
`
