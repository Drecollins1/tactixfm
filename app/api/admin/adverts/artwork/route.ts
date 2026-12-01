/**
 * Tactix FM — somewhere to put an advertiser's artwork
 *   POST /api/admin/adverts/artwork   (multipart form, field name `file`)
 *   header: Authorization: Bearer <access token>
 *
 * Takes an image, puts it in the `adverts` storage bucket, and hands back the
 * public address to save on the advert. Owner only, same gate as everything
 * else under /api/admin.
 *
 * WHY THE SERVER AND NOT THE BROWSER. Supabase can upload straight from a
 * page, but only by giving the browser a key or a write policy on the bucket
 * -- which means a bucket the world can write to, guarded by a rule, instead
 * of a bucket nothing can write to at all. The file goes through here on the
 * service key, the bucket has no write policy whatsoever, and the whole
 * question of who is allowed to upload collapses into the one owner check
 * that already exists.
 *
 * WHAT IT WILL NOT TAKE
 *
 *  - Anything over half a megabyte. A board face is 96 x 98 stage units;
 *    artwork for it is a few tens of kilobytes. A megabyte of artwork on a
 *    match page is a megabyte a manager in Lagos pays for on mobile data.
 *  - Anything that is not a PNG, a JPEG or a WebP, checked by what the file
 *    STARTS WITH and not by what it is called or what the browser claims.
 *    An extension is a suggestion.
 *  - SVG, deliberately, although an <img> will not run script in one. It is
 *    the one image format that is also a document, and the bucket is public:
 *    the reward for allowing it is nil and the cost of being wrong about it
 *    is an active file on a domain of ours.
 *
 * The name on the stored file is random. Nothing an advertiser sends is used
 * to build a path.
 */

import { NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '../../../../../lib/supabaseAdmin'
import { notTheOwner } from '../../../../../lib/ownerOnly'

const BUCKET = 'adverts'
const MOST = 512 * 1024

/** what the bytes actually are, from the first few of them */
function sniff(bytes: Uint8Array): { type: string; ext: string } | null {
  const at = (i: number) => bytes[i]
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) {
    return { type: 'image/png', ext: 'png' }
  }
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) {
    return { type: 'image/jpeg', ext: 'jpg' }
  }
  // RIFF....WEBP
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46
      && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) {
    return { type: 'image/webp', ext: 'webp' }
  }
  return null
}

export async function POST(request: Request) {
  const no = await notTheOwner(request)
  if (no) return no

  const bad = (error: string) => NextResponse.json({ ok: false, error }, { status: 400 })

  try {
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return bad('No file arrived.')
    if (file.size === 0) return bad('That file is empty.')
    if (file.size > MOST) {
      return bad(`That is ${Math.round(file.size / 1024)}KB. The limit is 512KB -- save it smaller.`)
    }

    const bytes = new Uint8Array(await file.arrayBuffer())
    const kind = sniff(bytes)
    if (!kind) return bad('That is not a PNG, a JPEG or a WebP.')

    const path = `${randomUUID()}.${kind.ext}`
    const { error } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(path, bytes, { contentType: kind.type, upsert: false })
    if (error) {
      // the likeliest cause by far, and the one with a one-line fix
      const hint = /bucket/i.test(error.message)
        ? ' -- the `adverts` bucket may not exist yet; see migration 116, step 4.'
        : ''
      return bad(`Storage refused it: ${error.message}${hint}`)
    }

    const { data } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path)
    return NextResponse.json({
      ok: true,
      url: data.publicUrl,
      bytes: file.size,
      type: kind.type,
    })
  } catch (err) {
    return bad(err instanceof Error ? err.message : 'That upload did not work.')
  }
}
