import type { Layout, ShotMod } from '../shared/content.js'
import { lerpPos } from '../shared/geometry.js'
import { HZ, position, type Position, type Shot, type ViewPose } from '../shared/types.js'
import { flightLeg, redirect, surfaceEpsilon, surfacesPerTick, type Traveller } from '../shared/surfaces.js'

// The copied geometry of a visible trail. Range and interaction distances
// describe its remaining path. In particular, this is never a live Shot.
export interface Trail extends ViewPose {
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
