/**
 * Tactix FM — drawing a footballer
 *
 * No sprite sheets, no models, no downloads. A player is about twenty strokes
 * of canvas, posed from three numbers: how fast he is moving, how far through
 * his stride he is, and what he is doing. On a cheap Android that matters more
 * than fidelity -- twenty-two of these cost nothing to fetch and nothing to
 * decode, and they redraw cleanly at any size because there is no bitmap to
 * stretch.
 *
 * The figure is built in units where 1 is a pixel at normal size, standing on
 * the spot his feet occupy, and the whole thing is multiplied by how near the
 * camera he is. So a man on the far touchline is the same drawing, smaller.
 */

export type Action = 'idle' | 'run' | 'kick' | 'cheer' | 'dive' | 'down'

export type Person = {
  /** where his feet are, on screen */
  x: number
  y: number
  /** how large to draw him */
  scale: number
  /** shirt */
  kit: string
  /** how far through his stride, in radians */
  phase: number
  /** 0 standing, 1 flat out */
  speed: number
  action: Action
  /** -1 facing left, 1 facing right */
  facing: number
  /** a ring round his feet while the commentary is naming him */
  marked?: boolean
}

const SKIN = ['#8D5524', '#C68642', '#E0AC69', '#5C3317', '#A0522D']

/** a settled, unchanging skin tone per shirt position, so nobody flickers */
export function skinFor(seed: number): string {
  return SKIN[Math.abs(Math.round(seed)) % SKIN.length]
}

function darker(hex: string, by = 0.65): string {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  const r = Math.round(((n >> 16) & 255) * by)
  const g = Math.round(((n >> 8) & 255) * by)
  const b = Math.round((n & 255) * by)
  return `rgb(${r},${g},${b})`
}

/**
 * The whole figure. Heights are measured up from the feet, so everything is
 * negative, and `facing` flips him by negating the horizontal.
 */
/**
 * How big a footballer is drawn against the pitch he stands on.
 *
 * A gantry camera makes players genuinely small -- about a fortieth of the
 * pitch's length -- and drawn at that honest size on a phone they were specks.
 * This is the one deliberate lie in the picture, and every football game ever
 * made tells it: the men are oversized so you can see what they are doing.
 */
const BUILD = 1.58

export function drawPerson(ctx: CanvasRenderingContext2D, p: Person, skin: string) {
  const u = p.scale * BUILD
  const f = p.facing

  // how far the limbs swing. A standing man still breathes a little.
  const swing = p.action === 'run' ? 0.55 + p.speed * 0.45 : p.action === 'idle' ? 0.06 : 0.2
  const legSwing = Math.sin(p.phase) * 7 * swing
  const armSwing = -Math.sin(p.phase) * 5 * swing
  // a running man rises on each stride
  const bob = p.action === 'run' ? Math.abs(Math.cos(p.phase)) * 1.4 * p.speed : 0
  const jump = p.action === 'cheer' ? Math.abs(Math.sin(p.phase * 0.7)) * 5 : 0

  ctx.save()
  ctx.translate(p.x, p.y)

  // the shadow stays on the ground whatever the body is doing
  ctx.fillStyle = 'rgba(0,0,0,0.28)'
  ctx.beginPath()
  ctx.ellipse(0, 0, 5 * u, 1.9 * u, 0, 0, Math.PI * 2)
  ctx.fill()

  if (p.marked) {
    ctx.strokeStyle = 'rgba(255,255,255,0.92)'
    ctx.lineWidth = 1.3 * u
    ctx.beginPath()
    ctx.ellipse(0, 0, 8.5 * u, 3.4 * u, 0, 0, Math.PI * 2)
    ctx.stroke()
  }

  ctx.scale(u, u)
  ctx.translate(0, -bob - jump)

  if (p.action === 'down') {
    // flat out: the whole man turned on his side
    ctx.rotate(f * 1.45)
    ctx.translate(0, -3)
  } else if (p.action === 'dive') {
    ctx.rotate(f * 0.95)
    ctx.translate(0, -4)
  }

  const shorts = darker(p.kit, 0.55)
  const hip = -11
  const shoulder = -20

  // ---- legs ------------------------------------------------------------
  ctx.strokeStyle = skin
  ctx.lineWidth = 2.6
  ctx.lineCap = 'round'
  const kick = p.action === 'kick' ? 9 * f : 0
  for (const side of [-1, 1]) {
    const reach = side * legSwing + (side > 0 ? kick : 0)
    const lift = p.action === 'run' ? Math.max(0, side * Math.cos(p.phase)) * 2.2 : 0
    ctx.beginPath()
    ctx.moveTo(0, hip)
    ctx.lineTo(reach * f, -lift)
    ctx.stroke()
    // boot
    ctx.fillStyle = '#15110D'
    ctx.beginPath()
    ctx.ellipse(reach * f + f * 0.8, -lift, 2, 1.1, 0, 0, Math.PI * 2)
    ctx.fill()
  }

  // ---- shorts ----------------------------------------------------------
  ctx.fillStyle = shorts
  ctx.beginPath()
  ctx.roundRect(-3.4, hip - 1, 6.8, 5, 1.4)
  ctx.fill()

  // ---- arms ------------------------------------------------------------
  ctx.strokeStyle = skin
  ctx.lineWidth = 2.1
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(side * 2.6, shoulder + 1)
    if (p.action === 'cheer') {
      ctx.lineTo(side * 5.4, shoulder - 7)
    } else if (p.action === 'dive') {
      ctx.lineTo(side * 2 + 8 * f, shoulder - 3)
    } else {
      ctx.lineTo(side * 3.6 + side * armSwing * 0.5 * f, shoulder + 7)
    }
    ctx.stroke()
  }

  // ---- shirt -----------------------------------------------------------
  ctx.fillStyle = p.kit
  ctx.beginPath()
  ctx.roundRect(-3.9, shoulder, 7.8, 10.5, 1.8)
  ctx.fill()
  // a hint of a sleeve, so the shirt reads as a shirt
  ctx.fillStyle = darker(p.kit, 0.82)
  ctx.beginPath()
  ctx.roundRect(-3.9, shoulder, 7.8, 2.6, 1.2)
  ctx.fill()

  // ---- head ------------------------------------------------------------
  ctx.fillStyle = skin
  ctx.beginPath()
  ctx.arc(f * 0.5, shoulder - 3.6, 3.1, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#17120E'
  ctx.beginPath()
  ctx.arc(f * 0.5, shoulder - 4.4, 3, Math.PI * 0.95, Math.PI * 2.05)
  ctx.fill()

  ctx.restore()
}
