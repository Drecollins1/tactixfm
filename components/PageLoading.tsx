/**
 * Tactix FM — what a page shows while it is arriving  (components/PageLoading.tsx)
 *
 * Dare, chat 41: "loading state to be added to all pages, instead of rendering
 * all pages on each toggle." Tapping Club, Squad, Fixtures, Table or Market
 * left the screen on the old page, apparently dead, until the new one had
 * fetched everything -- on a phone on Nigerian mobile data that is a long time
 * to wonder whether the tap registered.
 *
 * Next.js shows a route's loading.tsx the instant a tab is tapped, so the
 * answer is the same shape for every page: the wordmark, then a few bars where
 * the content will be. It says "your tap worked, it is coming" and nothing
 * more, which is all it needs to say.
 *
 * Deliberately plain: no spinner, no percentage, no cleverness. It is on
 * screen for well under a second and anything moving fast is just noise.
 */

const BARS = [
  { w: '62%', h: '2.4rem', gap: '1.25rem' },
  { w: '88%', h: '1rem', gap: '0.6rem' },
  { w: '74%', h: '1rem', gap: '2rem' },
  { w: '100%', h: '4.5rem', gap: '0.85rem' },
  { w: '100%', h: '4.5rem', gap: '0.85rem' },
  { w: '100%', h: '4.5rem', gap: '0' },
]

export default function PageLoading() {
  return (
    <main className="ce-load">
      <style>{css}</style>
      <div className="ce-loadframe">
        <p className="ce-loadmark">Tactix FM</p>
        {BARS.map((b, i) => (
          <span
            key={i}
            className="ce-bar"
            style={{ width: b.w, height: b.h, marginBottom: b.gap }}
          />
        ))}
      </div>
    </main>
  )
}

const css = `
.ce-load {
  --pitch:  #0B1712;
  --raised: #132019;
  --muted:  #869A8D;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--muted);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 2rem 1.25rem 3rem;
}

.ce-loadframe { width: 100%; max-width: 30rem; }

.ce-loadmark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 0 0 2rem;
}

.ce-bar {
  display: block;
  background: var(--raised);
  border-radius: 3px;
  animation: ce-breathe 1.4s ease-in-out infinite;
}

@keyframes ce-breathe {
  0%, 100% { opacity: 1; }
  50%      { opacity: 0.45; }
}

/* a phone that asks for less movement gets none */
@media (prefers-reduced-motion: reduce) {
  .ce-bar { animation: none; }
}
`
