import { apertureTick } from '../presentation.js'
import { aperture } from '../../shared/door.js'
import { radarRange, sceneTeam, radarTeam } from '../../shared/vision.js'
import { onRadar, shotTint } from '../../shared/shots.js'
import { cast, clamp, DEG, TAU } from '../../shared/geometry.js'
import { extents } from '../../shared/motion.js'
import { minDriveNormal, rampUp } from '../../shared/slopes.js'
import { alive, BASE_RADIUS, paletteFor, type Frame, type Pilot } from '../../shared/types.js'
import { aimPoint, silhouettes, visible } from '../../shared/vision.js'
import { wantsTouch, defaultRadarSize, type Prefs } from '../profile.js'
import { steeringBox, type Controls } from '../input.js'
import type { Field } from './arena.js'
import { radarInk } from './radar-ink.js'
import { drawApocalypseRadar, type ChartPen } from './apocalypse-chart.js'

const white = '#fbfff3',
  gold = '#ffe6a0',
  ink = '#0c1e24',
  aqua = '#91eee1'
const uiScale = 0.9
// Shared by the browser HUD and the desktop display compositor.
export const hudEdges = {
  color: [6, 23, 36],
  top: 80 / 255,
  bottom: 37 / 255,
  topEnd: 0.2,
  bottomStart: 0.85,
} as const

// The sight uses a center origin. Keep the stack beside the right rail
// and leave room for the altitude scale on narrower screens.
export function reloadLayout(w: number, h: number, r: number, slots: number, scale = 1, compact = false) {
  const width = Math.max(8, Math.floor((w / 50) * scale))
  const height = Math.max(4, Math.floor((h / 80) * scale))
  const step = height + Math.floor(height / 10) + 2
  const left = Math.min(Math.floor(w * 0.5) - width - 4, Math.round(r) + (compact ? 8 : width + 16))
  return { left, top: -Math.floor((step * slots - (step - height)) * 0.5), width, height, step }
}

export function panelLayout(w: number, h: number, prefs: Prefs, observer: boolean) {
  const touch = wantsTouch(prefs) && !observer
  const compact = touch || w < 680 || h < 466 || w < h * 0.94
  const gap = compact
    ? Math.round(clamp(Math.min(w, h) * 0.012, 6, 18))
    : Math.round(clamp(w / 64 + 1, 7, Math.min(50, h * 0.036)))
  const size = prefs.radarSize ?? defaultRadarSize
  // The 31 radar steps describe a share of screen height, independent of
  // zoom and console height. Compact layouts also reserve space for touch.
  const side = compact
    ? clamp((Math.min(w * 0.29, h * 0.26) * (14 + size)) / 22, 64, Math.min(h * 0.46, w * 0.45))
    : Math.round(Math.min((h * (14 + size)) / 60 - gap * 2, w * 0.61) * uiScale)
  const left = gap
  const bottom = compact ? h - Math.round(side) - (h < 480 ? 42 : 56) : gap
  const x = compact ? gap : prefs.showRadar ? side + gap * 2 : gap
  const height = compact
    ? Math.round(clamp(h * 0.123, 70, 100))
    : Math.round(Math.min(h * 0.3 * prefs.panelScale - gap * 2, h * 0.32) * uiScale)
  return { gap, side: Math.round(side), left, bottom, x, height, compact, touch }
}

// The score, console and status line share a base size. Keep compact touch
// layouts independent of the larger desktop text.
export function hudFont(w: number, h: number, prefs: Prefs) {
  const size =
    w >= 960 && h >= 540 ? Math.min(w * 0.017, clamp(h * 0.0215, 15, 36)) : clamp(h * 0.018, 12, 23)
  return Math.max(12, size * uiScale) * prefs.hudScale
}

