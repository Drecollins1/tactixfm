'use client'

/**
 * Tactix FM — the inbox  (/inbox)
 *
 * Everything that has happened to this club, in one place behind one icon.
 *
 * WHY IT IS A PAGE and not a drawer on the dashboard (chat 44). The
 * notifications WERE on the dashboard, as a stack of cards, and Ola's
 * complaint was precisely that: "I don't like how the Friendly accepted and
 * Friendly finished notification cards push the actual club dashboard down
 * the screen... I want the club card, league position and other important
 * dashboard information visible much higher up." A panel that overlays the
 * dashboard would still be code living on the dashboard's critical path. A
 * page is what /offers and /friendlies already are, so this is the
 * navigation the game already has rather than a new idea.
 *
 * ACTIONS STAY WHERE THEY ARE. Ola, item 12: moving the notices here must
 * not move the doing. A challenge is still accepted on /friendlies and a bid
 * is still answered on /offers; every line here is a link to the page that
 * can act on it.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'

interface Note {
  id: string
  kind: string
  title: string
  body: string
  href: string | null
  unread: boolean
  at: string
}

/** Lagos time, like every other time the game prints. */
const WHEN = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

/** "just now", "20 minutes ago", then the clock */
function ago(at: string): string {
  const mins = Math.floor((Date.now() - new Date(at).getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`
  const hours = Math.floor(mins / 60)
  if (hours < 20) return `${hours} hour${hours === 1 ? '' : 's'} ago`
  return WHEN.format(new Date(at))
}

/**
 * THE FOUR SHELVES (chat 44, from Ola's sketch).
 *
 * Derived from the notification's kind rather than stored on it, so adding
 * a new kind later cannot leave a message with no home: anything that is
 * not a friendly or an offer is club and league business, which is where a
 * manager would look for it anyway.
 */
type Tab = 'all' | 'friendlies' | 'offers' | 'league'

const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'friendlies', label: 'Friendlies' },
  { id: 'offers', label: 'Offers' },
  { id: 'league', label: 'League' },
]

function shelfOf(kind: string): Exclude<Tab, 'all'> {
  if (kind.startsWith('friendly_')) return 'friendlies'
  if (kind.startsWith('offer_')) return 'offers'
  return 'league'
}

export default function InboxPage() {
  const { loading: authLoading, signedIn } = useManager({ requireAuth: true })
  const [notes, setNotes] = useState<Note[]>([])
  const [unread, setUnread] = useState(0)
  const [tab, setTab] = useState<Tab>('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** the message open on the right; the first one shown until another is picked */
  const [sel, setSel] = useState<string | null>(null)

  const token = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    return data.session?.access_token ?? null
  }, [])

  const load = useCallback(async () => {
    const t = await token()
    if (!t) return
    try {
      const res = await fetch('/api/notifications', { headers: { Authorization: `Bearer ${t}` } })
      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not load your inbox.')
        return
      }
      setNotes(body.notifications ?? [])
      setUnread(body.unread ?? 0)
    } catch {
      setError('Could not reach the server.')
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    if (signedIn) void load()
  }, [signedIn, load])

  /**
   * Marked read optimistically, because the alternative is a list that sits
   * there still looking unread while a round trip finishes. The server is
   * the truth; this is only the dot.
   */
  async function markRead(id?: string) {
    setNotes((ns) => ns.map((n) => (!id || n.id === id ? { ...n, unread: false } : n)))
    setUnread((u) => (id ? Math.max(0, u - 1) : 0))
    const t = await token()
    if (!t) return
    await fetch('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify(id ? { id } : {}),
    }).catch(() => {})
  }

  if (authLoading || !signedIn) return null

  const shown = tab === 'all' ? notes : notes.filter((n) => shelfOf(n.kind) === tab)

  const current = shown.find((n) => n.id === sel) ?? shown[0] ?? null

  return (
    <main className="txg ib">
      <style>{css}</style>

      <header className="txg-head">
        <div className="ib-headtext">
          <h1 className="txg-title">Inbox</h1>
          <p className="txg-sub">
            Everything that has happened to your club. Each one links to where you act on it.
          </p>
        </div>
        <div className="txg-headside">
          {unread > 0 && (
            <button className="txg-btn quiet" onClick={() => void markRead()}>
              Mark all read
            </button>
          )}
        </div>
      </header>

      <div className="ib-body">
        <section className="txg-card ib-listcard" aria-label="Messages">
          <div className="txg-seg ib-tabs" role="tablist" aria-label="Which messages">
            {TABS.map((t) => {
              const n = t.id === 'all'
                ? notes.filter((x) => x.unread).length
                : notes.filter((x) => x.unread && shelfOf(x.kind) === t.id).length
              return (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={tab === t.id}
                  className={tab === t.id ? 'on' : undefined}
                  onClick={() => setTab(t.id)}
                >
                  {t.label}
                  {n > 0 && <em>{n}</em>}
                </button>
              )
            })}
          </div>

          {error && <p className="ib-err" role="alert">{error}</p>}

          {loading ? (
            <p className="ib-quiet">Loading&hellip;</p>
          ) : shown.length === 0 ? (
            <p className="ib-quiet">
              {tab === 'all'
                ? 'Nothing yet. Challenges, transfer offers and your results will arrive here.'
                : 'Nothing here yet.'}
            </p>
          ) : (
            <ul className="ib-list">
              {shown.map((n) => {
                const on = current?.id === n.id
                const look = lookOf(n.kind)
                return (
                  <li key={n.id}>
                    {/* the unread mark is a dot, not a colour on the words: a
                        message must still read properly once it has been read */}
                    <button
                      className={`ib-msg${on ? ' on' : ''}${n.unread ? ' unread' : ''}`}
                      aria-pressed={on}
                      onClick={() => {
                        setSel(n.id)
                        if (n.unread) void markRead(n.id)
                      }}
                    >
                      <span className={`ib-icon ib-tone ${look.tone}`} aria-hidden="true">
                        <svg viewBox="0 0 24 24"><path d={look.icon} /></svg>
                      </span>
                      <span className="ib-text">
                        <b>{n.title}</b>
                        <span>{n.body}</span>
                      </span>
                      <span className="ib-meta">
                        <i>{ago(n.at)}</i>
                        {n.unread && <span className="ib-dot" role="img" aria-label="Unread" />}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <article className="txg-card ib-read" aria-label="Message" aria-live="polite">
          {current ? (
            <>
              <p className={`txg-lab ib-kind ib-tone ${lookOf(current.kind).tone}`}>
                {lookOf(current.kind).label} &middot; {ago(current.at)}
              </p>
              <h2 className="ib-title">{current.title}</h2>
              <p className="ib-body-text">{current.body}</p>
              {/* ACTIONS STAY WHERE THEY ARE (Ola, item 12): the message
                  only points at the page that can act on it */}
            </>
          ) : (
            <div className="ib-none">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16v12H4zM4 7l8 6 8-6" /></svg>
              <p>Pick a message to read it here.</p>
            </div>
          )}

          <div className="ib-foot">
              {current?.href && (
                <div className="ib-acts">
                  <a className="txg-btn cta" href={current.href} onClick={() => { if (current.unread) void markRead(current.id) }}>
                    {actionOf(current.href)}
                  </a>
                </div>
              )}

          {/*
            Ola, item 12: the doing stays where it was. These are the two
            screens an unread line most often points at, so they are one tap
            away from here as well.
          */}
          <p className="ib-also">
            <a href="/friendlies">Friendlies &rarr;</a>
            <a href="/offers">Offers &rarr;</a>
          </p>
          </div>
        </article>
      </div>
    </main>
  )
}

/** What a message is, said on its icon and above its title. */
function lookOf(kind: string): { label: string; tone: string; icon: string } {
  if (kind.startsWith('friendly_')) {
    return { label: 'Friendly', tone: 'good', icon: 'M8 12h8M12 8v8M4 12a8 8 0 1 0 16 0 8 8 0 0 0-16 0' }
  }
  if (kind.startsWith('offer_')) {
    return { label: 'Offer', tone: 'coin', icon: 'M4 5h2l2.2 9.2a2 2 0 0 0 2 1.5h6.9a2 2 0 0 0 1.9-1.4L21 8H7' }
  }
  if (kind.startsWith('loan_')) {
    return { label: 'Loan', tone: 'good', icon: 'M7 7h11l-3-3M17 17H6l3 3' }
  }
  if (kind.startsWith('match') || kind.includes('result') || kind.includes('card')) {
    return { label: 'Match', tone: 'accent', icon: 'M4 20V10h4v10H4Zm6 0V4h4v16h-4Zm6 0v-7h4v7h-4Z' }
  }
  if (kind.startsWith('academy') || kind.includes('prospect')) {
    return { label: 'Academy', tone: 'accent', icon: 'M12 4 2 9l10 5 10-5-10-5ZM6 11v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5' }
  }
  return { label: 'Club', tone: 'pink', icon: 'M7 4h10v5a5 5 0 0 1-10 0zM12 14v4M8 20h8' }
}

/** The button under a message names the page it opens. */
function actionOf(href: string): string {
  const path = href.split('?')[0]
  if (path.startsWith('/offers')) return 'Answer on Offers'
  if (path.startsWith('/friendlies')) return 'Open friendlies'
  if (path.startsWith('/match/') || path.startsWith('/replay')) return 'See the match'
  if (path.startsWith('/loans')) return 'Open loans'
  if (path.startsWith('/market')) return 'Go to the market'
  if (path.startsWith('/squad')) return 'See the squad'
  if (path.startsWith('/fixtures')) return 'See fixtures'
  if (path.startsWith('/table')) return 'See the table'
  if (path.startsWith('/academy')) return 'Open the academy'
  if (path.startsWith('/training')) return 'Open training'
  if (path.startsWith('/club/')) return 'See the club'
  if (path.startsWith('/dashboard')) return 'Go to your club'
  return 'Open'
}

const css = `
/* ==========================================================================
   Inbox, Night, landscape (December 2026). The messages on the left, the
   one you picked on the right with the button to where you act on it.
   ========================================================================== */
main.ib { height: 100dvh; display: flex; flex-direction: column; gap: .75rem; }
main.ib .txg-head { margin-bottom: 0; flex: none; }
.ib-headtext { min-width: 0; }
.ib-headtext .txg-sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ib-body { flex: 1; min-height: 14rem; display: grid; grid-template-columns: minmax(18rem, 28.75rem) minmax(0, 1fr); gap: .75rem; }

.ib-listcard { min-height: 0; display: flex; flex-direction: column; gap: .5rem; padding: .625rem; }
.ib-tabs { flex: none; align-self: flex-start; }
.ib-tabs > button { display: inline-flex; align-items: center; gap: .35rem; }
.ib-tabs em {
  font-style: normal; font-size: .6875rem; font-weight: 700; min-width: 1.1rem; height: 1.1rem; line-height: 1.1rem;
  padding: 0 .25rem; border-radius: 999px; background: #D6246E; color: #FFFFFF; text-align: center;
}
.ib-err { flex: none; margin: 0; padding: .5rem .75rem; border-radius: .625rem; background: rgba(225, 29, 72, .14); border-left: 3px solid var(--tx-danger); color: #FECDD3; font-size: .875rem; }
.ib-quiet { margin: .5rem; color: var(--tx-muted); font-size: .9375rem; line-height: 1.5; }

.ib-list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .25rem; }
.ib-msg {
  display: grid; grid-template-columns: 2.25rem minmax(0, 1fr) auto; gap: .75rem; align-items: center;
  width: 100%; padding: .625rem .75rem; border: 0; border-radius: .75rem; background: transparent;
  color: var(--tx-text); text-align: left; cursor: pointer; font-family: var(--tx-body);
}
.ib-msg:hover { background: var(--tx-panel2); }
.ib-msg.on { background: #3A2C6B; }
.ib-icon { width: 2.25rem; height: 2.25rem; border-radius: .625rem; background: var(--tx-sunk); display: flex; align-items: center; justify-content: center; }
.ib-icon svg { width: 1.125rem; height: 1.125rem; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.ib-tone.good { color: var(--tx-good); }
.ib-tone.coin { color: var(--tx-coin); }
.ib-tone.accent { color: var(--tx-accent); }
.ib-tone.pink { color: var(--tx-pink); }
.ib-text { min-width: 0; display: flex; flex-direction: column; gap: .2rem; }
.ib-text b { font-size: .9375rem; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ib-msg.unread .ib-text b { font-weight: 700; }
.ib-text span { font-size: .8125rem; color: var(--tx-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ib-meta { display: flex; flex-direction: column; align-items: flex-end; gap: .375rem; }
.ib-meta i { font-style: normal; font-size: .75rem; color: var(--tx-muted); white-space: nowrap; }
.ib-dot { width: .5rem; height: .5rem; border-radius: 50%; background: #D6246E; }

.ib-read { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 1.5rem 1.75rem; display: flex; flex-direction: column; gap: .875rem; }
.ib-kind { flex: none; }
.ib-title { margin: 0; font: 700 2rem/1.05 var(--tx-cond); }
.ib-body-text { margin: 0; font-size: 1.0625rem; line-height: 1.5; max-width: 35rem; color: #E2E0EE; white-space: pre-line; }
.ib-foot { margin-top: auto; display: flex; flex-direction: column; gap: .875rem; }
.ib-acts { display: flex; gap: .625rem; }
.ib-acts .txg-btn { min-height: 2.875rem; padding: 0 1.25rem; text-decoration: none; display: inline-flex; align-items: center; }
.ib-none { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .5rem; color: var(--tx-muted); }
.ib-none svg { width: 2.5rem; height: 2.5rem; fill: none; stroke: var(--tx-accent); stroke-width: 1.5; stroke-linejoin: round; }
.ib-none p { margin: 0; }
.ib-also { display: flex; gap: 1.25rem; margin: 0; padding-top: .75rem; border-top: 1px solid var(--tx-rule); font-size: .875rem; }
.ib-also a { text-decoration: none; font-weight: 600; }

/* A phone held sideways: the message pane reads a little smaller. */
@media (max-height: 480px) {
  .ib-read { padding: 1rem 1.25rem; gap: .6rem; }
  .ib-title { font-size: 1.625rem; }
  .ib-body-text { font-size: .9375rem; }
}

/* A desktop window narrower than a phone held sideways: one column. */
@media (max-width: 720px) {
  main.ib { height: auto; min-height: 100dvh; }
  .ib-body { grid-template-columns: minmax(0, 1fr); }
  .ib-list, .ib-read { overflow: visible; }
  .ib-tabs { align-self: stretch; overflow-x: auto; }
}
`
