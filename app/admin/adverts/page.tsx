'use client'

/**
 * Tactix FM — selling the boards  (/admin/adverts)
 *
 * Everything needed to put a real advertiser on the pitch: artwork, where the
 * advert sends somebody, the dates the campaign runs, and which board it is
 * on. Owner only -- /api/admin/adverts answers 404 to everybody else.
 *
 * It exists so that selling a board is never again a hand-typed INSERT in the
 * SQL editor. There is no advertiser login behind it, no basket and no
 * invoice: Ola sells the board, Ola fills this in.
 *
 * THREE THINGS THIS SCREEN IS CAREFUL ABOUT
 *
 * 1. It says what a board will actually look like. A board with no artwork
 *    paints its words; a board with no destination is not tappable; the two
 *    structures are portrait and will squash words to nothing. All three are
 *    said next to the field rather than discovered on a phone afterwards.
 * 2. It never edits impressions. The figure is shown because it is what a
 *    sponsor asks for, and there is no control that can change it.
 * 3. Switching an advert off and deleting it are different things, and the
 *    difference is said out loud: one keeps the count, the other throws it
 *    away.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../../lib/supabase'

type Advert = {
  id: string
  sponsor: string
  body: string
  bg: string
  fg: string
  weight: number
  starts_at: string | null
  ends_at: string | null
  active: boolean
  impressions: number
  created_at: string
  image_url: string | null
  href: string | null
  cta: string | null
  slot: string | null
}

type Draft = {
  id?: string
  sponsor: string
  body: string
  bg: string
  fg: string
  weight: number
  starts_at: string
  ends_at: string
  active: boolean
  image_url: string
  href: string
  cta: string
  slot: string
}

/** the six faces, and what each one is actually like to advertise on */
const BOARDS: { id: string; name: string; note: string }[] = [
  { id: '', name: 'Anywhere', note: 'dealt round the four main boards with the rest' },
  { id: 'far', name: 'Behind the far goal', note: 'long and thin, 484 x 34 — words read well, artwork gets cropped hard' },
  { id: 'near', name: 'The near touchline', note: 'long and thin, 812 x 44 — the widest board, nearest the camera' },
  { id: 'city-left', name: 'Left hoarding', note: '96 x 98 — the best face in the ground. Artwork at about 240 x 255' },
  { id: 'city-right', name: 'Right hoarding', note: '96 x 98 — the other best face. Artwork at about 240 x 255' },
  { id: 'tower-left', name: 'The advertising tower', note: 'portrait, 35 x 74 — needs artwork at about 160 x 336. Words will be unreadable' },
  { id: 'screen-right', name: 'The raised screen', note: 'portrait, 36 x 56 — needs artwork at about 168 x 261. Words will be unreadable' },
]

const EMPTY: Draft = {
  sponsor: '', body: '', bg: '#0B1712', fg: '#EDE7D9', weight: 1,
  starts_at: '', ends_at: '', active: true,
  image_url: '', href: '', cta: '', slot: '',
}

const WHEN = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric',
})

/** an ISO instant as the value a datetime-local input wants, in Lagos time */
function forInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const lagos = new Date(d.getTime() + 60 * 60 * 1000)
  return lagos.toISOString().slice(0, 16)
}

/** and back again: what was typed is Lagos time, which is UTC+1 all year */
function fromInput(v: string): string {
  if (!v.trim()) return ''
  return new Date(new Date(`${v}:00Z`).getTime() - 60 * 60 * 1000).toISOString()
}

/**
 * IS THIS ADVERT ON THE BOARDS RIGHT NOW, by the same three conditions
 * take_adverts uses: active, started, not finished. Worked out here rather
 * than read from the server so the answer is current while the page is open.
 */
function standing(a: Advert): { label: string; tone: 'live' | 'off' | 'soon' | 'done' } {
  if (!a.active) return { label: 'Switched off', tone: 'off' }
  const now = Date.now()
  if (a.starts_at && new Date(a.starts_at).getTime() > now) {
    return { label: `Starts ${WHEN.format(new Date(a.starts_at))}`, tone: 'soon' }
  }
  if (a.ends_at && new Date(a.ends_at).getTime() <= now) {
    return { label: `Ended ${WHEN.format(new Date(a.ends_at))}`, tone: 'done' }
  }
  return { label: 'On the boards', tone: 'live' }
}