// Anchor to the score text, not the edge of the translucent backing.
// Room depends on the taller of radar and log, even with the log folded.
export function scoreLayout(
  w: number,
  h: number,
  prefs: Prefs,
  observer: boolean,
  total: number,
  trace = false,
) {
  const { gap, side, height, compact } = panelLayout(w, h, prefs, observer)
  const major = Math.floor(h / 36)
  const base = hudFont(w, h, prefs)
  const fps = prefs.showFps ? clamp(base * 0.87, 11, 16) : 0
  const top = Math.ceil(
    Math.max(3 * major, Math.max(5, h * 0.006) + clamp(h * 0.045, 31, 54) + fps + 4 + (trace ? 118 : 0)),
  )
  const room = h - top - gap - Math.max(prefs.showRadar ? side : 0, prefs.showConsole ? height : 0) - 8
  const font = Math.min(base * 0.96, w * 0.0155, Math.max(11, room / (2.85 + 1.22 * total)))
  const lines = Math.max(2, Math.floor((room / font - 2.85) / 1.22))
  const slots = lines < total ? lines - 1 : lines
  return { top, left: w * 0.01, right: w * 0.98, edge: Math.max(5, major * 0.25), font, slots, compact }
}

// A screen-aligned diamond stretches toward the other deck. Use the
// observed cockpit as the datum, including on moving and sloped surfaces.
export function elevationMarker(delta: number, radius: number, unit: number) {
  const height = Math.abs(delta)
  if (!height) return
  // Begin at the edge of the dot. Fade the outline and arrow in as the
  // diamond emerges so even a sub-metre change has no visible step.
  const growth = Math.min(1, height / 16)
  return {
    direction: delta > 0 ? -1 : 1,
    half: radius + 2.1 * unit * growth,
    tip: radius + 17 * unit * growth,
    strength: Math.min(1, height / 4),
  }
}

// Keep a faint bearing even when a flag is many decks away.
export function radarFlagOpacity(delta: number) {
  return 0.16 + 0.84 * 2 ** (-Math.abs(delta) / 12)
}

// A round blip covers the footprint of the hull without revealing its
// heading. Blend in a small readable minimum at long range.
export function radarTank(size: Pick<ReturnType<typeof extents>, 'length' | 'r'>, k: number, unit: number) {
  return {
    radius: Math.hypot(2.4 * unit, Math.sqrt((4 * size.length * size.r) / Math.PI) * k),
    halfLength: Math.hypot(4.5 * unit, size.length * k),
    halfWidth: Math.hypot(3.1 * unit, size.r * k),
  }
}

// Intersect a bearing with the square radar, leaving space for the complete arrow.
export function radarEdge(x: number, y: number, r: number, inset: number) {
  const reach = Math.max(Math.abs(x), Math.abs(y))
  if (reach <= r) return
  const scale = (r - inset) / reach
  return { x: x * scale, y: y * scale, angle: Math.atan2(y, x) }
}

export function lockAnchor(
  projected: { x: number; y: number },
  ahead: number,
  side: number,
  w: number,
  h: number,
) {
  if (ahead <= 1 || !Number.isFinite(projected.x + projected.y)) return { x: side > 0 ? w : 0, y: h / 2 }
  return { x: clamp(projected.x, 0, 1) * w, y: clamp(projected.y, 0, 1) * h }
}

