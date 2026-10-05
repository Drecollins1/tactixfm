/**
 * Tactix FM — the home screen icons (chat 42)
 *
 *   node scripts/make-icons.js
 *
 * Writes the PNGs the web app manifest points at. They are committed, so this
 * only needs running again if the mark changes.
 *
 * THE MARK (chat 42, Ola: "this is ugly")
 *
 * The first version was a flat white T on a green square, drawn with whole
 * pixels. It looked like a placeholder because it was one: hard-edged,
 * jagged on the diagonal of a rounded launcher mask, and saying nothing about
 * the game.
 *
 * This draws a pitch from above -- mown stripes, the halfway line, the centre
 * circle and spot. It suits a game about shape and tactics far better than a
 * letter does, and it is made of big simple forms, which is what survives at
 * the 48 pixels a phone actually renders a home screen icon at. Fine chalk
 * detail would disappear there, so there is none.
 *
 * Everything is drawn at four times the final size and averaged down, which
 * is what gives the circle a smooth edge. There is no image library here on
 * purpose: four flat images are not worth a dependency, and a drawn mark can
 * be re-rendered at any size for ever.
 *
 * MASKABLE matters. Android crops an icon to its launcher's shape -- circle,
 * squircle, teardrop -- and anything outside the middle 80% can be cut. The
 * maskable file keeps the pitch well inside that circle; the ordinary one
 * fills the square.
 */

const { deflateSync } = require('node:zlib')
const { writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

/** how many samples per pixel edge; 4 means 16 samples averaged per pixel */
const SS = 4

/**
 * The stripes are deliberately close together in tone. Mown bands with a lot
 * of contrast fought the chalk at the size a phone actually draws a home
 * screen icon, and the whole thing turned busy -- the circle has to be the
 * thing you see first.
 */
const GRASS_DARK = [21, 101, 62]
const GRASS_LIGHT = [27, 114, 71]
const CHALK = [238, 246, 240]

function lerp(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ]
}

/**
 * Draw the pitch at `size`, with the mark filling `inset`..`1 - inset` of it.
 * Returns a flat RGBA buffer.
 */
function drawPitch(size, inset, { silhouette = false } = {}) {
  const px = Buffer.alloc(size * size * 4)
  const m0 = size * inset
  const m1 = size * (1 - inset)
  const span = m1 - m0

  const cx = size / 2
  const cy = size / 2
  const circleR = span * 0.19
  const ringW = span * 0.045
  const lineW = span * 0.038
  const spotR = span * 0.035

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // five mown bands across the pitch, alternating shade
      const band = Math.floor(((y - m0) / span) * 5)
      let colour = band % 2 === 0 ? GRASS_LIGHT : GRASS_DARK

      // a little depth, lighter at the top
      colour = lerp(colour, [255, 255, 255], 0.06 * (1 - y / size))

      // outside the mark's box on a maskable icon: plain grass, no lines
      const inside = x >= m0 && x <= m1 && y >= m0 && y <= m1

      if (inside) {
        const dx = x - cx
        const dy = y - cy
        const dist = Math.sqrt(dx * dx + dy * dy)

        // the centre circle, drawn as a ring
        if (Math.abs(dist - circleR) <= ringW / 2) colour = CHALK
        // the centre spot
        if (dist <= spotR) colour = CHALK
        // the halfway line, but not through the circle
        if (Math.abs(dy) <= lineW / 2 && dist > circleR + ringW / 2) colour = CHALK
      }

      const i = (y * size + x) * 4

      if (silhouette) {
        /**
         * A notification badge on Android is masked to a flat colour and only
         * its ALPHA is used. An opaque tile therefore comes out as a solid
         * white blob. So the badge is the chalk alone -- ring, spot and line
         * -- on nothing at all.
         */
        const isChalk = colour === CHALK
        px[i] = 255
        px[i + 1] = 255
        px[i + 2] = 255
        px[i + 3] = isChalk ? 255 : 0
        continue
      }

      px[i] = colour[0]
      px[i + 1] = colour[1]
      px[i + 2] = colour[2]
      px[i + 3] = 255
    }
  }
  return px
}

/** average SS x SS blocks down to one pixel, which is what smooths the edges */
function downsample(big, bigSize, out) {
  const px = Buffer.alloc(out * out * 4)
  for (let y = 0; y < out; y++) {
    for (let x = 0; x < out; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * bigSize + (x * SS + sx)) * 4
          r += big[i]
          g += big[i + 1]
          b += big[i + 2]
          a += big[i + 3]
        }
      }
      const n = SS * SS
      const i = (y * out + x) * 4
      px[i] = Math.round(r / n)
      px[i + 1] = Math.round(g / n)
      px[i + 2] = Math.round(b / n)
      // averaged too, so a silhouette's edges come out soft rather than jagged
      px[i + 3] = Math.round(a / n)
    }
  }
  return px
}

function crc32(buf) {
  const table = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  let crc = 0xffffffff
  for (const byte of buf) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function png(size, px) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0 // filter: none
    px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function icon(size, { maskable, silhouette }) {
  // a maskable icon pulls the lines inside the circle a launcher may crop to
  const inset = maskable ? 0.17 : 0.06
  const big = drawPitch(size * SS, inset, { silhouette })
  return png(size, downsample(big, size * SS, size))
}

const out = join(__dirname, '..', 'public')
mkdirSync(out, { recursive: true })

const files = [
  ['icon-192.png', icon(192, { maskable: false })],
  ['icon-512.png', icon(512, { maskable: false })],
  ['icon-maskable-512.png', icon(512, { maskable: true })],
  // iOS uses this for the home screen, and never a maskable icon
  ['apple-touch-icon.png', icon(180, { maskable: false })],
  // the small mark beside a notification on Android
  ['badge-96.png', icon(96, { maskable: true, silhouette: true })],
]

for (const [name, data] of files) {
  writeFileSync(join(out, name), data)
  console.log(`${name.padEnd(24)} ${(data.length / 1024).toFixed(1)} KB`)
}
