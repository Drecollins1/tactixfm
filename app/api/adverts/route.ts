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
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'

export async function GET(request: Request) {
  try {
    const want = Number(new URL(request.url).searchParams.get('count') ?? 6)
    const { data, error } = await supabaseAdmin.rpc('take_adverts', {
      p_count: Number.isFinite(want) ? Math.max(1, Math.min(12, Math.round(want))) : 6,
    })
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true, adverts: data ?? [] })
  } catch {
    // a blank board is better than a broken match page
    return NextResponse.json({ ok: true, adverts: [] })
  }
}