export type InstrumentView = Pick<Field, 'arena' | 'project' | 'flagLabels'> & {
  knockout?: Pick<Field['knockout'], 'radar'>
  camera: Pick<Field['camera'], 'position' | 'getEffectiveFOV' | 'aspect'>
  fx: { beams: Pick<Field['fx']['beams'], 'segments'> }
}
// Both renderers consume the same drawing commands. Only the browser
// needs a DOM element. The desktop records these paths for the live frame.
export interface InstrumentPen
  extends
    ChartPen,
    Pick<
      CanvasRenderingContext2D,
      | 'arc'
      | 'beginPath'
      | 'clearRect'
      | 'closePath'
      | 'fillRect'
      | 'font'
      | 'globalAlpha'
      | 'lineCap'
      | 'lineTo'
      | 'moveTo'
      | 'rect'
      | 'rotate'
      | 'scale'
      | 'shadowBlur'
      | 'shadowColor'
      | 'shadowOffsetY'
      | 'strokeRect'
      | 'textAlign'
      | 'textBaseline'
      | 'translate'
      | 'fillText'
      | 'strokeText'
    > {
  setTransform(a: number, b: number, c: number, d: number, x: number, y: number): void
  clip(): void
}
export class Instruments {
  private canvas?: HTMLCanvasElement
  private c: InstrumentPen
  private mounted: boolean
  private w = 1
  private h = 1
  private pixelRatio = 0
  private scale = 1
  constructor(
    private field: InstrumentView,
    canvas?: HTMLCanvasElement | InstrumentPen,
  ) {
    this.mounted = !canvas
    if (canvas && !('getContext' in canvas)) {
      this.c = canvas
      return
    }
    this.canvas = canvas ?? document.createElement('canvas')
    this.c = this.canvas.getContext('2d')!
    if (canvas) return
    this.canvas.className = 'instruments'
    this.canvas.setAttribute('aria-hidden', 'true')
    this.canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none'
    document.querySelector('#ui')!.before(this.canvas)
  }
  resize(w: number, h: number) {
    const ratio = this.canvas ? Math.max(window.devicePixelRatio, 1) : 1
    if (this.w === w && this.h === h && this.pixelRatio === ratio) return false
    this.w = w
    this.h = h
    this.pixelRatio = ratio
    if (this.canvas) {
      this.canvas.width = w * ratio
      this.canvas.height = h * ratio
    }
    this.c.setTransform(ratio, 0, 0, ratio, 0, 0)
    this.scale = clamp(Math.min(h / 850, w / 1240) * uiScale, 0.72, 1.6)
    return true
  }
  private line(x: number, y: number, u: number, v: number, color: string, width = 1) {
    const c = this.c
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(u, v)
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke()
  }
  private text(msg: string, x: number, y: number, color = white, size = 13) {
    const c = this.c
    c.font = '600 ' + Math.round(size) + 'px Barlow,sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.lineJoin = 'round'
    c.lineWidth = 2.6
    c.strokeStyle = '#071521bf'
    c.strokeText(msg, x, y)
    c.fillStyle = color
    c.fillText(msg, x, y)
  }
  private cross(x: number, y: number, d: number, color: string, weight = 1) {
    this.line(x - d, y, x + d, y, color, weight)
    this.line(x, y - d, x, y + d, color, weight)
  }
  private powerCross(x: number, y: number, reach: number, unit: number, delta = 0) {
    const alpha = this.c.globalAlpha
    this.c.globalAlpha = alpha * radarFlagOpacity(delta)
    this.cross(x, y, reach, ink, 3.6 * unit)
    this.cross(x, y, reach, white, 1.8 * unit)
    this.c.globalAlpha = alpha
  }
  private pennant(x: number, y: number, unit: number, color: string) {
    const c = this.c
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(x, y - 10 * unit)
    c.lineTo(x + 8 * unit, y - 8 * unit)
    c.lineTo(x, y - 4 * unit)
    c.strokeStyle = ink
    c.lineWidth = 2.8 * unit
    c.stroke()
    c.fillStyle = color
    c.fill()
    this.line(x, y, x, y - 10 * unit, white, 1.15 * unit)
  }
  private bearing(x: number, y: number, r: number, unit: number, color: string, lane = 0) {
    const edge = radarEdge(x, y, r, (9 + lane * 12) * unit)
    if (!edge) return false
    const c = this.c
    c.save()
    c.translate(edge.x, edge.y)
    c.rotate(edge.angle)
    c.scale(unit, unit)
    c.beginPath()
    c.moveTo(6, 0)
    c.lineTo(-5, -5)
    c.lineTo(-2.6, 0)
    c.lineTo(-5, 5)
    c.closePath()
    c.lineWidth = 2.4
    c.lineJoin = 'round'
    c.strokeStyle = ink
    c.stroke()
    c.fillStyle = color
    c.fill()
    c.restore()
    return true
  }
  private radar(me: Pilot, f: Frame, prefs: Prefs, t: number, watch: boolean) {
    const { arena, camera } = this.field,
      { catalog, map, rules } = arena
    const c = this.c,
      layout = panelLayout(this.w, this.h, prefs, watch)
    const r = layout.side * 0.5,
      small = layout.compact,
      unit = clamp(r / 130, 0.68, 1.75)
    const cx = layout.left + r,
      cy = this.h - layout.bottom - r
    const sight = catalog.flags[me.flag]?.sight
    const span = Math.max(...map.size)
    const range = radarRange(span, prefs.radar, sight)
    const k = r / range
    const tank = (p: Pilot) => radarTank(extents(catalog.flags[p.flag]?.motion), k, unit)
    const self = tank(me)
    const color = (team: string) => paletteFor(catalog, team).hud
    const cos = Math.cos(me.yaw),
      sin = Math.sin(me.yaw)
    const offset = (x: number, z: number) => ({
      x: ((x - me.x) * cos + (z - me.z) * sin) * k,
      y: ((z - me.z) * cos - (x - me.x) * sin) * k,
    })
    c.save()
    c.translate(cx, cy)
    c.fillStyle = 'rgba(4,20,26,' + Math.min(0.95, prefs.opacity + 0.055) + ')'
    c.fillRect(-r, -r, r * 2, r * 2)
    c.strokeStyle = '#dfebd885'
    c.lineWidth = 1
    c.strokeRect(-r + 0.5, -r + 0.5, 2 * r - 1, 2 * r - 1)
    c.beginPath()
    c.rect(-r + 1, -r + 1, 2 * r - 2, 2 * r - 2)
    c.clip()
    if (me.jam || sight?.radar === 'off') {
      for (let i = 0; i < 220; i++) {
        c.fillStyle = i % 2 ? '#eeeada88' : '#91abb955'
        c.fillRect(Math.cos(i * 7 + t * 132) * r, Math.sin(t + i * 5) * r, 9, 1.4)
      }
      this.text('JAMMED', 0, 0, gold, 14 * unit)
      c.restore()
      return
    }
    const fov = Math.atan(Math.tan(camera.getEffectiveFOV() * DEG * 0.5) * camera.aspect)
    c.save()
    c.fillStyle = '#a4fbe918'
    c.beginPath()
    c.moveTo(0, 0)
    c.lineTo(-2 * r * Math.tan(fov), -2 * r)
    c.lineTo(2 * r * Math.tan(fov), -2 * r)
    c.closePath()
    c.fill()
    for (const i of [-1, 1]) this.line(0, 0, i * 2 * r * Math.tan(fov), -2 * r, '#aae7d1aa')
    c.rotate(-me.yaw)
    c.scale(k, k)
    c.translate(-me.x, -me.z)
    c.lineWidth = 1.3 / k
    c.strokeStyle = '#f9efdbbc'
    if (map.wetlands?.length) {
      c.save()
      c.beginPath()
      c.rect(-map.size[0] / 2, -map.size[1] / 2, ...map.size)
      c.clip()
      c.lineJoin = c.lineCap = 'round'
      for (const wet of map.wetlands) {
        c.beginPath()
        c.moveTo(...wet.path[0])
        c.strokeStyle = wet.kind === 'water' ? '#4bd2ef29' : '#d39c5c29'
        c.lineWidth = wet.width
        if (wet.path.length === 1) c.lineTo(wet.path[0][0] + 0.01, wet.path[0][1])
        for (let i = 1; i < wet.path.length; i++) c.lineTo(...wet.path[i])
        c.stroke()
      }
      c.restore()
    }
    c.strokeRect(-map.size[0] / 2, -map.size[1] / 2, ...map.size)
    const minUp = minDriveNormal(catalog.physics.maxSlope)
    if (map.surface) drawApocalypseRadar(c, me.y, k, minUp, map.surface)
    for (const b of map.blocks) {
      c.save()
      c.translate(...b.at)
      c.rotate(b.yaw * DEG)
      const w = b.size[0],
        h = b.size[1]
      const above = me.y - b.height - b.floor
      const climbable = b.kind === 'ramp' && rampUp(b) >= minUp
      c.fillStyle = (climbable ? radarInk.ramp : b.shootThrough ? radarInk.transparent : radarInk.solid)(
        above,
      )
      c.strokeStyle = radarInk.edge(above)
      c.lineWidth = 0.75 / k
      c.fillRect(-w / 2, -h / 2, w, h)
      c.strokeRect(-w / 2, -h / 2, w, h)
      if (climbable) {
        for (const s of [-1, 1]) this.line(0, -h * 0.31, s * w * 0.33, h * 0.2, radarInk.arrows(above), 1 / k)
      }
      c.restore()
    }
    if (rules.mode === 'capture' || rules.mode === 'relay')
      rules.teams.forEach((id, i) => {
        const [x, z] = map.bases[i],
          deck = map.basePlatforms?.[i],
          w = Math.max(deck ? deck.size[0] * 0.5 : BASE_RADIUS, (4 * unit) / k),
          d = Math.max(deck ? deck.size[1] * 0.5 : BASE_RADIUS, (4 * unit) / k)
        c.lineWidth = (1.3 * unit) / k
        c.strokeStyle = color(id)
        c.save()
        c.translate(x, z)
        c.rotate((deck?.yaw ?? 0) * DEG)
        c.strokeRect(-w, -d, 2 * w, 2 * d)
        c.restore()
      })
    for (const g of map.gates.flat()) {
      c.save()
      c.translate(...g.at)
      c.rotate(g.yaw * DEG)
      const half = g.halfWidth ?? 4
      this.line(-half, 0, half, 0, '#eeb8ff', 2 / k)
      c.restore()
    }
    if (rules.mode === 'relay')
      for (const [x, z] of map.beacons) {
        c.beginPath()
        c.arc(x, z, Math.max(4.25, 3 / k), 0, TAU)
        c.strokeStyle = gold
        c.lineWidth = 1.4 / k
        c.stroke()
      }
    c.restore()
    // H hides only loose powers. Team flags and carrier marks stay visible.
    if (prefs.radarFlags)
      for (const item of f.pickups) {
        if (item.cooldown) continue
        const p = offset(item.x, item.z)
        this.powerCross(p.x, p.y, 3.6 * unit, unit, item.y - me.y)
      }
    for (const beam of this.field.fx.beams.segments) {
      if (!onRadar(catalog, beam.flag, beam.owner, me.id, sight?.reveal)) continue
      const a = offset(beam.from.x, beam.from.z),
        b = offset(beam.to.x, beam.to.z)
      c.save()
      c.globalAlpha *= Math.min(1, 2.4 * (1 - beam.age / beam.life))
      this.line(a.x, a.y, b.x, b.y, ink, 3.3 * unit)
      this.line(a.x, a.y, b.x, b.y, beam.color, 1.74 * unit)
      c.restore()
    }
    for (const shot of f.shots) {
      if (!onRadar(catalog, shot.flag, shot.owner, me.id, sight?.reveal)) continue
      const { x, y } = offset(shot.x, shot.z),
        shade = shotTint(catalog, shot.team, shot.flag)
      if (shot.kind === 'wave') {
        c.beginPath()
        c.arc(x, y, shot.radius * k, 0, TAU)
        c.strokeStyle = shade
        c.stroke()
        continue
      }
      const d = shot.yaw - me.yaw
      this.line(x, y, x - Math.sin(d) * unit * 6, y + Math.cos(d) * unit * 6, shade, 1.55 * unit)
      c.fillStyle = white
      c.fillRect(x - unit, y - unit, unit * 2, unit * 2)
    }
    // A carried flag shares its carrier's interpolated bearing. Draw all
    // crosses before tanks so the team-colored center remains readable.
    for (const b of f.teamFlags) {
      const carrier = b.owner === me.id ? me : b.owner && f.pilots.find((p) => p.id === b.owner)
      const at = carrier || b
      const { x, y } = offset(at.x, at.z)
      const tint = color(b.team)
      c.save()
      c.globalAlpha *= radarFlagOpacity(at.y - me.y)
      if (!this.bearing(x, y, r, unit, tint)) {
        const reach = carrier === me ? self.halfLength : carrier ? tank(carrier).radius : 0
        const d = b.owner ? Math.max(9 * unit, reach + 4 * unit) : 6 * unit
        this.cross(x, y, d, ink, 3.7)
        this.cross(x, y, d, tint, 2.2)
        // Only neutral objectives (baton and crown) keep the extra icon.
        if (b.owner && b.team === '*') this.pennant(x + d * 0.8, y - 2 * unit, unit, tint)
      }
      c.restore()
    }
    const carried = me.teamFlag && f.teamFlags.find((b) => b.owner === me.id)
    if (carried && (rules.mode === 'capture' || rules.mode === 'relay')) {
      const charging = rules.mode === 'relay' && !carried.charged
      const target = charging
        ? map.beacons.reduce((a, b) =>
            Math.hypot(a[0] - me.x, a[1] - me.z) < Math.hypot(b[0] - me.x, b[1] - me.z) ? a : b,
          )
        : map.bases[rules.teams.indexOf(me.team)]
      if (target) {
        const { x, y } = offset(...target)
        this.bearing(x, y, r, unit, charging ? gold : color(me.team), 1)
      }
    }
    for (const p of silhouettes(f, me, arena)) {
      if (p.id === me.id || !visible(me, p, arena, 'radar')) continue
      const { x, y } = offset(p.x, p.z)
      const paint = color(radarTeam(me, p, catalog))
      if (p.id === me.lock && !p.teamFlag && this.bearing(x, y, r, unit, paint, 1)) continue
      const { radius } = tank(p)
      const level = elevationMarker(p.y - me.y, radius, unit)
      if (level) {
        const { direction, half, tip, strength } = level
        c.save()
        c.globalAlpha *= strength
        c.translate(x, y)
        c.scale(1, direction)
        c.beginPath()
        c.moveTo(0, -half)
        c.lineTo(half, 0)
        c.lineTo(0, tip)
        c.lineTo(-half, 0)
        c.closePath()
        c.strokeStyle = ink
        c.lineWidth = 3.2 * unit
        c.stroke()
        c.strokeStyle = paint
        c.lineWidth = 1.35 * unit
        c.stroke()
        c.beginPath()
        c.moveTo(0, tip)
        c.lineTo(-2.15 * unit * strength, tip - 3.8 * unit * strength)
        c.lineTo(2.15 * unit * strength, tip - 3.8 * unit * strength)
        c.closePath()
        c.fillStyle = paint
        c.fill()
        c.restore()
      }
      if (p.flag) this.powerCross(x, y, radius + 3.8 * unit, unit, p.y - me.y)
      c.beginPath()
      c.arc(x, y, radius, 0, TAU)
      c.strokeStyle = ink
      c.lineWidth = 2
      c.stroke()
      c.fillStyle = paint
      c.fill()
      if (p.id === me.lock) {
        c.strokeStyle = gold
        c.lineWidth = 1.4
        const half = Math.max(6, radius + 2 * unit)
        c.strokeRect(x - half, y - half, 2 * half, 2 * half)
      }
    }
    if (me.door) {
      const tick = apertureTick(f)
      if (tick >= me.door.start && tick < me.door.expires) {
        const at = aperture(me.door, tick)
        const { x, y } = offset(at.x, at.z)
        // Keep a single filled dot on the bearing even beyond radar range.
        const radius = Math.max(1.75, 2.15 * unit)
        const ratio = Math.max(1, Math.max(Math.abs(x), Math.abs(y)) / (r - radius - 2))
        c.fillStyle = '#76fff7'
        c.beginPath()
        c.arc(x / ratio, y / ratio, radius, 0, TAU)
        c.fill()
      }
    }
    const { halfLength, halfWidth } = self
    if (me.flag && alive(me)) this.powerCross(0, 0, halfLength + 4 * unit, unit)
    c.fillStyle = alive(me) ? white : '#b7cccc'
    c.strokeStyle = ink
    c.lineWidth = 1.6
    c.beginPath()
    c.moveTo(0, -halfLength)
    c.lineTo(halfWidth, halfLength)
    c.lineTo(0, halfLength * 0.55)
    c.lineTo(-halfWidth, halfLength)
    c.closePath()
    c.stroke()
    c.fill()
    const north = { x: -sin, y: -cos },
      edge = (r - 20 * unit) / Math.max(Math.abs(sin), Math.abs(cos))
    this.text('N', edge * north.x, edge * north.y, aqua, Math.max(10, 13 * unit))
    if (!small) this.text(Math.round(range) + ' m', -r + 24 * unit, r - 12 * unit, '#def2e6', 12 * unit)
    c.restore()
  }

