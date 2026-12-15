import type { Layout, ShotMod } from '../shared/content.js'
import { cast, clamp, lerpPos, travelGate, wrap } from '../shared/geometry.js'
import { HZ, position, type Position, type Shot } from '../shared/types.js'

// Both the match and an observer use these surface operations. No vehicles,
// player IDs, locks, mutable match state or hit history enter the ray query.
type Ray = Position & { yaw: number; pitch: number }
type Traveller = Ray & { bounces: number; gateCd: number }
export const traceMargin = 0.09
export const surfacesPerTick = 12
export const surfaceEpsilon = 0.0001

export function flightLeg(map: Layout, q: Ray, length: number, through: boolean, gates: boolean) {
  const start = position(q)
  const vx = Math.sin(q.yaw) * Math.cos(q.pitch),
    vz = -Math.cos(q.yaw) * Math.cos(q.pitch),
    vy = Math.sin(q.pitch)
  const end = { x: q.x + vx * length, y: q.y + vy * length, z: q.z + vz * length }
  const wall = cast(map, start, end, traceMargin, through ? 'boundary' : 'shot')
  const gate = gates ? travelGate(map, start, end, 0) : null
  const contact = Math.min(wall?.t ?? Infinity, gate?.t ?? Infinity)
  return { start, end, vx, vy, vz, wall, gate, contact }
}

// Caller places q at the contact first. A gate wins an exact tie, and
// a blueprint that opts out of reflections also ignores mirror surfaces.
export function redirect(
  q: Traveller,
  leg: ReturnType<typeof flightLeg>,
  canReflect: boolean,
  beam: boolean,
) {
  const { wall, gate, contact, vx, vy, vz } = leg
  if (gate && gate.t === contact) {
    Object.assign(q, gate.next)
    q.yaw = wrap(q.yaw + gate.turn)
    q.gateCd = beam ? 0 : 0.1
    return 'warp'
  }
  if (
    !wall ||
    !canReflect ||
    (q.bounces <= 0 && !wall.block?.reflect) ||
    Math.hypot(wall.nx, wall.ny, wall.nz) < 0.5
  )
    return 'stop'
  q.bounces = Math.max(0, q.bounces - 1)
  const d = 2 * (vx * wall.nx + vy * wall.ny + vz * wall.nz)
  q.yaw = Math.atan2(vx - d * wall.nx, -(vz - d * wall.nz))
  q.pitch = Math.asin(clamp(vy - d * wall.ny, -1, 1))
  q.x += 0.015 * wall.nx
  q.y += 0.015 * wall.ny
  q.z += 0.015 * wall.nz
  return 'bounce'
}

// The copied geometry of a visible trail. Range and interaction distances
// describe its remaining path. In particular, this is never a live Shot.
export interface Trail extends Ray {
  speed: number
  radius: number
  distance: number
  unarmed: number
  gateWait: number
  reflections: number
  canReflect: boolean
  through: boolean
  guided: boolean
}
export interface Segment {
  from: Position
  to: Position
  start: number
  end: number
  yaw: number
  vx: number
  vy: number
  vz: number
  banks: number
  warps: number
}

// One trail can be visible to many pilots on a tick. Share only immutable
// geometry. Revalidate the values as shots can change within a match tick.
const copies = new WeakMap<Shot, Trail>()
export function readTrail(q: Shot, m: ShotMod): Trail {
  const distance = q.speed * q.life
  // The match decrements both timers before sweeping the next tick.
  const unarmed = m.armingDelay
    ? Math.max(0, Math.floor((m.armingDelay - (q.maxLife - q.life) + 1e-8) * HZ) / HZ)
    : 0
  const gateWait = Math.max(0, Math.ceil(q.gateCd * HZ - 1e-6) - 1) / HZ
  const canReflect = !q.zoned && m.bounces !== 0
  const through = !!(m.through || q.zoned)
  const old = copies.get(q)
  if (
    old &&
    old.x === q.x &&
    old.z === q.z &&
    old.y === q.y &&
    old.yaw === q.yaw &&
    old.pitch === q.pitch &&
    old.speed === q.speed &&
    old.radius === q.radius &&
    old.distance === distance &&
    old.reflections === q.bounces &&
    old.gateWait === gateWait &&
    old.unarmed === unarmed &&
    old.through === through &&
    old.canReflect === canReflect &&
    old.guided === !!m.seek
  )
    return old
  const trail = Object.freeze({
    ...position(q),
    yaw: q.yaw,
    pitch: q.pitch,
    speed: q.speed,
    radius: q.radius,
    distance,
    unarmed,
    gateWait,
    reflections: q.bounces,
    canReflect,
    through,
    guided: !!m.seek,
  })
  copies.set(q, trail)
  return trail
}

const paths = new WeakMap<Trail, { map: Layout; segments: readonly Segment[] }>()
// Advance to events, not one tick at a time. The initial tangent is all a
// viewer knows about a steering shot. Recompute from its next visible pose.
// A second gate cannot trigger until the same tick the match permits it.
export function forecast(map: Layout, trail: Trail): readonly Segment[] {
  const cached = paths.get(trail)
  if (cached?.map === map) return cached.segments
  const segments: Segment[] = []
  const q: Traveller = {
    ...position(trail),
    yaw: trail.yaw,
    pitch: trail.pitch,
    bounces: trail.reflections,
    gateCd: 0,
  }
  const speed = trail.speed
  if (!(speed > 0)) return segments
  const expiry = trail.distance / speed
  let time = 0,
    gatesAfter = trail.gateWait,
    banks = 0,
    warps = 0,
    lastTick = -1,
    iterations = 0
  // Reflective materials can override the ordinary limit. Bound custom
  // maps with cyclic links while covering the entire normal flight.
  for (let i = 0; i < 256 && (expiry - time) * speed > surfaceEpsilon; i++) {
    const gates = time >= gatesAfter
    const until = gates ? expiry : Math.min(expiry, gatesAfter)
    const leg = flightLeg(map, q, (until - time) * speed, trail.through, gates)
    const end = leg.contact <= 1 ? time + leg.contact * (until - time) : until
    const to = leg.contact <= 1 ? lerpPos(leg.start, leg.end, leg.contact) : leg.end
    if (end > time)
      segments.push({
        from: leg.start,
        to,
        start: time,
        end,
        yaw: q.yaw,
        vx: leg.vx * speed,
        vy: leg.vy * speed,
        vz: leg.vz * speed,
        banks,
        warps,
      })
    Object.assign(q, to)
    time = end
    if (leg.contact > 1) continue
    const tick = Math.max(1, Math.ceil(time * HZ - 1e-7))
    iterations = tick === lastTick ? iterations + 1 : 1
    lastTick = tick
    const change = redirect(q, leg, trail.canReflect, false)
    if (change === 'stop' || iterations >= surfacesPerTick) break
    if (change === 'warp') {
      warps++
      gatesAfter = (tick + Math.round(q.gateCd * HZ) - 1) / HZ
    } else banks++
  }
  if (Object.isFrozen(trail)) paths.set(trail, { map, segments })
  return segments
}
