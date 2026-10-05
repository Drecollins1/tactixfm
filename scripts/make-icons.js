/**
 * Tactix FM — the home screen icons (chat 42)
 *
 *   node scripts/make-icons.js
 *
 * Writes the PNGs the web app manifest points at. They are committed, so this
 * only needs running again if the mark or the colours change.
 *
 * It draws them rather than pulling in an image library: the mark is a plain
 * white T on the club green, which is legible at 48px on a phone home screen,
 * and a dependency for four flat images is not worth carrying.
 *
 * MASKABLE matters. Android crops an icon to whatever shape the launcher
 * uses -- circle, squircle, teardrop -- and anything outside the middle 80%
 * can be cut off. The maskable file keeps the mark well inside that circle;
 * the ordinary one fills the square.
 */

const { deflateSync } = require('node:zlib')
const { writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const GREEN = [31, 122, 77] // #1F7A4D, the crest green the dashboard already uses
const WHITE = [255, 255, 255]

/** a plain RGBA canvas */
function canvas(size, [r, g, b]) {
  const px = Buffer.alloc(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    px[i * 4] = r
    px[i * 4 + 1] = g
    px[i * 4 + 2] = b
    px[i * 4 + 3] = 255
  }
  return px
}

function rect(px, size, x0, y0, w, h, [r, g, b]) {
  for (let y = Math.max(0, y0); y < Math.min(size, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(size, x0 + w); x++) {
      const i = (y * size + x) * 4
      px[i] = r
      px[i + 1] = g
      px[i + 2] = b
      px[i + 3] = 255
    }
  }
}

/** the T, drawn relative to a box so it scales to any size */
function drawMark(px, size, boxX, boxY, boxSize) {
  const barH = Math.round(boxSize * 0.17)
  const stemW = Math.round(boxSize * 0.17)
  rect(px, size, boxX, boxY, boxSize, barH, WHITE)
  rect(px, size, boxX + Math.round((boxSize - stemW) / 2), boxY + barH, stemW, boxSize - barH, WHITE)
}

function crc32(buf) {
  let c
  const table = []
  for (let n = 0; n < 256; n++) {
    c = n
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
  // each scanline is prefixed with its filter byte, 0 = none
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function icon(size, { maskable }) {
  const px = canvas(size, GREEN)
  // a maskable icon keeps the mark inside the circle a launcher may crop to
  const box = Math.round(size * (maskable ? 0.4 : 0.56))
  drawMark(px, size, Math.round((size - box) / 2), Math.round((size - box) / 2), box)
  return png(size, px)
}

const out = join(__dirname, '..', 'public')
mkdirSync(out, { recursive: true })

const files = [
  ['icon-192.png', icon(192, { maskable: false })],
  ['icon-512.png', icon(512, { maskable: false })],
  ['icon-maskable-512.png', icon(512, { maskable: true })],
  // iOS uses this one for the home screen, and never a maskable icon
  ['apple-touch-icon.png', icon(180, { maskable: false })],
  // the little monochrome mark beside a notification on Android
  ['badge-96.png', icon(96, { maskable: true })],
]

for (const [name, data] of files) {
  writeFileSync(join(out, name), data)
  console.log(`${name.padEnd(24)} ${(data.length / 1024).toFixed(1)} KB`)
}
