/**
 * Tactix FM — the boards round the pitch  (/api/adverts)
 *
 * GET  the boards to show for one viewing of a match.
 *
 * WHY ITS OWN ROUTE (chat 43). The obvious place was the match payload, but
 * the match page polls that every two seconds while a game is live. Serving
 * the boards there would have counted a sponsor forty-five impressions for one
 * person watching one half. So the page asks for boards once, when it opens,
 * and an impression means a viewing.
 *
 * The count is of boards SERVED, not boards looked at -- nobody can promise the
 * second -- and that is what the number should be called when it is ever shown
 * to anyone paying for it.
 *
 * ROTATION DID NOT CHANGE ANY OF THAT (migration 116). A face now holds a
 * playlist, so one advert may take its fifteen-second turn several times in
 * one viewing -- and it is still ONE impression, counted once here when the
 * boards are handed out. An advert served to somebody who shuts the tab after
 * five seconds is also one. The unit is "times served to somebody opening a
 * match", exactly as it was, and it is the only one of the two that cannot be
 * inflated by how long a browser is left open. See RELEASE-116.md.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

type Row = {
  id: string
  sponsor: string
  body: string
  bg: string
  fg: string
  image_url?: string | null
  href?: string | null
  cta?: string | null
  slot?: string | null
}

export async function GET(request: Request) {
  try {
    const want = Number(new URL(request.url).searchParams.get('count') ?? 6)
    const { data, error } = await supabaseAdmin.rpc('take_adverts', {
      p_count: Number.isFinite(want) ? Math.max(1, Math.min(12, Math.round(want))) : 6,
    })
    if (error) throw new Error(error.message)

    /*
      `image_url` in the database, `image` on the wire, because that is what
      the board code has always called it. The mapping is here rather than in
      lib/pitchAds.ts so that the one file the canvas and the link layer share
      keeps a single shape, whatever a column is named this year.

      Everything is coalesced to null rather than left undefined, so a row
      from a database WITHOUT migration 116 -- where these four come back
      absent -- produces exactly the payload the old route produced.
    */
    const adverts = ((data ?? []) as Row[]).map((a) => ({
      id: a.id,
      sponsor: a.sponsor,
      body: a.body,
      bg: a.bg,
      fg: a.fg,
      image: a.image_url ?? null,
      href: a.href ?? null,
      cta: a.cta ?? null,
      slot: a.slot ?? null,
    }))
    return NextResponse.json({ ok: true, adverts })
  } catch {
    // a blank board is better than a broken match page
    return NextResponse.json({ ok: true, adverts: [] })
  }
}
