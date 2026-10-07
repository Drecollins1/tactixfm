'use client'

/**
 * Tactix FM — the reminders card, on its own (chat 43)
 *
 * The dashboard needs a signed-in manager with a fixture still to come, which
 * makes the one thing on it whose whole job is to persuade somebody also the
 * hardest thing to look at. This renders the card against a made-up fixture.
 *
 * Reads nothing and writes nothing of the game's. "Remind me" will ask the
 * browser for permission for real, which is the point of it.
 */

import EnableAlerts from '../../../components/EnableAlerts'

export default function DevAsk() {
  return (
    <main
      style={{
        background: '#0B1712',
        color: '#EDE7D9',
        minHeight: '100dvh',
        padding: '2rem 1.25rem',
        fontFamily: "'Barlow', system-ui, sans-serif",
      }}
    >
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Barlow:wght@400;500&family=Barlow+Semi+Condensed:wght@600;700&display=swap');`}</style>
      <div style={{ maxWidth: '26rem', margin: '0 auto' }}>
        <p style={{ color: '#869A8D', fontSize: 13, marginBottom: '0.75rem' }}>
          with a fixture to name
        </p>
        <EnableAlerts
          pretend="off"
          nextMatch={{
            opponent: 'Port Harcourt Rangers',
            atHome: false,
            kickoff: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
          }}
        />
        <p style={{ color: '#869A8D', fontSize: 13, margin: '2rem 0 0.75rem' }}>
          with no fixture to name
        </p>
        <EnableAlerts pretend="off" nextMatch={null} />
        <p style={{ color: '#869A8D', fontSize: 13, margin: '2rem 0 0.75rem' }}>
          on the match page, just after a half-time talk
        </p>
        <EnableAlerts pretend="off" why="after-talk" />
      </div>
    </main>
  )
}