  private powerNames(prefs: Prefs) {
    const { flagLabels, camera, arena } = this.field
    if (!flagLabels.length) return
    const size = Math.max(12, Math.round(15 * this.scale * prefs.hudScale))
    const step = Math.ceil(size * 1.28)
    const placed: { x: number; y: number; half: number }[] = []
    for (const { point, name, color, carried } of flagLabels) {
      const v = this.field.project(point)
      if (!v.front || v.x < 0 || v.x > 1 || v.y < 0 || v.y > 1) continue
      // Check the fabric, not a floating label that might peek over a wall.
      const cloth = { x: point.x, y: point.y - 0.3, z: point.z }
      if (cast(arena.map, camera.position, cloth)) continue
      const half = Math.min(this.w / 2, (name.length * 0.31 + 0.5) * size)
      const x = clamp(v.x * this.w, half, this.w - half)
      const base = v.y * this.h - step * (carried && prefs.labels ? 1.8 : 0.8)
      let y = Math.max(step / 2, base)
      // A row of distant flags can otherwise draw names on top of each other.
      for (let i = 0; i < placed.length; i++) {
        if (!placed.some((p) => Math.abs(x - p.x) < half + p.half && Math.abs(y - p.y) < step - 0.5)) break
        if (y < 1.5 * step) break
        y -= step
      }
      if (y < base - 0.5) this.line(x, y + 0.5 * step, v.x * this.w, base + 0.4 * step, '#f8f6e877')
      this.text(name, x, y, color ?? gold, size)
      placed.push({ x, y, half })
    }
  }
  private labels(me: Pilot, f: Frame, prefs: Prefs) {
    const a = this.field.arena,
      { catalog } = a
    for (const p of silhouettes(f, me, a)) {
      if (p.id === me.id || !alive(p)) continue
      if (me.lock === p.id && !catalog.flags[p.flag]?.sight.noBlip) {
        const dx = p.x - me.x,
          dz = p.z - me.z,
          sn = Math.sin(me.yaw),
          cs = Math.cos(me.yaw)
        const { x, y } = lockAnchor(
          this.field.project(p),
          sn * dx - cs * dz,
          cs * dx + sn * dz,
          this.w,
          this.h,
        )
        const c = this.c,
          k = prefs.hudScale
        c.save()
        c.translate(x, y)
        c.scale(k, k)
        c.beginPath()
        for (const sign of [-1, 1]) {
          c.moveTo(sign * 15, -25)
          c.lineTo(sign * 40, -40)
          c.lineTo(sign * 40, 40)
          c.lineTo(sign * 15, 25)
        }
        c.strokeStyle = ink
        c.lineWidth = 5
        c.stroke()
        c.strokeStyle = gold
        c.lineWidth = 3
        c.stroke()
        c.restore()
        this.text(
          p.name,
          clamp(x, 59, this.w - 59),
          y < 54 * k ? y + 50 * k : y - 50 * k,
          gold,
          Math.max(12, 15 * this.scale * k),
        )
        continue
      }
      if (!prefs.labels || !visible(me, p, a, 'scene')) continue
      if (cast(a.map, this.field.camera.position, aimPoint(p, a), 0, 'shot')) continue
      const v = this.field.project(p, 2.75)
      if (!v.front) continue
      this.text(
        p.name,
        v.x * this.w,
        v.y * this.h - 9,
        paletteFor(catalog, sceneTeam(me, p, catalog)).hud,
        Math.max(12, 15 * this.scale),
      )
    }
  }