function boardName(slot: string | null): string {
  return BOARDS.find((b) => b.id === (slot ?? ''))?.name ?? (slot ?? 'Anywhere')
}

export default function AdvertsAdmin() {
  const [rows, setRows] = useState<Advert[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)

  const token = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    return data.session?.access_token ?? null
  }, [])

  const load = useCallback(async () => {
    try {
      const t = await token()
      if (!t) { setError('signin'); return }
      const res = await fetch('/api/admin/adverts', { headers: { Authorization: `Bearer ${t}` } })
      if (res.status === 404) { setError('This screen is for the owner only.'); return }
      const b = await res.json()
      if (!b.ok) throw new Error(b.error || 'Could not read the adverts.')
      setRows(b.adverts)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read the adverts.')
    }
  }, [token])

  useEffect(() => { void load() }, [load])

  const send = useCallback(
    async (method: 'POST' | 'PATCH' | 'DELETE', payload: unknown, query = '') => {
      setBusy(true)
      setSaid(null)
      try {
        const t = await token()
        if (!t) throw new Error('You are not signed in any more.')
        const res = await fetch(`/api/admin/adverts${query}`, {
          method,
          headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
          body: method === 'DELETE' ? undefined : JSON.stringify(payload),
        })
        const b = await res.json()
        if (!b.ok) throw new Error(b.error || 'That did not work.')
        await load()
        setDraft(null)
        setSaid(method === 'DELETE' ? 'Removed.' : 'Saved.')
      } catch (e) {
        setError(e instanceof Error ? e.message : 'That did not work.')
      } finally {
        setBusy(false)
      }
    },
    [token, load],
  )

  const save = useCallback(() => {
    if (!draft) return
    setError(null)
    const payload = {
      ...draft,
      starts_at: fromInput(draft.starts_at),
      ends_at: fromInput(draft.ends_at),
    }
    if (draft.id) void send('PATCH', payload)
    else void send('POST', payload)
  }, [draft, send])

  /** upload artwork and put the address it comes back with into the draft */
  const upload = useCallback(async (file: File) => {
    setBusy(true)
    setError(null)
    setSaid(null)
    try {
      const t = await token()
      if (!t) throw new Error('You are not signed in any more.')
      const form = new FormData()
      form.append('file', file)
      const res = await fetch('/api/admin/adverts/artwork', {
        method: 'POST', headers: { Authorization: `Bearer ${t}` }, body: form,
      })
      const b = await res.json()
      if (!b.ok) throw new Error(b.error || 'The upload did not work.')
      setDraft((d) => (d ? { ...d, image_url: b.url } : d))
      setSaid(`Artwork uploaded, ${Math.round(b.bytes / 1024)}KB. Still needs saving.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The upload did not work.')
    } finally {
      setBusy(false)
    }
  }, [token])

  const chosen = useMemo(
    () => BOARDS.find((b) => b.id === (draft?.slot ?? '')) ?? BOARDS[0],
    [draft?.slot],
  )

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d))

  return (
    <main className="ce-admin">
      <style>{css}</style>
      <div className="ce-wrap">
        <h1>The boards</h1>
        <p className="ce-sub">
          Who is on the advertising boards, and how to put somebody there.{' '}
          <a href="/admin">The numbers</a>
        </p>

        {error === 'signin' ? (
          <p className="ce-err">
            You are not signed in on this browser.{' '}
            <a href="/login?next=/admin/adverts">Sign in</a>, then come back.
          </p>
        ) : error ? (
          <p className="ce-err">{error}</p>
        ) : null}
        {said && <p className="ce-said">{said}</p>}

        {!draft && (
          <button className="ce-go" onClick={() => { setDraft({ ...EMPTY }); setSaid(null) }}>
            Sell a board
          </button>
        )}

        {draft && (
          <section className="ce-form">
            <h2>{draft.id ? 'Change this advert' : 'A new advert'}</h2>

            <label className="ce-f">
              <span>Advertiser</span>
              <input value={draft.sponsor} onChange={(e) => set({ sponsor: e.target.value })}
                placeholder="Who is paying for it" />
              <em>Shown as the heading when somebody taps the board.</em>
            </label>

            <label className="ce-f">
              <span>Words on the board</span>
              {/*
                NOT a sample advertiser's name, deliberately. The made-up
                advertisers used to judge the boards live in lib/devSampleAds.ts
                and never reach a production build; one of them put here as a
                placeholder would, and a plausible brand name sitting in the
                owner's advert form is a thing somebody could mistake for a
                real client.
              */}
              <input value={draft.body} onChange={(e) => set({ body: e.target.value })}
                placeholder="THE WORDS ON THE BOARD" />
              <em>
                Painted across the board when there is no artwork, and shown under the
                artwork in the panel when there is. Short works best — a board is about
                a quarter of a phone wide.
              </em>
            </label>

            <div className="ce-row">
              <label className="ce-f">
                <span>Background</span>
                <input type="color" value={draft.bg} onChange={(e) => set({ bg: e.target.value })} />
              </label>
              <label className="ce-f">
                <span>Text</span>
                <input type="color" value={draft.fg} onChange={(e) => set({ fg: e.target.value })} />
              </label>
              <label className="ce-f">
                <span>Weight</span>
                <input type="number" min={1} max={100} value={draft.weight}
                  onChange={(e) => set({ weight: Number(e.target.value) })} />
                <em>1 to 100. Higher comes round sooner.</em>
              </label>
            </div>

            <label className="ce-f">
              <span>Board</span>
              <select value={draft.slot} onChange={(e) => set({ slot: e.target.value })}>
                {BOARDS.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <em>{chosen.note}</em>
              {draft.slot && (
                <em className="ce-warn">
                  A board with any advert on it shows only its own adverts, taking turns
                  — nothing else will appear here.
                </em>
              )}
              {(draft.slot === 'tower-left' || draft.slot === 'screen-right') && !draft.image_url && (
                <em className="ce-warn">
                  This face is too narrow for words. Without artwork it will show as an
                  empty frame.
                </em>
              )}
            </label>

            <label className="ce-f">
              <span>Artwork</span>
              <input type="file" accept="image/png,image/jpeg,image/webp"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f) }} />
              <em>PNG, JPEG or WebP, up to 512KB. It is stored with the game, not linked from elsewhere.</em>
              <input value={draft.image_url} onChange={(e) => set({ image_url: e.target.value })}
                placeholder="https://… (or upload above, or leave empty for words only)" />
              {draft.image_url && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img className="ce-art" src={draft.image_url} alt="The artwork as it will appear" />
              )}
            </label>

            <div className="ce-row">
              <label className="ce-f">
                <span>Where it sends people</span>
                <input value={draft.href} onChange={(e) => set({ href: e.target.value })}
                  placeholder="https://…" />
                <em>Empty means the board is painted but cannot be tapped and goes nowhere.</em>
              </label>
              <label className="ce-f">
                <span>Button</span>
                <select value={draft.cta} onChange={(e) => set({ cta: e.target.value })}>
                  <option value="">Visit (default)</option>
                  <option value="Visit">Visit</option>
                  <option value="Shop">Shop</option>
                </select>
              </label>
            </div>

            <div className="ce-row">
              <label className="ce-f">
                <span>Starts</span>
                <input type="datetime-local" value={draft.starts_at}
                  onChange={(e) => set({ starts_at: e.target.value })} />
                <em>Lagos time. Empty means it is on from the moment it is saved.</em>
              </label>
              <label className="ce-f">
                <span>Ends</span>
                <input type="datetime-local" value={draft.ends_at}
                  onChange={(e) => set({ ends_at: e.target.value })} />
                <em>Lagos time. Empty means it runs until it is switched off.</em>
              </label>
            </div>

            <label className="ce-check">
              <input type="checkbox" checked={draft.active}
                onChange={(e) => set({ active: e.target.checked })} />
              <span>On the boards</span>
            </label>

            <div className="ce-buttons">
              <button className="ce-go" onClick={save} disabled={busy}>
                {busy ? 'Saving…' : draft.id ? 'Save changes' : 'Put it on the boards'}
              </button>
              <button className="ce-quiet" onClick={() => { setDraft(null); setError(null) }} disabled={busy}>
                Cancel
              </button>
            </div>
          </section>
        )}

        <h2>On the books</h2>
        {!rows && !error && <p className="ce-sub">Loading.</p>}
        {rows?.length === 0 && <p className="ce-sub">No adverts at all. The boards will be bare.</p>}

        <ul className="ce-list">
          {(rows ?? []).map((a) => {
            const s = standing(a)
            return (
              <li key={a.id} className="ce-item">
                <div className="ce-itemtop">
                  {a.image_url
                    /* eslint-disable-next-line @next/next/no-img-element */
                    ? <img className="ce-thumb" src={a.image_url} alt="" />
                    : <span className="ce-thumb words" style={{ background: a.bg, color: a.fg }}>
                        {a.body.slice(0, 18)}
                      </span>}
                  <div className="ce-itemwords">
                    <strong>{a.sponsor}</strong>
                    <span className="ce-itembody">{a.body}</span>
                    <span className={`ce-pill ${s.tone}`}>{s.label}</span>
                    <span className="ce-meta">
                      {boardName(a.slot)} · weight {a.weight} · {a.impressions.toLocaleString()} impressions
                      {a.href ? ` · ${a.cta || 'Visit'} → ${a.href.replace(/^https:\/\//, '')}` : ' · no destination'}
                    </span>
                  </div>
                </div>
                <div className="ce-buttons">
                  <button
                    className="ce-quiet"
                    onClick={() => {
                      setSaid(null)
                      setError(null)
                      setDraft({
                        id: a.id, sponsor: a.sponsor, body: a.body, bg: a.bg, fg: a.fg,
                        weight: a.weight, active: a.active,
                        starts_at: forInput(a.starts_at), ends_at: forInput(a.ends_at),
                        image_url: a.image_url ?? '', href: a.href ?? '',
                        cta: a.cta ?? '', slot: a.slot ?? '',
                      })
                    }}
                  >
                    Change
                  </button>
                  <button
                    className="ce-quiet"
                    disabled={busy}
                    onClick={() => void send('PATCH', { id: a.id, active: !a.active })}
                  >
                    {a.active ? 'Switch off' : 'Switch on'}
                  </button>
                  <button
                    className="ce-danger"
                    disabled={busy}
                    onClick={() => {
                      const sure = window.confirm(
                        `Delete ${a.sponsor} completely?\n\nThis throws away its ` +
                        `${a.impressions.toLocaleString()} impressions as well. To stop it ` +
                        `showing and keep the count, use Switch off instead.`,
                      )
                      if (sure) void send('DELETE', null, `?id=${encodeURIComponent(a.id)}`)
                    }}
                  >
                    Delete
                  </button>
                </div>
              </li>
            )
          })}
        </ul>

        <h2>About the numbers</h2>
        <p className="ce-note">
          <strong>Impressions</strong> counts the times an advert has been handed to
          somebody opening a match. It is not the times it was looked at, and nothing
          can promise that. An advert that takes several fifteen-second turns during one
          viewing is still one impression, and so is one served to somebody who closes
          the tab straight away. Up to twelve adverts are served per viewing, so while
          there are twelve or fewer live adverts every one of them is counted every time
          a match is opened and <strong>weight</strong> only decides the order they are
          dealt onto boards.
        </p>
      </div>
    </main>
  )
}

