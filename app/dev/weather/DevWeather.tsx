'use client'

/**
 * Tactix FM — the four conditions, sky and label together (development only)
 *
 * THE REAL COMPONENTS, NOT LOOKALIKES. The sky is `PitchStage`, the same one
 * the match screen draws, and the label is `WeatherLine` with `weatherLineCss`,
 * the same two the dashboard's Next Match card renders. Nothing here is a
 * rebuild of either, so what this page shows is what a manager sees.
 *
 * WHY IT EXISTS. The label only appears to a signed-in manager with a fixture
 * ahead of him, and the condition comes from that fixture's own id -- so
 * seeing all four on the real card would otherwise mean finding four managers
 * whose next matches happen to hash to one each, or editing somebody's
 * fixtures. Both of those are worse than a fixture route.
 *
 * It reads nothing and writes nothing: the moments are invented, the boards
 * are the house ones, and the weather is passed in rather than derived.
 */

import { useEffect, useState } from 'react'
import PitchStage from '../../match/[id]/PitchStage'
import { WeatherLine, weatherLineCss } from '../../dashboard/WeatherLine'
import { WEATHERS, rainChance, harmattanChance, CLOUD_CHANCE } from '../../../lib/pitchWeather'
import type { Moment } from '../../../lib/pitchMotion'
import { HOUSE } from '../../../lib/devSampleAds'

const GAP = 4000

const PREV: Moment = {
  minute: 10, type: 'attack', team: 'home', player: 'K. Musa', commentary: '',
}
const NEXT: Moment = {
  minute: 11, type: 'goal', team: 'home', player: 'K. Musa', commentary: '',
}

export default function DevWeather() {
  const [now, setNow] = useState(() => Date.now())
  // the passage runs from the moment the page opened and never restarts, so
  // this is state set once rather than a ref: a ref read during render is the
  // thing react-hooks/refs correctly objects to
  const [startedAt] = useState(() => Date.now())

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000 / 30)
    return () => clearInterval(t)
  }, [])

  return (
    <main style={{ background: '#050A08', minHeight: '100dvh', padding: '18px 0 48px' }}>
      {/*
        The two variables the weather line actually uses, at the dashboard's
        values (.tx in app/dashboard/page.tsx). The line's OWN rules are not
        repeated here -- they come from weatherLineCss, the same string the
        dashboard interpolates -- so the thing being judged cannot drift.
      */}
      <style>{`
        .tx { --text:#EAF2EC; --dim:#87A296;
              font-family:'Barlow Semi Condensed', system-ui, sans-serif; }
        .ce-pitch { width:100%; display:block; border-radius:6px; }
        ${weatherLineCss}
      `}</style>

      <div style={{ maxWidth: 375, margin: '0 auto', padding: '0 12px' }}>
        <p style={{
          color: '#87A296', fontFamily: 'system-ui', fontSize: 12, lineHeight: 1.5,
          margin: '0 0 18px',
        }}>
          Each block is the real pitch above the real dashboard label. 375px
          wide, which is a phone. The condition is passed in here; on a real
          fixture it comes from the fixture&rsquo;s own id and cannot be chosen.
        </p>

        {WEATHERS.map((w) => (
          <section key={w} style={{ margin: '0 0 26px' }}>
            <PitchStage
              mode="sim"
              homeTactic="attacking"
              awayTactic="defensive"
              scored={null}
              ticker={[]}
              prev={PREV}
              next={NEXT}
              prevAt={startedAt}
              nextAt={startedAt + GAP}
              now={now}
              restartUntil={0}
              pausedFor={null}
              homeShape={{ def: 4, mid: 4, fwd: 2 }}
              awayShape={{ def: 4, mid: 3, fwd: 3 }}
              homeColor="#0000ff"
              awayColor="#FFFFFF"
              swapped={false}
              adverts={HOUSE}
              weather={w}
              sceneSeed="dev-weather"
            />
            {/* the card's own background, so the label is judged on the
                surface it actually sits on rather than on bare page */}
            <div className="tx" style={{ background: '#0B1411', padding: '2px 0 12px' }}>
              <WeatherLine weather={w} />
            </div>
          </section>
        ))}

        <p style={{
          color: '#87A296', fontFamily: 'system-ui', fontSize: 11.5, lineHeight: 1.6,
          margin: '22px 0 0', borderTop: '1px solid rgba(255,255,255,.08)', paddingTop: 14,
        }}>
          How often each one comes up, by round, straight from the same
          module:<br />
          {[1, 10, 19, 28, 38].map((r) => {
            const rain = rainChance(r)
            const harm = harmattanChance(r)
            const pct = (x: number) => `${Math.round(x * 100)}%`
            return (
              <span key={r} style={{ display: 'block', marginTop: 4 }}>
                round {String(r).padStart(2)} — ☀️ {pct(1 - rain - harm - CLOUD_CHANCE)}
                {'  '}☁️ {pct(CLOUD_CHANCE)}
                {'  '}🌧️ {pct(rain)}
                {'  '}🌫️ {pct(harm)}
              </span>
            )
          })}
        </p>
      </div>
    </main>
  )
}
