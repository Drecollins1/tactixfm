'use client'

/**
 * Tactix FM — the pre-match team talk (chat 42)
 *
 * Sits inside the Next match card on the dashboard. It fetches for itself so
 * that /api/dashboard and its 1,700-line page did not have to be opened up for
 * it, and it renders NOTHING at all until the talk is open -- an hour before
 * kick-off -- so the card looks exactly as it did the rest of the time.
 *
 * WHY THE MANAGER CARES (Ola, chat 42)
 *
 * Managers who never logged in were being promoted while managers who turned
 * up every day finished 8th and 15th. Every other lever is persistent: a shape
 * or tactic set once in week 1 is still working in week 8. This is the first
 * thing that has to be earned again before every match, and it dies at the
 * whistle.
 *
 * It is a READ, not a button. Both Starting XI ratings are shown and there is
 * one right talk for the gap between them -- settle an underdog, rally an even
 * side, demand more of a favourite. Nothing here hints at which; knowing that
 * is the manager's part, and the guide explains it. Reading it right is worth
 * far more than reading it wrong, but a misread is never punished.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

type Choice = 'calm' | 'rally' | 'demand'

/**
 * Each talk says WHEN IT IS FOR, not what it sounds like (chat 42).
 *
 * The blurbs used to be flavour -- "keep their heads", "no excuses out there"
 * -- which read well and told a manager nothing. Ola's first three talks were
 * one of each choice and all three were wrong, so the feature was a three-way
 * guess worth nothing. The situation is now printed above these, and each
 * button names the situation it suits, so the two can simply be matched.
 */
const TALKS: { choice: Choice; label: string; blurb: string }[] = [
  { choice: 'calm', label: 'Settle them', blurb: 'they are stronger' },
  { choice: 'rally', label: 'Rally them', blurb: 'sides are level' },
  { choice: 'demand', label: 'Demand more', blurb: 'you are stronger' },
]

interface TalkState {
  ok: boolean
  match: { id: string; kickoff: string; opponent: string; minutesToKickoff: number } | null
  open?: boolean
  windowMinutes?: number
  yourRating?: number
  theirRating?: number
  reading?: string
  alreadyGiven?: { choice: Choice; bonus: number } | null
}

/**
 * `onWaiting` tells the page whether there is a talk still to give, so the
 * landscape club page can offer a "Team talk" button on the match card only
 * when pressing it leads somewhere (December 2026).
 */
export default function TeamTalk({ onGiven, onWaiting }: {
  onGiven?: () => void
  onWaiting?: (waiting: boolean) => void
}) {
  const waitingRef = useRef(onWaiting)
  useEffect(() => { waitingRef.current = onWaiting }, [onWaiting])
  const [state, setState] = useState<TalkState | null>(null)
  const [sending, setSending] = useState<Choice | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const { data: session } = await supabase.auth.getSession()
      const token = session.session?.access_token
      if (!token) return
      const res = await fetch('/api/talk', { headers: { Authorization: `Bearer ${token}` } })
      const body: TalkState = await res.json()
      setState(body)
      waitingRef.current?.(Boolean(body?.ok && body.match && body.open && !body.alreadyGiven))
    } catch {
      // a talk that cannot be read must never break the dashboard
    }
  }, [])

  useEffect(() => {
    // Deferred by a timer rather than called straight out of the effect body:
    // react-hooks/set-state-in-effect objects to the direct call, and the
    // dashboard already carries two of those (chat 42) -- no need for a third.
    const first = setTimeout(load, 0)
    // the window opens on its own while the manager is looking at the page
    const poll = setInterval(load, 60000)
    return () => {
      clearTimeout(first)
      clearInterval(poll)
    }
  }, [load])

  async function speak(choice: Choice) {
    if (sending || !state?.match) return
    setSending(choice)
    setError(null)
    try {
      const { data: session } = await supabase.auth.getSession()
      const token = session.session?.access_token
      if (!token) {
        setError('Your session has expired. Sign in again.')
        return
      }
      const res = await fetch('/api/talk', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchId: state.match.id, choice }),
      })
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not speak to them just now.')
        return
      }
      setSaid(body.said as string)
      await load()
      onGiven?.()
    } catch {
      setError('Could not speak to them just now.')
    } finally {
      setSending(null)
    }
  }

  // Nothing to say, no match, or the talk has not opened yet: show nothing.
  if (!state?.ok || !state.match || !state.open) return null

  const given = state.alreadyGiven ?? null

  return (
    <div className={`ce-talk${given ? ' isdone' : ''}`}>
      <div className="ce-talkhead">
        <strong>Team talk</strong>
        <span>{state.match.minutesToKickoff} min to kick-off</span>
      </div>

      {given ? (
        <p className="ce-talkdone">
          {said ?? 'You have spoken to them before this match.'}
        </p>
      ) : (
        <>
          <p className="ce-talkread">
            <b>{state.reading}</b>
            <span>
              Your eleven {state.yourRating} &middot; theirs {state.theirRating}
            </span>
          </p>
          <div className="ce-talkrow">
            {TALKS.map((t) => (
              <button
                key={t.choice}
                className="ce-talkbtn"
                onClick={() => speak(t.choice)}
                disabled={sending !== null}
              >
                <b>{sending === t.choice ? 'Speaking' : t.label}</b>
                <em>{t.blurb}</em>
              </button>
            ))}
          </div>
        </>
      )}

      {error && <p className="ce-talkerr">{error}</p>}

      <style>{css}</style>
    </div>
  )
}