const css = `
.ce-admin {
  --pitch:#0B1712; --raised:#132019; --rule:#26372D;
  --cream:#EDE7D9; --muted:#869A8D; --lamp:#E9A13B;
  min-height:100dvh; background:var(--pitch); color:var(--cream);
  font-family:'Barlow', system-ui, sans-serif; padding:1.75rem 1rem 3rem;
}
.ce-wrap { max-width:44rem; margin:0 auto; }
.ce-admin h1 {
  font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:700; font-size:2rem; margin:0;
}
.ce-admin h2 {
  font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:700; font-size:1.1rem; margin:2rem 0 0.6rem;
}
.ce-sub { color:var(--muted); font-size:0.82rem; margin:0.2rem 0 1.2rem; }
.ce-sub a, .ce-err a { color:var(--lamp); }
.ce-err { color:#ffb4a8; font-size:0.9rem; }
.ce-said { color:#9fe0c2; font-size:0.9rem; }
.ce-note { color:var(--muted); font-size:0.8rem; line-height:1.6; }
.ce-note strong { color:var(--cream); }

.ce-go {
  background:var(--lamp); color:var(--pitch); border:0; border-radius:0.45rem;
  font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:700; font-size:0.95rem; padding:0.6rem 1.1rem; cursor:pointer;
}
.ce-go:disabled { opacity:0.55; cursor:default; }
.ce-quiet, .ce-danger {
  background:transparent; color:var(--cream);
  border:1px solid var(--rule); border-radius:0.45rem;
  font-size:0.8rem; padding:0.35rem 0.7rem; cursor:pointer;
}
.ce-danger { color:#ffb4a8; border-color:rgba(255,180,168,0.4); }
.ce-quiet:disabled, .ce-danger:disabled { opacity:0.5; cursor:default; }
.ce-buttons { display:flex; gap:0.5rem; flex-wrap:wrap; margin-top:0.7rem; }

.ce-form {
  background:var(--raised); border:1px solid var(--rule);
  border-radius:0.7rem; padding:1rem; margin:0.4rem 0 1rem;
}
.ce-form h2 { margin-top:0; }
.ce-f { display:block; margin:0 0 0.9rem; min-width:0; }
.ce-f > span {
  display:block; font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:600; font-size:0.72rem; letter-spacing:0.09em;
  text-transform:uppercase; color:var(--muted); margin-bottom:0.25rem;
}
.ce-f input[type=text], .ce-f input:not([type]), .ce-f input[type=number],
.ce-f input[type=datetime-local], .ce-f input[type=file], .ce-f select {
  width:100%; box-sizing:border-box;
  background:var(--pitch); color:var(--cream);
  border:1px solid var(--rule); border-radius:0.4rem;
  padding:0.45rem 0.55rem; font-family:inherit; font-size:0.9rem;
}
.ce-f input[type=color] {
  width:3rem; height:2.1rem; padding:2px; background:var(--pitch);
  border:1px solid var(--rule); border-radius:0.4rem;
}
.ce-f input + input { margin-top:0.4rem; }
.ce-f em {
  display:block; font-style:normal; color:var(--muted);
  font-size:0.72rem; line-height:1.45; margin-top:0.25rem;
}
.ce-f em.ce-warn { color:var(--lamp); }
.ce-row { display:grid; grid-template-columns:repeat(auto-fit, minmax(10rem,1fr)); gap:0.8rem; }
.ce-check { display:flex; align-items:center; gap:0.5rem; font-size:0.9rem; }
.ce-art {
  display:block; margin-top:0.5rem; max-width:10rem; max-height:10rem;
  border:1px solid var(--rule); border-radius:0.3rem; background:var(--pitch);
}

.ce-list { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:0.6rem; }
.ce-item {
  background:var(--raised); border:1px solid var(--rule);
  border-radius:0.7rem; padding:0.75rem;
}
.ce-itemtop { display:flex; gap:0.7rem; align-items:flex-start; }
.ce-thumb {
  width:3.4rem; height:3.4rem; flex:0 0 auto; object-fit:cover;
  border:1px solid var(--rule); border-radius:0.35rem; background:var(--pitch);
}
.ce-thumb.words {
  display:flex; align-items:center; justify-content:center; text-align:center;
  font-family:'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight:700; font-size:0.5rem; padding:0.2rem; overflow:hidden;
}
.ce-itemwords { display:flex; flex-direction:column; gap:0.15rem; min-width:0; }
.ce-itembody { color:var(--cream); font-size:0.82rem; }
.ce-meta { color:var(--muted); font-size:0.72rem; overflow-wrap:anywhere; }
.ce-pill {
  align-self:flex-start; font-size:0.65rem; letter-spacing:0.06em;
  text-transform:uppercase; border-radius:0.2rem; padding:0.1rem 0.35rem;
  font-family:'Barlow Semi Condensed', system-ui, sans-serif; font-weight:700;
}
.ce-pill.live { background:rgba(124,242,168,0.16); color:#7CF2A8; }
.ce-pill.off  { background:rgba(134,154,141,0.16); color:var(--muted); }
.ce-pill.soon { background:rgba(233,161,59,0.16); color:var(--lamp); }
.ce-pill.done { background:rgba(255,180,168,0.14); color:#ffb4a8; }
`
