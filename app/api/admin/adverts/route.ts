/**
 * Tactix FM — selling the boards  (/api/admin/adverts)
 *   header: Authorization: Bearer <access token>
 *
 * GET     every advert, newest first, with its impressions.
 * POST    sell a board: one new advert.
 * PATCH   change one, by id.
 * DELETE  remove one, by id.
 *
 * FOR THE OWNER AND NOBODY ELSE, through the same gate as /api/admin: unset
 * ALERT_MANAGER_ID means nobody gets in, and everybody else gets a 404 rather
 * than a 401. See lib/ownerOnly.ts.
 *
 * WHY THIS EXISTS. Putting an advertiser on a board used to mean an insert
 * typed into the SQL editor, which is fine for six house adverts seeded once
 * and miserable for a real campaign with artwork, a destination, a fortnight
 * of dates and a board somebody has paid for. Ola asked to be able to do all
 * of that without touching application code. This and app/admin/adverts are
 * that, and they are the whole of it -- there is no advertiser login, no
 * self-service, no basket and no invoice, by instruction and by preference.
 *
 * WHAT IT WILL NOT DO
 *
 *  - It does not touch `impressions`. That column is written by exactly one
 *    thing, take_adverts, once per advert per match opened. An admin screen
 *    that can edit the number a sponsor is billed against is an admin screen
 *    that makes the number worthless. It is returned, never accepted.
 *  - It does not accept `http://`, `javascript:`, `data:` or anything else
 *    that is not an ordinary secure web address, in either the artwork or
 *    the destination. The database refuses them too (116); this layer exists
 *    to say WHY in a sentence rather than return a constraint violation.
 *  - It does not invent a destination for an advert that has none. A board
 *    with no href is painted and is not tappable, which is the honest
 *    outcome and has been since the panel was built.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../../lib/supabaseAdmin'
import { notTheOwner } from '../../../../lib/ownerOnly'

/** the six faces, spelled as lib/pitchAds.ts and migration 116 spell them */
const BOARDS = ['far', 'near', 'city-left', 'city-right', 'tower-left', 'screen-right']
const CTAS = ['Visit', 'Shop']

const COLUMNS =
  'id, sponsor, body, bg, fg, weight, starts_at, ends_at, active, ' +
  'impressions, created_at, image_url, href, cta, slot'

class Bad extends Error {}

/** a colour the canvas can actually use: #rgb or #rrggbb, nothing else */
function colour(v: unknown, field: string, fallback: string): string {
  if (v === undefined || v === null || v === '') return fallback
  const s = String(v).trim()
  if (!/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(s)) {
    throw new Bad(`${field} has to be a hex colour like #0B1712.`)
  }
  return s
}

function web(v: unknown, field: string): string | null {
  if (v === undefined || v === null || String(v).trim() === '') return null
  const s = String(v).trim()
  if (!/^https:\/\/[^\s]+$/i.test(s)) {
    throw new Bad(`${field} has to be a full https:// address, or be left empty.`)
  }
  return s
}

function when(v: unknown, field: string): string | null {
  if (v === undefined || v === null || String(v).trim() === '') return null
  const d = new Date(String(v))
  if (Number.isNaN(d.getTime())) throw new Bad(`${field} is not a date I can read.`)
  return d.toISOString()
}

/**
 * The advert as the database should hold it.
 *
 * `partial` is the difference between POST and PATCH: creating needs a
 * sponsor and some words, changing one does not need to resend the fields it
 * is not changing.
 */
