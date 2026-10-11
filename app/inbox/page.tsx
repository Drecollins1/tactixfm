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

  return (
    <main className="ce-page">
      <style>{css}</style>
      <div className="ce-frame">
        <p className="ce-top">
          <a href="/dashboard">&larr; Back</a>
        </p>

        <div className="ce-head">
          <h1 className="ce-title">Inbox</h1>
          {unread > 0 && (
            <button className="ce-all" onClick={() => void markRead()}>
              Mark all as read
            </button>
          )}
        </div>

        <nav className="ce-tabs" role="tablist">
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
        </nav>

        {error && <p className="ce-err">{error}</p>}

        {loading ? (
          <p className="ce-lede">Loading&hellip;</p>
        ) : shown.length === 0 ? (
          <p className="ce-lede">
            {tab === 'all'
              ? 'Nothing yet. Challenges, transfer offers and your results will arrive here.'
              : 'Nothing here yet.'}
          </p>
        ) : (
          <ul className="ce-list">
            {shown.map((n) => {
              const inner = (
                <>
                  <span className="ce-row">
                    <b>{n.title}</b>
                    <i>{ago(n.at)}</i>
                  </span>
                  <span className="ce-body">{n.body}</span>
                </>
              )
              return (
                <li key={n.id} className={n.unread ? 'unread' : undefined}>
                  {n.href ? (
                    <a href={n.href} onClick={() => void markRead(n.id)}>
                      {inner}
                    </a>
                  ) : (
                    <button onClick={() => void markRead(n.id)}>{inner}</button>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        {/*
          Ola, item 12: the doing stays where it was. These are the two
          screens an unread line most often points at, so they are one tap
          away from here as well.
        */}
        <p className="ce-also">
          <a href="/friendlies">Friendlies &rarr;</a>
          <a href="/offers">Offers &rarr;</a>
        </p>
      </div>
    </main>
  )
}

const css = `
.ce-page {
  --pitch:  #0B1712;
  --raised: #132019;
  --rule:   #26372D;
  --cream:  #EDE7D9;
  --muted:  #869A8D;
  --lamp:   #E9A13B;
  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Inter', system-ui, -apple-system, sans-serif;
  padding: 1rem 1rem 5rem;
}
.ce-frame { max-width: 46rem; margin: 0 auto; }
.ce-top { margin: 0 0 0.5rem; font-size: 0.9rem; }
.ce-top a { color: var(--lamp); text-decoration: none; }
.ce-head {
  display: flex; align-items: baseline; justify-content: space-between;
  gap: 1rem; margin: 0 0 0.75rem;
}
.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700; font-size: 2.1rem; margin: 0; letter-spacing: 0.01em;
}
.ce-all {
  background: none; border: 0; padding: 0; cursor: pointer;
  font-family: inherit; font-size: 0.85rem; color: var(--lamp);
  text-decoration: underline; white-space: nowrap;
}
.ce-tabs {
  display: flex; gap: 0.4rem; margin: 0 0 1rem; overflow-x: auto;
  -webkit-overflow-scrolling: touch; scrollbar-width: none;
}
.ce-tabs::-webkit-scrollbar { display: none; }
.ce-tabs button {
  display: inline-flex; align-items: center; gap: 0.35rem;
  background: transparent; color: var(--muted);
  border: 1px solid var(--rule); border-radius: 999px;
  padding: 0.35rem 0.85rem; cursor: pointer; white-space: nowrap;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600; font-size: 0.9rem;
}
.ce-tabs button.on { background: var(--lamp); color: #14100A; border-color: var(--lamp); }
.ce-tabs button em {
  font-style: normal; font-size: 0.72rem; font-weight: 700;
  background: #7A1F14; color: #fff; border-radius: 999px;
  min-width: 1.05rem; height: 1.05rem; line-height: 1.05rem; text-align: center;
  padding: 0 0.2rem;
}
.ce-tabs button.on em { background: #14100A; color: var(--lamp); }
.ce-lede { color: var(--muted); line-height: 1.5; margin: 0 0 1rem; }
.ce-err { color: #E2725B; margin: 0 0 1rem; }

.ce-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
.ce-list li a, .ce-list li button {
  display: block; width: 100%; text-align: left; cursor: pointer;
  background: var(--raised);
  border: 1px solid var(--rule);
  /* the unread mark is a stripe, not a colour on the words: a message must
     still read properly once it has been read */
  border-left: 3px solid transparent;
  border-radius: 0.6rem; padding: 0.7rem 0.85rem;
  color: var(--cream); text-decoration: none; font-family: inherit; font-size: 0.95rem;
}
.ce-list li.unread a, .ce-list li.unread button {
  border-left-color: var(--lamp);
  background: rgba(233, 161, 59, 0.07);
}
.ce-row { display: flex; align-items: baseline; justify-content: space-between; gap: 0.75rem; }
.ce-row b {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700; font-size: 1rem; letter-spacing: 0.01em;
}
.ce-row i { font-style: normal; color: var(--muted); font-size: 0.78rem; white-space: nowrap; }
.ce-body { display: block; margin-top: 0.2rem; color: var(--cream); opacity: 0.85; line-height: 1.4; }

.ce-also { display: flex; gap: 1.25rem; margin: 1.5rem 0 0; font-size: 0.9rem; }
.ce-also a { color: var(--lamp); text-decoration: none; font-weight: 500; }
`
