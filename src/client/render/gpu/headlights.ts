import * as T from 'three'
import { fleetModels } from '../../../shared/garage.js'
import type { Layout, Model } from '../../../shared/content.js'
import { DEG, signPose } from '../../../shared/geometry.js'
import {
  alive,
  type Arena,
  type ClientPacket,
  type HeadlightMode,
  type Frame,
  type Pilot,
} from '../../../shared/types.js'
import { extents } from '../../../shared/motion.js'
import type { Tank } from '../tank.js'
import type { Flares } from './flares.js'
import { headPairs, roofLimit, profileSize, lightFloats } from './lamplight.js'

const { smoothstep } = T.MathUtils
const vectors = (n: number) => Array.from({ length: n }, () => new T.Vector4())
const src = new T.Vector3(),
  edge = new T.Vector3(),
  forward = new T.Vector3(),
  arm = new T.Vector3(),
  eyeRay = new T.Vector3()
const idleMount: [number, number, number] = [1.05, 1.15, -2.48]

function mount(model: Model) {
  return (
    model.headlights ??
    model.parts.find((p) => p.mount === 'hull' && p.shape === 'light' && p.mirror && p.at[2] < 0)?.at ??
    idleMount
  )
}

interface Obstruction {
  x: number
  z: number
  bottom: number
  top: number
  radius: number
  ux: number
  uz: number
  vx: number
  vz: number
  owner?: string
  ramp?: boolean
}

function bounds(
  x: number,
  z: number,
  yaw: number,
  w: number,
  h: number,
  y: number,
  top: number,
  owner?: string,
): Obstruction {
  const s = Math.sin(yaw),
    c = Math.cos(yaw)
  return {
    x,
    z,
    bottom: y,
    top,
    owner,
    radius: Math.hypot(w, h),
    ux: c * w,
    uz: s * w,
    vx: -s * h,
    vz: c * h,
  }
}