function clean(body: Record<string, unknown>, partial: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const given = (k: string) => Object.prototype.hasOwnProperty.call(body, k)

  if (!partial || given('sponsor')) {
    const s = String(body.sponsor ?? '').trim()
    if (!s) throw new Bad('An advert needs a sponsor -- the advertiser’s name.')
    if (s.length > 80) throw new Bad('The sponsor name is too long for the panel (80 characters).')
    out.sponsor = s
  }
  if (!partial || given('body')) {
    const s = String(body.body ?? '').trim()
    if (!s) throw new Bad('An advert needs its words, even if artwork covers them.')
    if (s.length > 120) throw new Bad('The words are too long for a board (120 characters).')
    out.body = s
  }
  if (!partial || given('bg')) out.bg = colour(body.bg, 'The background', '#0B1712')
  if (!partial || given('fg')) out.fg = colour(body.fg, 'The text colour', '#EDE7D9')

  if (!partial || given('weight')) {
    const n = Math.round(Number(body.weight ?? 1))
    if (!Number.isFinite(n) || n < 1 || n > 100) throw new Bad('Weight is a whole number from 1 to 100.')
    out.weight = n
  }
  if (!partial || given('starts_at')) out.starts_at = when(body.starts_at, 'The start date')
  if (!partial || given('ends_at')) out.ends_at = when(body.ends_at, 'The end date')

  if (out.starts_at && out.ends_at && String(out.ends_at) <= String(out.starts_at)) {
    throw new Bad('The campaign ends before it starts.')
  }

  if (!partial || given('active')) out.active = body.active !== false
  if (!partial || given('image_url')) out.image_url = web(body.image_url, 'The artwork address')
  if (!partial || given('href')) out.href = web(body.href, 'The destination')

  if (!partial || given('cta')) {
    const s = String(body.cta ?? '').trim()
    if (s && !CTAS.includes(s)) throw new Bad('The button word is Visit or Shop.')
    out.cta = s || null
  }
  if (!partial || given('slot')) {
    const s = String(body.slot ?? '').trim()
    if (s && !BOARDS.includes(s)) throw new Bad(`${s} is not one of the boards.`)
    out.slot = s || null
  }
  return out
}

function oops(err: unknown) {
  const message = err instanceof Bad
    ? err.message
    : err instanceof Error ? err.message : 'That did not work.'
  return NextResponse.json({ ok: false, error: message }, { status: 400 })
}

export async function GET(request: Request) {
  const no = await notTheOwner(request)
  if (no) return no
  try {
    const { data, error } = await supabaseAdmin
      .from('adverts')
      .select(COLUMNS)
      .order('created_at', { ascending: false })
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true, adverts: data ?? [], boards: BOARDS })
  } catch (err) {
    return oops(err)
  }
}

export async function POST(request: Request) {
  const no = await notTheOwner(request)
  if (no) return no
  try {
    const row = clean(await request.json(), false)
    const { data, error } = await supabaseAdmin
      .from('adverts')
      .insert(row)
      .select(COLUMNS)
      .single()
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true, advert: data })
  } catch (err) {
    return oops(err)
  }
}

export async function PATCH(request: Request) {
  const no = await notTheOwner(request)
  if (no) return no
  try {
    const body = (await request.json()) as Record<string, unknown>
    const id = String(body.id ?? '').trim()
    if (!id) throw new Bad('Which advert? No id was sent.')
    const row = clean(body, true)
    if (Object.keys(row).length === 0) throw new Bad('Nothing to change.')

    const { data, error } = await supabaseAdmin
      .from('adverts')
      .update(row)
      .eq('id', id)
      .select(COLUMNS)
      .single()
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true, advert: data })
  } catch (err) {
    return oops(err)
  }
}

/**
 * Remove an advert.
 *
 * It really does delete the row, and with it that advertiser's impression
 * history -- so the admin screen asks first, and anything that is merely
 * finished should be switched off (active = false) or given an end date
 * instead. Both of those stop it showing and keep the count.
 */
export async function DELETE(request: Request) {
  const no = await notTheOwner(request)
  if (no) return no
  try {
    const id = (new URL(request.url).searchParams.get('id') ?? '').trim()
    if (!id) throw new Bad('Which advert? No id was sent.')
    const { error } = await supabaseAdmin.from('adverts').delete().eq('id', id)
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return oops(err)
  }
}