/* Plain <style> with prefixed class names, the way Nav and the dashboard do
   it. styled-jsx is not a dependency of this project. */
const css = `
        /* A CARD, NOW THAT IT STANDS ON ITS OWN (Ola, 9 November).
           It used to hang off the bottom of another card, so a top rule and
           a margin were all it needed. Inside the match-preparation group it
           is a sibling of the match card and the opponent fold, and a lone
           horizontal rule between two cards reads as a mistake. Same padding
           and radius as the two it now sits between. */
        .ce-talk {
          margin-top: 0;
          padding: 0.85rem 0.95rem;
          border: 1px solid var(--tx-rule, #34334D);
          border-radius: 1rem;
          background: var(--tx-panel, #1B1A2E);
          color: var(--tx-text, #F1F0F7);
        }
        /* ONCE IT HAS BEEN SAID (Ola, 9 November: "A completed team talk
           should become a compact status").

           There is nothing left to do here -- the talk is given, the words
           cannot be taken back, and the panel was still a heading, a rule
           and a paragraph of its own. Done, it is one row: what you said on
           the left, how long until kick-off on the right. The choices are
           untouched; a talk still waiting to be given keeps every pixel it
           had, because that one IS a thing to do. */
        .ce-talk.isdone {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          gap: 0.6rem;
          flex-wrap: wrap;
          margin-top: 0;
          padding: 0.7rem 0.9rem;
          border-top: 0;
          border: 1px solid var(--tx-rule, #34334D);
          border-radius: 0.875rem;
          background: var(--tx-panel, #1B1A2E);
          min-height: 2.75rem;
          box-sizing: border-box;
        }
        .ce-talk.isdone .ce-talkhead {
          margin-bottom: 0;
          gap: 0.45rem;
          flex: 0 0 auto;
        }
        .ce-talk.isdone .ce-talkhead strong { opacity: 0.72; font-weight: 600; }
        .ce-talk.isdone .ce-talkhead span { display: none; }
        .ce-talk.isdone .ce-talkdone {
          flex: 1 1 auto;
          text-align: right;
          min-width: 0;
        }
        .ce-talkhead {
          display: flex;
          justify-content: space-between;
          align-items: baseline;
          gap: 0.5rem;
          font-size: 0.82rem;
          margin-bottom: 0.45rem;
        }
        .ce-talkhead strong {
          font: 700 0.8125rem/1 'Barlow Semi Condensed', system-ui, sans-serif;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--tx-muted, #ABA9C3);
        }
        .ce-talkhead span {
          color: var(--tx-accent, #A78BFA);
          font-weight: 600;
        }
        .ce-talkread {
          margin: 0 0 0.55rem;
          display: flex;
          flex-direction: column;
          gap: 0.1rem;
        }
        /* the reading leads; the two ratings are the evidence under it */
        .ce-talkread b {
          font-size: 0.86rem;
        }
        .ce-talkread span {
          font-size: 0.75rem;
          opacity: 0.6;
        }
        .ce-talkrow {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 0.4rem;
        }
        .ce-talkbtn {
          display: flex;
          flex-direction: column;
          gap: 0.15rem;
          padding: 0.5rem 0.4rem;
          border: 1px solid var(--tx-rule, #34334D);
          border-radius: 0.625rem;
          background: var(--tx-panel2, #25243B);
          color: inherit;
          text-align: left;
          cursor: pointer;
          min-height: 2.75rem;
          font-family: inherit;
        }
        .ce-talkbtn:hover:not(:disabled) {
          background: var(--tx-on, #2E2452);
          border-color: var(--tx-accent, #A78BFA);
        }
        .ce-talkbtn:disabled {
          opacity: 0.55;
        }
        .ce-talkbtn b {
          font-size: 0.8rem;
        }
        .ce-talkbtn em {
          font-size: 0.68rem;
          font-style: normal;
          opacity: 0.7;
          line-height: 1.25;
        }
        .ce-talkdone {
          margin: 0;
          font-size: 0.84rem;
        }
        .ce-talkerr {
          margin: 0.45rem 0 0;
          font-size: 0.78rem;
          color: var(--tx-low, #FB923C);
        }
        /* three buttons do not fit a narrow phone; stack them (chat 42) */
        @media (max-width: 380px) {
          .ce-talkrow {
            grid-template-columns: 1fr;
          }
        }
`