// One horizontal shadow map per lens. Rasterize the silhouettes of solid
// blocks and visible hulls in light space using perspective-correct depth.
// Work scales with projected edges rather than casting each pixel's ray.
export class BeamProfile {
  readonly pixels = new Float32Array(headPairs * 2 * profileSize)
  readonly texture = new T.DataTexture(this.pixels, profileSize, headPairs * 2, T.RedFormat, T.FloatType)
  private level: Obstruction[]
  private start = 0
  constructor(map: Layout) {
    this.level = map.blocks.map((b) => {
      const surface = bounds(
        ...b.at,
        b.yaw * DEG,
        b.size[0] * 0.5,
        b.size[1] * 0.5,
        b.floor,
        b.floor + b.height,
      )
      surface.ramp = b.kind === 'ramp'
      return surface
    })
    this.texture.name = 'Headlight occlusion'
    this.texture.needsUpdate = true
  }
  private project(ax: number, az: number, bx: number, bz: number) {
    if (az < 0.03 && bz < 0.03) return
    if (az < 0.03) {
      ax += ((bx - ax) * (0.03 - az)) / (bz - az)
      az = 0.03
    }
    if (bz < 0.03) {
      bx += ((ax - bx) * (0.03 - bz)) / (az - bz)
      bz = 0.03
    }
    let a = (1 + ax / az) * (0.5 * profileSize) - 0.5
    let b = (1 + bx / bz) * (0.5 * profileSize) - 0.5
    if (a > b) {
      const tmp = a
      a = b
      b = tmp
      const t = az
      az = bz
      bz = t
    }
    if (b < 0 || a > profileSize - 1 || b - a < 1e-7) return
    const first = Math.max(0, Math.ceil(a)),
      end = Math.min(profileSize - 1, Math.floor(b))
    const slope = (1 / bz - 1 / az) / (b - a)
    let v = 1 / az + (first - a) * slope
    for (let j = first; j <= end; j++, v += slope) {
      const index = this.start + j
      this.pixels[index] = Math.min(this.pixels[index], 1 / v)
    }
  }
  write(row: number, lens: T.Vector3, direction: T.Vector3, id: string, vehicles: Obstruction[] = []) {
    this.start = row * profileSize
    this.pixels.fill(64, this.start, this.start + profileSize)
    const h = Math.max(0.001, Math.hypot(direction.x, direction.z)),
      fx = direction.x / h,
      fz = direction.z / h
    for (const surfaces of [this.level, vehicles])
      for (const b of surfaces) {
        if (id === b.owner || lens.y < b.bottom - 0.04 || lens.y > b.top + 0.05) continue
        // Intersect the wedge at the lamp's height. A full bounding box
        // would throw a shadow across the unoccupied foot of a ramp.
        const cut = b.ramp ? T.MathUtils.clamp((lens.y - b.bottom) / (b.top - b.bottom), 0, 1) : 0
        const dx = b.x - lens.x - cut * b.vx,
          dz = b.z - lens.z - cut * b.vz
        const depth = dx * fx + dz * fz
        if (depth + b.radius < 0.02 || depth - b.radius > 58) continue
        const lateral = dz * fx - dx * fz
        if (Math.abs(lateral) > depth + b.radius * 1.46) continue
        const ux = b.uz * fx - b.ux * fz,
          uz = b.ux * fx + b.uz * fz
        const vx = (b.vz * fx - b.vx * fz) * (1 - cut),
          vz = (b.vx * fx + b.vz * fz) * (1 - cut)
        const a = lateral - ux - vx,
          b0 = depth - uz - vz
        const c = lateral + ux - vx,
          d = depth + uz - vz
        const e = lateral + ux + vx,
          f = depth + uz + vz
        const g = lateral - ux + vx,
          j = depth - uz + vz
        this.project(a, b0, c, d)
        this.project(c, d, e, f)
        this.project(e, f, g, j)
        this.project(g, j, a, b0)
      }
  }
}
export class Underpasses {
  private readonly entrances: {
    x: number
    z: number
    width: number
    roof: number
    normal: { x: number; z: number }
  }[] = []
  private readonly marked = new Set<number>()
  readonly centers = vectors(roofLimit)
  readonly axes = vectors(roofLimit)
  readonly count: number
  constructor(map: Layout) {
    const roofs = map.blocks.filter((b) => b.blackout)
    this.count = roofs.length
    if (this.count > roofLimit) throw Error('Too many unlit ceilings')
    for (const [i, b] of roofs.entries()) {
      for (const sign of b.signs ?? [])
        if (sign.kind === 'entrance') {
          this.entrances.push({ ...signPose(b, sign), width: sign.width / 2, roof: b.floor })
          this.marked.add(i)
        }
      const a = b.yaw * DEG
      this.centers[i].set(...b.at, b.size[0] * 0.5, b.size[1] * 0.5)
      this.axes[i].set(Math.cos(a), Math.sin(a), b.floor, Math.min(7.5, Math.min(...b.size) * 0.27))
    }
  }
  // A physical approach ramp avoids toggling on the first dark frame.
  strength(p: { x: number; y: number; z: number }) {
    let strength = 0
    for (let i = 0; i < this.count; i++) {
      const { x, z: w, y, w: d } = this.centers[i],
        axes = this.axes[i]
      if (p.y >= axes.z - 0.1) continue
      const dx = p.x - x,
        dz = p.z - y
      const u = w - Math.abs(dx * axes.x + dz * axes.y)
      const v = d - Math.abs(-dx * axes.y + dz * axes.x)
      strength = Math.max(strength, smoothstep(Math.min(u, v), this.marked.has(i) ? -0.2 : -6.5, 1.5))
    }
    // Engage on the open approach, without lighting up beside a solid
    // retaining wall or spilling across the top of the bridge.
    for (const { x, z, normal: n, width, roof } of this.entrances) {
      if (p.y >= roof - 0.1) continue
      const along = (p.x - x) * n.x + (p.z - z) * n.z
      if (along < -2 || along > 14) continue
      const across = Math.abs((p.x - x) * n.z - (p.z - z) * n.x)
      const fade = 1 - smoothstep(across, width - 0.25, width + 1.5)
      strength = Math.max(strength, fade * (1 - smoothstep(along, 0, 14)))
    }
    return strength
  }
}