  private sight(me: Pilot, prefs: Prefs, pointer: Controls['pointer'], watch: boolean) {
    const c = this.c,
      u = this.scale * prefs.hudScale
    const box = steeringBox(this.w, this.h, prefs.sensitivity)
    const compact = wantsTouch(prefs) && !watch
    const r = compact ? Math.min(this.w * 0.14, this.h * 0.12) : box.radius
    const dim = 'rgba(255,254,223,.67)'
    c.save()
    c.translate(box.x, box.y)
    const shaft = prefs.steering !== 'keys' && !compact && !watch
    c.shadowColor = '#071813'
    c.shadowBlur = 2
    c.shadowOffsetY = 0.6
    if (shaft) {
      c.lineWidth = 1
      c.strokeStyle = 'rgba(255,250,210,.54)'
      c.strokeRect(-r, -r, 2 * r, 2 * r)
      const d = box.dead
      c.strokeStyle = dim
      c.strokeRect(-d, -d, 2 * d, 2 * d)
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          this.line(r * a, r * b, r * a, r * b - b * 10, gold, 1.6)
          this.line(r * a, r * b, r * a - a * 10, r * b, gold, 1.6)
        }
      if (pointer.active) {
        const px = clamp(pointer.x, -r, r),
          py = clamp(pointer.y, -r, r)
        this.line(px, -r, px, -r + 7, gold, 2)
        this.line(-r, py, -r + 7, py, gold, 2)
        c.beginPath()
        c.arc(px, py, 3.5, 0, TAU)
        c.fillStyle = white
        c.fill()
        c.strokeStyle = ink
        c.lineWidth = 1.4
        c.stroke()
      }
    }
    const cy = 0
    const aim = me.lock ? gold : white
    for (const s of [-1, 1]) {
      this.line(s * 4 * u, cy, s * 12 * u, cy, aim, 1.6)
      this.line(0, cy + s * 4 * u, 0, cy + s * 12 * u, aim, 1.6)
    }
    this.cross(0, cy, 1.1, aim, 1.7)
    const heading = (360 + me.yaw / DEG) % 360
    const head = -r - 10 * u,
      n = compact ? 2 : 4
    const spacing = r / (n * 5)
    for (let i = Math.floor(heading - n * 5); i <= Math.ceil(heading + n * 5); i++) {
      const x = (i - heading) * spacing
      if (Math.abs(x) > r + 1) continue
      const major = i % 5 === 0
      this.line(x, head, x, head - (major ? 7 : 3) * u, major ? white : dim, major ? 1.35 : 1)
      if (major && !compact && (i % 10 === 0 || r > 130)) {
        const label = (360 + i) % 360
        const text = ['N', 'E', 'S', 'W'][label / 90] ?? String(label).padStart(3, '0')
        this.text(text, x, head - 18 * u, label % 90 === 0 ? gold : white, Math.max(11, 13 * u))
      }
    }
    c.fillStyle = gold
    c.beginPath()
    c.moveTo(-4 * u, head + 6 * u)
    c.lineTo(0, head)
    c.lineTo(4 * u, head + 6 * u)
    c.fill()
    if (!compact && me.y > 0.05) {
      const by = r + 11 * u
      for (let i = Math.max(0, Math.ceil(me.y - 10)); i <= me.y + 10; i++) {
        const ty = ((me.y - i) * r) / 10
        this.line(by, ty, by + (i % 5 ? 3 : 8) * u, ty, dim)
        if (i % 5 === 0) this.text(String(i), by + 19 * u, ty, white, Math.max(10, 13 * u))
      }
      this.line(by - 4 * u, 0, by + 8 * u, 0, gold, 2.4)
    }
    const slots = me.slots.slice().sort((a, b) => a - b)
    const { left, top, width, height, step } = reloadLayout(
      this.w,
      this.h,
      r,
      slots.length,
      prefs.hudScale * (compact ? 1 : uiScale),
      compact,
    )
    c.shadowBlur = 0
    c.shadowOffsetY = 0
    for (let i = 0; i < slots.length; i++) {
      const y = top + i * step
      c.fillStyle = '#09191788'
      c.fillRect(left - 1, y - 1, width + 2, height + 2)
      if (slots[i] <= 0) {
        c.fillStyle = 'rgba(255,255,255,.78)'
        c.fillRect(left, y, width, height)
      } else {
        const fill = Math.floor(width * clamp(1 - slots[i] / (me.reload || 1), 0, 1))
        c.fillStyle = 'rgba(79,249,105,.75)'
        if (fill) c.fillRect(left, y, fill, height)
        c.fillStyle = 'rgba(255,72,58,.79)'
        const start = fill > 0 ? fill + 1 : 0
        if (start < width) c.fillRect(left + start, y, width - start, height)
      }
    }
    c.restore()
  }
  draw(me: Pilot, f: Frame, prefs: Prefs, t: number, pointer: Controls['pointer'], watch: boolean) {
    const c = this.c
    c.clearRect(0, 0, this.w, this.h)
    if (!me.id || f.stage === 'over') {
      if (this.mounted) document.body.classList.remove('color-wash')
      return
    }
    this.labels(me, f, prefs)
    this.powerNames(prefs)
    if (alive(me) && f.stage === 'play') this.sight(me, prefs, pointer, watch)
    if (prefs.showRadar) this.radar(this.field.knockout?.radar(me) ?? me, f, prefs, t, watch)
    if (this.mounted)
      document.body.classList.toggle('color-wash', !!this.field.arena.catalog.flags[me.flag]?.sight.colorWash)
  }
  save(view: HTMLCanvasElement) {
    if (!this.canvas) return
    const frame = document.createElement('canvas')
    frame.width = view.width
    frame.height = view.height
    const c = frame.getContext('2d')!
    c.drawImage(view, 0, 0)
    c.drawImage(this.canvas, 0, 0, view.width, view.height)
    frame.toBlob((blob) => {
      if (!blob) return
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = 'Beezers-' + Date.now() + '.png'
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    })
  }
  dispose() {
    if (!this.mounted) return
    this.canvas?.remove()
    document.body.classList.remove('color-wash')
  }
}
