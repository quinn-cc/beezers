import { aperture } from '../shared/door.js'
import { cast, DEG, dist } from '../shared/geometry.js'
import { aimPoint, cockpitFov, radarRange } from '../shared/vision.js'
import { type Arena, type Pilot, type Position, type XZ, HZ } from '../shared/types.js'

export const quant = (n: number, unit: number) => Math.round(n / unit) * unit || 0

// Semantic instruments. A 16:9 cockpit at normal zoom with a 240-pixel
// radar. World-space estimates are intentionally lossy, even in plain sight.
// All AI (including demonstrations for training) uses these same instruments.
const aspect = 16 / 9
const pixels = 120
export class Instruments {
  readonly eye: Position
  readonly range: number
  readonly reveal: boolean
  private readonly tanV: number
  private readonly limit: number
  private readonly sin: number
  private readonly cos: number
  private readonly up: number
  private readonly flat: number
  private readonly roll: number
  private readonly level: number

  constructor(
    private readonly arena: Arena,
    private readonly me: Pilot,
    range: number,
  ) {
    const sight = arena.catalog.flags[me.flag]?.sight
    this.reveal = !!sight?.reveal
    this.range = me.jam || sight?.radar === 'off' ? 0 : radarRange(Math.max(...arena.map.size), 1, sight)
    this.limit = sight?.haze ? Math.min(range, 31) : range
    this.eye = aimPoint(me, arena)
    this.sin = Math.sin(me.yaw)
    this.cos = Math.cos(me.yaw)
    this.up = Math.sin(me.pitch)
    this.flat = Math.cos(me.pitch)
    this.roll = Math.sin(me.bank)
    this.level = Math.cos(me.bank)
    this.tanV = Math.tan((cockpitFov(aspect, sight) * DEG) / 2)
  }

  private foreground: (Position & { width: number; height: number })[] = []
  occlude(p: Position, width: number, height: number) {
    this.foreground.push({ x: p.x, y: p.y, z: p.z, width, height })
  }
  private covered(dx: number, dy: number, dz: number) {
    // Conservative center-ray occlusion by a visible foreground hull.
    // In particular, never read the pennant or height behind another tank.
    const run = dx * dx + dz * dz
    if (run < 0.001) return false
    for (const p of this.foreground) {
      const x = p.x - this.eye.x,
        z = p.z - this.eye.z
      const t = (x * dx + z * dz) / run
      if (t <= 0 || t >= 0.998) continue
      const y = this.eye.y + t * dy - p.y
      if (y >= 0 && y <= p.height && (x - t * dx) ** 2 + (z - t * dz) ** 2 < p.width * p.width) return true
    }
    return false
  }
  inView(point: Position) {
    const dx = point.x - this.eye.x,
      dy = point.y - this.eye.y,
      dz = point.z - this.eye.z
    const side = dx * this.cos + dz * this.sin
    const run = dx * this.sin - dz * this.cos
    const depth = run * this.flat + dy * this.up
    if (depth <= 0 || dx * dx + dy * dy + dz * dz > this.limit * this.limit) return false
    const rise = dy * this.flat - run * this.up
    const half = depth * this.tanV
    return (
      Math.abs(side * this.level + rise * this.roll) < half * aspect &&
      Math.abs(rise * this.level - side * this.roll) < half &&
      !this.covered(dx, dy, dz) &&
      !cast(this.arena.map, this.eye, point, 0.03, 'solid')
    )
  }

  // Quantize in screen coordinates *before* converting to a position. A
  // clipped objective retains a direction but never its off-radar distance.
  blip(p: XZ, edge = false) {
    if (!this.range) return
    const dx = p.x - this.eye.x,
      dz = p.z - this.eye.z
    const side = dx * this.cos + dz * this.sin,
      back = dz * this.cos - dx * this.sin
    const far = Math.max(Math.abs(side), Math.abs(back))
    if (!edge && far >= this.range) return
    const unit = this.range / pixels
    const ratio = edge ? Math.max(1, far / (this.range - 5 * unit)) : 1
    const x = quant(side / ratio, unit),
      z = quant(back / ratio, unit)
    return {
      x: quant(this.eye.x + x * this.cos - z * this.sin, 0.1),
      z: quant(this.eye.z + z * this.cos + x * this.sin, 0.1),
    }
  }
  scene(p: Position) {
    // Coarser depth at distance. Use a fixed resolution within each band
    // so range can't be recovered from the choice of quantization step.
    const d = dist(p, this.eye)
    const unit = d < 45 ? 0.125 : d < 95 ? 0.25 : d < 145 ? 0.5 : 1
    return { x: quant(p.x, unit), y: quant(p.y, Math.max(0.1, unit / 2)), z: quant(p.z, unit) }
  }
  door(tick: number) {
    const door = this.me.door
    if (!door || tick < door.start || tick >= door.expires) return
    const now = aperture(door, tick)
    return this.inView(now) ? this.scene(now) : this.blip(now, true)
  }
}

// A copy of the local camera, control feedback and HUD. Do not pass a
// server pilot (with locks, scoring or timers) to a policy. Estimate motion
// from successive cockpit poses, including during flight and after a warp.
export type Driver = Pick<
  Pilot,
  | 'team'
  | 'flag'
  | 'teamFlag'
  | 'grounded'
  | 'jumps'
  | 'zoned'
  | 'yaw'
  | 'pitch'
  | 'buried'
  | 'shield'
  | 'protected'
  | 'marked'
  | 'cooldown'
  | 'vx'
  | 'vy'
  | 'vz'
> &
  Position
export function readDriver(p: Pilot, seconds: number, prev?: Position): Driver {
  const x = quant(p.x, 0.05),
    y = quant(p.y, 0.05),
    z = quant(p.z, 0.05)
  const dt = prev && seconds > 0 && seconds < 0.5 && dist({ x, z }, prev) < seconds * 85 ? seconds : 0
  return {
    team: p.team,
    flag: p.flag,
    teamFlag: p.teamFlag,
    grounded: p.grounded,
    jumps: p.jumps,
    zoned: p.zoned,
    x,
    y,
    z,
    yaw: quant(p.yaw, 0.0015),
    pitch: quant(p.pitch, 0.002),
    buried: quant(p.buried, 0.05),
    shield: p.shield,
    protected: Number(p.protected > 0),
    marked: Number(p.marked > 0),
    cooldown: Number(!p.slots.some((t) => t <= 1 / HZ)),
    vx: prev && dt ? quant((x - prev.x) / dt, 0.5) : 0,
    vz: prev && dt ? quant((z - prev.z) / dt, 0.5) : 0,
    vy: prev && dt && Math.abs(y - prev.y) < dt * 50 ? quant((y - prev.y) / dt, 0.5) : 0,
  }
}