type Rig = Pick<Tank, 'root' | 'model'> & {
  attachments?: Pick<Tank['attachments'], 'current' | 'deployment'>
}
type Driver = { unit: Pilot; tank: Rig; energy: number; rank: number }
export class Headlights {
  private localMode?: HeadlightMode
  private lastMode: HeadlightMode = 'auto'
  private engaged?: boolean
  private click?: boolean
  // Apply immediately to the local driver. Everyone else, including a
  // cockpit observer, sees the lamp setting from the authoritative frame.
  configure(mode: HeadlightMode | undefined, send: (packet: ClientPacket) => void) {
    this.localMode = mode
    if (mode && mode !== this.lastMode) {
      send({ op: 'headlights', mode })
      this.lastMode = mode
    }
  }
  takeClick() {
    const click = this.click
    this.click = undefined
    return click
  }
  private switchSound(driver: Pilot) {
    if (!this.localMode || !alive(driver)) {
      this.engaged = undefined
      this.click = undefined
      return
    }
    const strength = this.driverActive ? this.candidates[0].energy : 0
    // Different on/off thresholds prevent chatter when stopped at an entrance.
    const on = strength > (this.engaged ? 0.002 : 0.045)
    if (this.engaged !== undefined && on !== this.engaged) this.click = on
    this.engaged = on
  }
  readonly cover: Underpasses
  private readonly shadows: BeamProfile
  private readonly offsets = new Map<string, ReturnType<typeof mount>>()
  private readonly lamps = vectors(headPairs)
  private readonly axes = vectors(headPairs)
  private readonly widths = vectors(headPairs)
  private readonly state = new T.Vector4()
  private readonly candidates: Driver[] = []
  private readonly blockers: Obstruction[] = []
  readonly uniforms: Record<string, T.IUniform>
  constructor(private arena: Arena) {
    this.cover = new Underpasses(arena.map)
    this.shadows = new BeamProfile(arena.map)
    this.state.set(0, this.cover.count, arena.map.style.night ? 1 : 0, 0)
    this.uniforms = {
      uHeadState: { value: this.state },
      uLamps: { value: this.lamps },
      uBeamDir: { value: this.axes },
      uLensSpan: { value: this.widths },
      uCeiling: { value: this.cover.centers },
      uRoofAxes: { value: this.cover.axes },
      uBeamProfile: { value: this.shadows.texture },
    }
    for (const model of fleetModels(arena.catalog)) this.offsets.set(model.id, mount(model))
  }
  get driverActive() {
    return this.candidates[0]?.rank === -1
  }
  get count() {
    return this.state.x
  }
  update(
    frame: Frame,
    viewer: Pilot,
    tanks: ReadonlyMap<string, Rig>,
    eye: T.Vector3,
    flares: Flares,
    low: boolean,
  ) {
    this.candidates.length = this.blockers.length = 0
    if (!this.cover.count && this.localMode !== 'on' && !frame.pilots.some((p) => p.headlights === 'on')) {
      this.state.x = 0
      this.switchSound(viewer)
      return
    }
    for (const unit of frame.pilots) {
      const tank = tanks.get(unit.id)
      if (!alive(unit) || !tank || (!tank.root.visible && unit.id !== viewer.id)) continue
      const distance = tank.root.position.distanceToSquared(eye)
      if (distance > 190 * 190) continue
      const s = extents(this.arena.catalog.flags[unit.flag]?.motion)
      this.blockers.push(bounds(unit.x, unit.z, unit.yaw, s.r, s.length, unit.y, unit.y + s.h, unit.id))
      const mode = unit.id === viewer.id && this.localMode ? this.localMode : unit.headlights
      const energy = mode === 'on' ? 1 : mode === 'off' ? 0 : this.cover.strength(unit)
      if (energy <= 0.001) continue
      this.candidates.push({ unit, tank, energy, rank: unit.id === viewer.id ? -1 : distance })
    }
    this.candidates.sort((a, b) => a.rank - b.rank)
    this.switchSound(viewer)
    const limit = low ? 3 : headPairs
    this.state.x = Math.min(limit, this.candidates.length)
    for (let i = 0; i < this.candidates.length; i++) {
      const { unit, tank, energy } = this.candidates[i]
      const stock = this.offsets.get(tank.model.id) ?? idleMount
      const kit = tank.attachments
      const mount = kit?.current?.style.headlights
      const fit = mount && kit ? kit.deployment : 0
      const x = mount ? T.MathUtils.lerp(stock[0], mount[0], fit) : stock[0]
      const y = mount ? T.MathUtils.lerp(stock[1], mount[1], fit) : stock[1]
      const z = mount ? T.MathUtils.lerp(stock[2], mount[2], fit) : stock[2]
      // The animated hull retracts into the replacement kit. Use the
      // vehicle pose, independent of the hull's scale, recoil and roll.
      tank.root.updateWorldMatrix(true, false)
      const world = tank.root.matrixWorld
      src.set(0, y, z - 0.052).applyMatrix4(world)
      forward.set(0, 0, -1).transformDirection(world)
      // Never subtract two nearly coincident world positions for Narrow.
      arm.setFromMatrixColumn(world, 0)
      const span = Math.abs(x) * arm.length()
      arm.normalize()
      if (i < limit) {
        this.lamps[i].set(src.x, src.y, src.z, energy)
        this.axes[i].set(forward.x, forward.y, forward.z, 0)
        this.widths[i].set(arm.x, arm.y, arm.z, span)
      }
      for (let j = 0; j < 2; j++) {
        edge.copy(src).addScaledVector(arm, j === 0 ? -span : span)
        if (i < limit) this.shadows.write(i * 2 + j, edge, forward, unit.id, this.blockers)
        if (!tank.root.visible) continue
        const facing = eyeRay.subVectors(eye, edge).normalize().dot(forward)
        if (facing > 0.025)
          flares.headlight(edge, energy * smoothstep(facing, 0.025, 0.91), Math.min(1, span + 0.14))
      }
    }
    if (this.count) this.shadows.texture.needsUpdate = true
  }
  write(to: Float32Array, offset: number) {
    const start = offset
    this.state.toArray(to, offset)
    offset += 4
    for (const group of [this.cover.centers, this.cover.axes, this.lamps, this.axes, this.widths]) {
      for (const v of group) {
        v.toArray(to, offset)
        offset += 4
      }
    }
    to.set(this.shadows.pixels, offset)
    if (offset - start + this.shadows.pixels.length !== lightFloats)
      throw Error('Invalid lamp uniform layout')
  }
  dispose() {
    this.shadows.texture.dispose()
  }
}
